import { getOverflowPatterns } from "@earendil-works/pi-ai/utils/overflow";
import * as z from "zod/mini";

import type { AuthEnv } from "./lib/auth.ts";
import { belongsTo } from "./lib/provider-address.ts";
import { knownReasonIn } from "./lib/provider-fault.ts";

export const ERROR_BODY_LIMIT = 16_384;
export const REQUEST_REFUSED = "The provider refused the request.";
const KEPT_HEADERS = ["retry-after", "retry-after-ms", "x-should-retry"];

export type ProviderEnv = Pick<AuthEnv, "BETTER_AUTH_URL" | "OAUTH_UPSTREAM">;

export async function readUpTo(response: Response, limit: number): Promise<string> {
	if (!response.body) return "";
	const reader = response.body.getReader();
	const decoder = new TextDecoder();
	let text = "";
	let size = 0;
	for (;;) {
		const { done, value } = await reader.read();
		if (done) return text + decoder.decode();
		size += value.byteLength;
		text += decoder.decode(value, { stream: true });
		if (size < limit) continue;
		await reader.cancel();
		return text;
	}
}

function reasonIn(said: string): string {
	const known = knownReasonIn(said);
	if (known) return known;
	return getOverflowPatterns().some((pattern) => pattern.test(said))
		? "context_length_exceeded"
		: REQUEST_REFUSED;
}

export function parsed(text: string): unknown {
	try {
		const sent: unknown = JSON.parse(text);
		return sent;
	} catch {
		return undefined;
	}
}

const REFUSES_BY_ITS_CONTENT = [400, 422];
const NAMES_THE_OUTPUT_LIMIT =
	/max_(?:completion_|output_|new_)?tokens|maxOutputTokens|(?:output|completion) tokens|in the completion/i;

const limitedRequest = z.looseObject({
	max_tokens: z.optional(z.unknown()),
	max_completion_tokens: z.optional(z.unknown()),
	max_output_tokens: z.optional(z.unknown()),
});

function withoutOutputLimit(body: unknown): string | undefined {
	if (typeof body !== "string") return undefined;
	const sent = limitedRequest.safeParse(parsed(body)).data;
	if (!sent) return undefined;
	const { max_tokens, max_completion_tokens, max_output_tokens, ...rest } = sent;
	const limits = [max_tokens, max_completion_tokens, max_output_tokens];
	return limits.some((limit) => limit !== undefined) ? JSON.stringify(rest) : undefined;
}

const told = z.unknown().check(z.refine((error) => Boolean(error)));
const failedEvent = z.union([
	z.object({ type: z.literal("error") }),
	z.object({ error: told }),
	z.looseObject({ response: z.looseObject({ error: told }) }),
]);

function eventInOurWords(event: string): string {
	if (!event.includes("error")) return event;
	const lines = event.split(/\r?\n/);
	const data = lines.flatMap((line) => (line.startsWith("data:") ? [line.slice(5).trim()] : []));
	const sent = failedEvent.safeParse(parsed(data.join("\n")));
	const failed = lines.some((line) => /^event: ?error$/.test(line)) ? { type: "error" } : sent.data;
	if (!failed) return event;
	const reason = reasonIn(event);
	const error = { code: reason, message: reason };
	const others = lines.filter((line) => !line.startsWith("data:"));
	const saying = (said: unknown) => [...others, `data: ${JSON.stringify(said)}`].join("\n");
	if ("type" in failed && failed.type === "error") return saying({ type: "error", ...error });
	if ("response" in failed) return saying({ ...failed, response: { ...failed.response, error } });
	return saying({ error });
}

export function errorsInOurWords(): TransformStream<string, string> {
	let held = "";
	return new TransformStream({
		transform(chunk, controller) {
			held += chunk;
			for (;;) {
				const end = /\r?\n\r?\n/.exec(held);
				if (!end) return;
				controller.enqueue(`${eventInOurWords(held.slice(0, end.index))}\n\n`);
				held = held.slice(end.index + end[0].length);
			}
		},
		flush(controller) {
			if (held) controller.enqueue(eventInOurWords(held));
		},
	});
}

export async function inOurWords(response: Response): Promise<Response> {
	const { status, headers } = response;
	if (response.ok) {
		if (!response.body || !headers.get("content-type")?.includes("event-stream")) return response;
		const body = response.body
			.pipeThrough(new TextDecoderStream())
			.pipeThrough(errorsInOurWords())
			.pipeThrough(new TextEncoderStream());
		return new Response(body, { status, headers });
	}
	const message = reasonIn(await readUpTo(response, ERROR_BODY_LIMIT).catch(() => ""));
	const kept = KEPT_HEADERS.flatMap((name): [string, string][] => {
		const value = headers.get(name);
		return value === null ? [] : [[name, value]];
	});
	return Response.json({ error: { message } }, { status, headers: kept });
}

function throughTestUpstream(request: Request, upstream: string): Request {
	const { hostname, pathname, search } = new URL(request.url);
	return new Request(`${upstream}/${hostname}${pathname}${search}`, request);
}

export function providerFetch(env: ProviderEnv, address: string): typeof fetch {
	return async (input, init) => {
		const request = new Request(input, { ...init, redirect: "manual" });
		if (!belongsTo(request.url, address, env.BETTER_AUTH_URL)) {
			throw new Error("A model request left its connection's address, so it wasn't sent");
		}
		return fetch(env.OAUTH_UPSTREAM ? throughTestUpstream(request, env.OAUTH_UPSTREAM) : request);
	};
}

export function modelFetch(env: ProviderEnv, address: string): typeof fetch {
	const send = providerFetch(env, address);
	return async (input, init) => {
		const answer = await send(input, init);
		if (!REFUSES_BY_ITS_CONTENT.includes(answer.status)) return answer;
		const { status, headers } = answer;
		const said = await readUpTo(answer, ERROR_BODY_LIMIT).catch(() => "");
		const body = NAMES_THE_OUTPUT_LIMIT.test(said) ? withoutOutputLimit(init?.body) : undefined;
		return body ? send(input, { ...init, body }) : new Response(said, { status, headers });
	};
}
