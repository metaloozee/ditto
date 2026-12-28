import { createAiBindingFetch } from "@earendil-works/pi-ai/api/cloudflare-ai-binding";
import * as z from "zod/mini";

import type { IncludedSpending } from "./included-spending.ts";
import { answerOrAbort } from "./lib/answer-or-abort.ts";
import type { AuthEnv } from "./lib/auth.ts";
import type { IncludedSource, OperatorModel } from "./lib/included-settings.ts";
import { limitAnswer } from "./lib/provider-fault.ts";
import {
	costOf,
	monthAfter,
	mostItCanCost,
	StreamedUsage,
	type TokensUsed,
	usageInAnswer,
} from "./lib/spending.ts";
import { OpenRequests } from "./open-requests.ts";
import { PROBE, requestRefused } from "./provider-check.ts";
import { inOurWords, providerFetch } from "./provider-fetch.ts";

const PROBE_TIMEOUT_MS = 15_000;

const completionRequest = z.looseObject({
	model: z.string(),
	max_tokens: z.optional(z.number()),
	max_completion_tokens: z.optional(z.number()),
});
type CompletionRequest = z.infer<typeof completionRequest>;

interface IncludedRequest {
	model: string;
	body: string;
}

const LONGEST_PROBE_ANSWER = 256;

function capped(request: CompletionRequest, most: number): CompletionRequest {
	const { max_tokens, max_completion_tokens } = request;
	if (max_tokens === undefined) {
		return { ...request, max_completion_tokens: Math.min(max_completion_tokens ?? most, most) };
	}
	return {
		...request,
		max_tokens: Math.min(max_tokens, most),
		...(max_completion_tokens !== undefined && {
			max_completion_tokens: Math.min(max_completion_tokens, most),
		}),
	};
}

interface IncludedAsk {
	session?: string;
	askId: string;
	timeout?: AbortSignal;
	isProbe?: boolean;
}

const MAY_REFUSE_THE_OPERATOR = [401, 402, 403];
const REFUSES_BEFORE_ANY_WORK = [
	...MAY_REFUSE_THE_OPERATOR,
	400,
	404,
	405,
	410,
	413,
	415,
	422,
	429,
];

const showsNoWorkRan = (status: number) => status < 400 || REFUSES_BEFORE_ANY_WORK.includes(status);

const includedUnavailable = () =>
	Response.json({ error: { message: "The included model isn't available" } }, { status: 503 });

interface Host {
	env: AuthEnv;
	spending: IncludedSpending;
	accountId(): string;
	source(): IncludedSource | null;
	settled(): void;
	retired(model: string): void;
	waitUntil(work: Promise<unknown>): void;
}

export class IncludedRequests {
	readonly #open = new OpenRequests((id, cost) => this.#settle(id, cost));
	readonly #host: Host;

	constructor(host: Host) {
		this.#host = host;
	}

	async send(body: string, askId: string, session?: string): Promise<Response> {
		return this.#ask(completionRequest.parse(JSON.parse(body)), { askId, session });
	}

	stop(askId: string): void {
		this.#open.stop(askId, "The bot stopped this request");
	}

