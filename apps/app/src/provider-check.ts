import * as z from "zod/mini";

import type { Fault } from "./credentials-rpc.ts";
import { answerOrAbort } from "./lib/answer-or-abort.ts";
import type {
	ConnectedModel,
	ConnectFailure,
	KeyAnswer,
	ProviderKind,
} from "./lib/model-connections.ts";
import {
	faultOf,
	isOutOfCreditText,
	isWithoutToolsText,
	onOperatorsAccount,
} from "./lib/provider-fault.ts";
import {
	ERROR_BODY_LIMIT,
	inOurWords,
	modelFetch,
	parsed,
	type ProviderEnv,
	providerFetch,
	readUpTo,
	REQUEST_REFUSED,
} from "./provider-fetch.ts";
import { providerModel, servedByOpenCode } from "./provider-model.ts";

export const PROBE = "Reply with exactly one word: pong";

const MODEL_TIMEOUT_MS = 15_000;
const LIST_TIMEOUT_MS = 5_000;
const LIST_BYTES = 4_000_000;
const ANSWER_BYTES = 256_000;
const MODELS_LISTED = 2_000;
const MODEL_ID_LENGTH = 200;

const CLOUDFLARE_FOUND_NO_SERVER = [521, 522, 523, 525, 526, 530];
const NAMES_THE_MODEL =
	/model_not_found|(?:unknown|invalid|unsupported|no such) model|model\b.{0,200}?(?:not found|not exist|n['’]t exist|not supported|not available|no access|is not a valid)/i;

const listSchema = z.object({ data: z.array(z.unknown()) });
const listedSchema = z.object({
	id: z.string().check(z.minLength(1), z.maxLength(MODEL_ID_LENGTH)),
});
const completionSchema = z.object({ choices: z.array(z.unknown()).check(z.minLength(1)) });
const responseSchema = z.object({ output: z.array(z.unknown()) });

export interface Provider {
	kind: ProviderKind;
	url: string;
	key: string;
}

const bearer = (key: string) => ({ authorization: `Bearer ${key}` });
const isRefused = (status: number) => status === 401 || status === 403;

const listTimeout = () => AbortSignal.timeout(LIST_TIMEOUT_MS);
const askForList = (env: ProviderEnv, { kind, url, key }: Provider) =>
	providerFetch(env, url)(
		kind === "openrouter" ? `${url}/models?supported_parameters=tools` : `${url}/models`,
		{ headers: bearer(key), signal: listTimeout() },
	);

async function refusesAnyOtherKey(env: ProviderEnv, provider: Provider): Promise<boolean> {
	const key = `made-up-${crypto.randomUUID()}`;
	const answer = await askForList(env, { ...provider, key }).catch(() => null);
	await answer?.body?.cancel();
	return answer !== null && isRefused(answer.status);
}

async function askOpenRouterAboutKey(
	env: ProviderEnv,
	{ url, key }: Provider,
): Promise<"accepted" | "refused" | "unproven"> {
	const answer = await providerFetch(env, url)(`${url}/key`, {
		headers: bearer(key),
		signal: listTimeout(),
	}).catch(() => null);
	await answer?.body?.cancel();
	if (answer?.status === 401) return "refused";
	return answer?.ok ? "accepted" : "unproven";
}

async function readList(answer: Response, kind: ProviderKind): Promise<string[] | "none"> {
	if (!answer.ok) {
		await answer.body?.cancel();
		return "none";
	}
	const sent = listSchema.safeParse(parsed(await readUpTo(answer, LIST_BYTES))).data;
	const ids = (sent?.data ?? []).flatMap((each) => listedSchema.safeParse(each).data?.id ?? []);
	const usable = kind === "opencode" ? ids.filter(servedByOpenCode) : ids;
	return usable.length > 0 ? [...new Set(usable)].slice(0, MODELS_LISTED) : "none";
}

export async function listModels(
	env: ProviderEnv,
	provider: Provider,
): Promise<ConnectFailure | KeyAnswer["listed"]> {
	const answer = await askForList(env, provider).catch((error: unknown) =>
		error instanceof Error && error.name === "TimeoutError" ? "slow" : "silent",
	);
	if (answer === "silent") return "AddressSilent";
	if (answer === "slow") return "none";
	if (answer.status === 401 || CLOUDFLARE_FOUND_NO_SERVER.includes(answer.status)) {
		await answer.body?.cancel();
		return answer.status === 401 ? "KeyRefused" : "AddressSilent";
	}
	return readList(answer, provider.kind).catch(() => "none" as const);
}

export async function checkKey(
	env: ProviderEnv,
	provider: Provider,
): Promise<ConnectFailure | KeyAnswer> {
	if (provider.kind === "openrouter") {
		const [listed, proof] = await Promise.all([
			listModels(env, provider),
			askOpenRouterAboutKey(env, provider),
		]);
		if (proof === "refused") return "KeyRefused";
		if (typeof listed === "string" && listed !== "none") return listed;
		return { listed, accepted: proof === "accepted" };
	}
	const [listed, checksKeys] = await Promise.all([
		listModels(env, provider),
		refusesAnyOtherKey(env, provider),
	]);
	if (typeof listed === "string" && listed !== "none") return listed;
	return { listed, accepted: listed !== "none" && checksKeys };
}

const TRIED_TOOL = {
	name: "current_time",
	description: "Tells the current time.",
	parameters: { type: "object", properties: {} },
};

export async function askModel(
	env: ProviderEnv,
	{ kind, url, key }: Provider,
	model: ConnectedModel,
	{ withTool = false }: { withTool?: boolean } = {},
): Promise<Response | "slow" | "silent"> {
	const { api, maxTokens } = providerModel({ kind, url }, model);
	const speaksResponses = api === "openai-responses";
	return modelFetch(env, url)(`${url}/${speaksResponses ? "responses" : "chat/completions"}`, {
		method: "POST",
		signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
		headers: { ...bearer(key), "content-type": "application/json" },
		body: JSON.stringify(
			speaksResponses
				? {
						model: model.id,
						input: PROBE,
						store: false,
						max_output_tokens: maxTokens,
						...(withTool && { tools: [{ type: "function", ...TRIED_TOOL }] }),
					}
				: {
						model: model.id,
						messages: [{ role: "user", content: PROBE }],
						max_completion_tokens: maxTokens,
						...(withTool && { tools: [{ type: "function", function: TRIED_TOOL }] }),
					},
		),
	}).catch((error: unknown) =>
		error instanceof Error && error.name === "TimeoutError" ? "slow" : "silent",
	);
}

const REFUSED_ONLY_THE_REQUEST = [400, 404, 405, 410, 413, 422];

export async function answered(
	answer: Response | "unreachable" | null,
	own: boolean,
): Promise<"ok" | Fault | null> {
	if (answer === "unreachable" || answer === null) return faultOf(answer);
	if (answer.ok) {
		await answer.body?.cancel();
		return "ok";
	}
	const fault = faultOf(answer, await readUpTo(answer, ERROR_BODY_LIMIT).catch(() => ""));
	if (!own) return onOperatorsAccount(fault);
	const isRequestsFault = REFUSED_ONLY_THE_REQUEST.includes(answer.status);
	return isRequestsFault && fault?.state !== "OutOfCredit" ? "ok" : fault;
}

export const requestRefused = (status = 400) =>
	Response.json({ error: { message: REQUEST_REFUSED } }, { status });

async function isKeysFault(answer: Response): Promise<boolean> {
	return (
		answer.status === 403 &&
		faultOf(answer, await answer.clone().text())?.state === "ReconnectNeeded"
	);
}

async function proveKey(
	env: ProviderEnv,
	provider: Provider,
	model: ConnectedModel,
): Promise<Response> {
	const proof = await askModel(env, provider, model);
	if (typeof proof === "string") return requestRefused(503);
	if (proof.ok) {
		await proof.body?.cancel();
		return requestRefused();
	}
	const told = await inOurWords(proof);
	return (await answered(told.clone(), true)) === "ok" ? requestRefused() : told;
}

export function fetchForTurn(
	env: ProviderEnv,
	provider: Provider,
	model: ConnectedModel,
): typeof fetch {
	const send = modelFetch(env, provider.url);
	return async (input, init) => {
		const answer = await inOurWords(await send(input, init));
		if (!(await isKeysFault(answer))) return answer;
		return answerOrAbort(() => proveKey(env, provider, model), init?.signal);
	};
}

export async function tryModel(
	env: ProviderEnv,
	provider: Provider,
	model: ConnectedModel,
): Promise<ConnectFailure | null> {
	const answer = await askModel(env, provider, model, { withTool: true });
	if (answer === "silent") return "AddressSilent";
	if (answer === "slow") return "Unavailable";
	const { status } = answer;
	const said = await readUpTo(answer, ANSWER_BYTES).catch(() => "");
	if (answer.ok) {
		const sent = parsed(said);
		const isAnswer =
			completionSchema.safeParse(sent).success || responseSchema.safeParse(sent).success;
		return isAnswer ? null : "AddressSilent";
	}
	if (CLOUDFLARE_FOUND_NO_SERVER.includes(status)) return "AddressSilent";
	if (status === 402 || isOutOfCreditText(said)) return "OutOfCredit";
	if ([400, 404, 422].includes(status) && isWithoutToolsText(said)) return "ModelWithoutTools";
	if ([400, 403, 404, 422].includes(status) && NAMES_THE_MODEL.test(said)) return "ModelUnknown";
	if (isRefused(status)) return "KeyRefused";
	if (status === 400 || status === 422) return "ModelUnknown";
	return status < 400 || [404, 405, 410].includes(status) ? "AddressSilent" : "Unavailable";
}
