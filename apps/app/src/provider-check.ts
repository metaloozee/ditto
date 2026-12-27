import * as z from "zod/mini";

import type {
	ConnectedModel,
	ConnectFailure,
	KeyAnswer,
	ProviderKind,
} from "./lib/model-connections.ts";
import { parsed, type ProviderEnv, providerFetch, readUpTo } from "./provider-fetch.ts";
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
const askForList = (env: ProviderEnv, url: string, key: string) =>
	providerFetch(env, url)(`${url}/models`, {
		headers: bearer(key),
		signal: AbortSignal.timeout(LIST_TIMEOUT_MS),
	});

async function refusesAnyOtherKey(env: ProviderEnv, url: string): Promise<boolean> {
	const madeUp = `made-up-${crypto.randomUUID()}`;
	const answer = await askForList(env, url, madeUp).catch(() => null);
	await answer?.body?.cancel();
	return answer !== null && isRefused(answer.status);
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

export async function checkKey(
	env: ProviderEnv,
	{ kind, url, key }: Provider,
): Promise<ConnectFailure | KeyAnswer> {
	const [answer, checksKeys] = await Promise.all([
		askForList(env, url, key).catch((error: unknown) =>
			error instanceof Error && error.name === "TimeoutError" ? "slow" : "silent",
		),
		refusesAnyOtherKey(env, url),
	]);
	if (answer === "silent") return "AddressSilent";
	if (answer === "slow") return { listed: "none", accepted: false };
	if (answer.status === 401 || CLOUDFLARE_FOUND_NO_SERVER.includes(answer.status)) {
		await answer.body?.cancel();
		return answer.status === 401 ? "KeyRefused" : "AddressSilent";
	}
	const listed = await readList(answer, kind).catch(() => "none" as const);
	return { listed, accepted: listed !== "none" && checksKeys };
}

export async function askModel(
	env: ProviderEnv,
	{ kind, url, key }: Provider,
	model: ConnectedModel,
): Promise<Response | "slow" | "silent"> {
	const speaksResponses = providerModel({ kind, url }, model).api === "openai-responses";
	return providerFetch(env, url)(`${url}/${speaksResponses ? "responses" : "chat/completions"}`, {
		method: "POST",
		signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
		headers: { ...bearer(key), "content-type": "application/json" },
		body: JSON.stringify(
			speaksResponses
				? { model: model.id, input: PROBE, store: false }
				: { model: model.id, messages: [{ role: "user", content: PROBE }] },
		),
	}).catch((error: unknown) =>
		error instanceof Error && error.name === "TimeoutError" ? "slow" : "silent",
	);
}

export async function tryModel(
	env: ProviderEnv,
	provider: Provider,
	model: ConnectedModel,
): Promise<ConnectFailure | null> {
	const answer = await askModel(env, provider, model);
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
	if ([400, 403, 404, 422].includes(status) && NAMES_THE_MODEL.test(said)) return "ModelUnknown";
	if (isRefused(status)) return "KeyRefused";
	if (status === 400 || status === 422) return "ModelUnknown";
	return status < 400 || [404, 405, 410].includes(status) ? "AddressSilent" : "Unavailable";
}