	async probe(model: string): Promise<Response> {
		const answer = await this.#ask(
			{ model, messages: [{ role: "user", content: PROBE }] },
			{
				askId: crypto.randomUUID(),
				timeout: AbortSignal.timeout(PROBE_TIMEOUT_MS),
				isProbe: true,
			},
		);
		if (!answer.ok) return answer;
		await answer.text();
		return new Response(null, { status: answer.status });
	}

	async #ask(asked: CompletionRequest, ask: IncludedAsk): Promise<Response> {
		const source = this.#host.source();
		const model = source?.models.find(({ id }) => id === asked.model);
		const send = source && this.#senderTo(source, ask.session);
		if (!send || !model) return includedUnavailable();
		const longestAnswer = ask.isProbe
			? Math.min(LONGEST_PROBE_ANSWER, model.maxTokens)
			: model.maxTokens;
		const request = { model: model.id, body: JSON.stringify(capped(asked, longestAnswer)) };
		const { askId } = ask;
		const stopped = this.#open.open(askId);
		const signal = ask.timeout ? AbortSignal.any([stopped, ask.timeout]) : stopped;
		const mostCost = mostItCanCost(request.body, model, longestAnswer);
		const reservation = await this.#host.spending.reserve(askId, mostCost);
		if (reservation !== "reserved") {
			this.#open.close(askId);
			if (reservation === "uncounted") return includedUnavailable();
			return limitAnswer(reservation, monthAfter(this.#host.spending.month().month));
		}
		if (signal.aborted) {
			this.#settle(askId, 0);
			throw signal.reason;
		}
		let response: Response;
		try {
			response = await answerOrAbort(() => send(request, signal), signal);
		} catch (error) {
			this.#settle(askId);
			if (source.through === "workers-ai") throw error;
			console.error("The included models' provider didn't answer");
			return includedUnavailable();
		}
		if (response.ok) return this.#counted(response, askId, model);
		const { status } = response;
		this.#settle(askId, showsNoWorkRan(status) ? 0 : undefined);
		if (source.through === "workers-ai" && status === 410) {
			this.#host.retired(model.id);
			await response.body?.cancel();
			return includedUnavailable();
		}
		if (!MAY_REFUSE_THE_OPERATOR.includes(status)) return response;
		await response.body?.cancel();
		if (!ask.isProbe && (await this.probe(request.model)).ok) {
			return requestRefused();
		}
		console.error(`The included models' provider refused the operator with status ${status}`);
		return includedUnavailable();
	}

	#settle(reservation: string, cost?: number): void {
		this.#open.close(reservation);
		this.#host.spending.settle(reservation, cost);
		this.#host.settled();
	}

	async #counted(response: Response, reservation: string, model: OperatorModel): Promise<Response> {
		const settleWith = (used: TokensUsed | undefined) =>
			this.#settle(reservation, used && costOf(used, model.prices));
		const settleWhole = (used: TokensUsed | undefined) => {
			if (!used) console.error(`${model.id} reported no usage, so its answer counts in full`);
			settleWith(used);
		};
		const { status, headers } = response;
		if (!response.body || !headers.get("content-type")?.includes("event-stream")) {
			try {
				const body = await response.text();
				settleWhole(usageInAnswer(body));
				return new Response(body, { status, headers });
			} catch (error) {
				this.#settle(reservation);
				throw error;
			}
		}
		const usage = new StreamedUsage();
		this.#open.costs(reservation, () => {
			const used = usage.ofWholeAnswer();
			return used && costOf(used, model.prices);
		});
		const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>({
			transform: (chunk, controller) => {
				this.#open.heard(reservation);
				usage.read(chunk);
				controller.enqueue(chunk);
			},
			flush: () => settleWhole(usage.ofWholeAnswer()),
		});
		const passed = response.body.pipeTo(writable);
		this.#host.waitUntil(passed.catch(() => settleWith(usage.ofWholeAnswer())));
		return new Response(readable, { status, headers });
	}

	#senderTo(
		source: IncludedSource,
		session?: string,
	): ((request: IncludedRequest, signal: AbortSignal) => Promise<Response>) | undefined {
		if (source.through === "provider") {
			return (request, signal) => this.#askOperatorsProvider(source, request, signal);
		}
		const { AI } = this.#host.env;
		return AI && ((request, signal) => this.#askWorkersAi(AI, request, signal, session));
	}

	async #askWorkersAi(
		ai: NonNullable<AuthEnv["AI"]>,
		{ body }: IncludedRequest,
		signal: AbortSignal,
		session?: string,
	): Promise<Response> {
		return createAiBindingFetch(ai)(
			`https://workers-binding.ai/ai-gateway/gateways/${this.#host.env.AI_GATEWAY_ID}/workers-ai/v1/chat/completions`,
			{
				method: "POST",
				signal,
				headers: {
					"content-type": "application/json",
					"cf-aig-metadata": JSON.stringify({ dittoAccount: this.#host.accountId() }),
					...(session ? { "x-session-affinity": session } : {}),
				},
				body,
			},
		);
	}

	async #askOperatorsProvider(
		{ url, key }: IncludedSource & { through: "provider" },
		{ model, body }: IncludedRequest,
		signal: AbortSignal,
	): Promise<Response> {
		const response = await providerFetch(this.#host.env, url)(`${url}/chat/completions`, {
			method: "POST",
			signal,
			headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
			body,
		});
		if (!response.ok) {
			console.error(
				`The included models' provider answered ${model} with status ${response.status}`,
			);
		}
		return inOurWords(response);
	}
}
