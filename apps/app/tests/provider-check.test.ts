import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ProviderKind } from "../src/lib/model-connections.ts";
import { FIXED_ADDRESSES } from "../src/lib/provider-address.ts";
import { faultOf, mayHaveWorked } from "../src/lib/provider-fault.ts";
import { answered, checkKey, fetchForTurn, listModels, tryModel } from "../src/provider-check.ts";

const env = { BETTER_AUTH_URL: "https://ditto.example" };
const model = { id: "model-a", contextWindow: 128_000 };
const provider = (kind: Exclude<ProviderKind, "custom">) => ({
	kind,
	url: FIXED_ADDRESSES[kind],
	key: "sk-mine",
});

function answering(answer: (request: Request) => Response) {
	const sent = vi.fn(async (request: Request) => answer(request));
	vi.stubGlobal("fetch", sent);
	return sent;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("trying a model", () => {
	it.each([
		["OpenRouter", 404, "No endpoints found that support tool use.", "ModelWithoutTools"],
		["Ollama", 400, "library/gemma:latest does not support tools", "ModelWithoutTools"],
		[
			"OpenAI",
			400,
			"Unsupported parameter: 'tools' is not supported with this model.",
			"ModelWithoutTools",
		],
		["an unknown model", 404, "The model `model-a` does not exist", "ModelUnknown"],
		["an unknown slug", 400, "model-a is not a valid model ID", "ModelUnknown"],
		["a fault in a tool", 400, "tools[0].function.strict is not supported", "ModelUnknown"],
		["used-up credit", 402, "Insufficient credits", "OutOfCredit"],
		["an empty OpenAI balance", 429, "credit_balance_exhausted", "OutOfCredit"],
		["a rate limit", 429, "Rate limit reached", "Unavailable"],
		["a timeout", 408, "Request timeout", "Unavailable"],
	])("tells %s from the rest", async (_, status, message, failure) => {
		answering(() => Response.json({ error: { message } }, { status }));
		await expect(tryModel(env, provider("openrouter"), model)).resolves.toBe(failure);
	});

	it.each([
		["openrouter", "max_completion_tokens", { choices: [{}] }],
		["openai", "max_output_tokens", { output: [] }],
	] as const)("asks %s for as long an answer as a turn does", async (kind, field, answer) => {
		const sent = answering(() => Response.json(answer));
		await expect(tryModel(env, provider(kind), model)).resolves.toBeNull();
		await expect(sent.mock.calls[0]?.[0].json()).resolves.toMatchObject({ [field]: 16_384 });
		const small = { ...model, contextWindow: 16_000 };
		await expect(tryModel(env, provider(kind), small)).resolves.toBeNull();
		await expect(sent.mock.calls[1]?.[0].json()).resolves.toMatchObject({ [field]: 4_000 });
	});

	it("connects a model whose answers must be shorter than a turn asks for", async () => {
		const asked = shortAnswersOnly();
		await expect(tryModel(env, provider("openrouter"), model)).resolves.toBeNull();
		expect(asked).toEqual([16_384, undefined]);
	});

	it("asks OpenAI through the one API that lets its models use tools", async () => {
		const sent = answering(() => Response.json({ output: [] }));
		await expect(tryModel(env, provider("openai"), model)).resolves.toBeNull();
		expect(sent.mock.calls[0]?.[0].url).toBe("https://api.openai.com/v1/responses");
	});
});

const TOO_LONG_AN_ANSWER =
	"max_tokens is too large: 16384. This model supports at most 4096 completion tokens.";

function shortAnswersOnly() {
	const asked: unknown[] = [];
	const sent = vi.fn(async (request: Request) => {
		const { max_completion_tokens: longest } = (await request.json()) as Record<string, unknown>;
		asked.push(longest);
		return longest === undefined
			? Response.json({ choices: [{}] })
			: Response.json({ error: { message: TOO_LONG_AN_ANSWER } }, { status: 400 });
	});
	vi.stubGlobal("fetch", sent);
	return asked;
}

const URL_ASKED = `${FIXED_ADDRESSES.openrouter}/chat/completions`;
const turnsRequest = (signal?: AbortSignal) => ({
	method: "POST",
	signal,
	body: JSON.stringify({ model: "model-a", messages: ["Hello"], max_completion_tokens: 16_384 }),
});
const forTurn = fetchForTurn(env, provider("openrouter"), model);

describe("a turn's request", () => {
	it("is sent once more without a limit the model doesn't allow", async () => {
		const asked = shortAnswersOnly();
		expect((await forTurn(URL_ASKED, turnsRequest())).status).toBe(200);
		expect(asked).toEqual([16_384, undefined]);
	});

	it.each([
		"`max_tokens` must be less than or equal to `8192`, the maximum value for this model",
		"Invalid max_tokens value, the valid range of max_tokens is [1, 8192]",
		"max_tokens: 16384 > 8192, which is the maximum allowed number of output tokens",
		"it has a maxOutputTokens value of 16384 but the supported range is from 1 to 8193",
		"However, you requested 20384 tokens (4000 in the messages, 16384 in the completion).",
	])("is sent again after %j", async (message) => {
		const sent = answering(() => Response.json({ error: { message } }, { status: 400 }));
		expect((await forTurn(URL_ASKED, turnsRequest())).status).toBe(400);
		expect(sent).toHaveBeenCalledTimes(2);
	});

	it.each([
		[400, "tools[0].function.strict is not supported"],
		[402, "You requested up to 16384 max_tokens, but can only afford 200"],
		[429, "Request too large for max_tokens on tokens per minute"],
	])("is not sent again after a %i that says %j", async (status, message) => {
		const sent = answering(() => Response.json({ error: { message } }, { status }));
		expect((await forTurn(URL_ASKED, turnsRequest())).status).toBe(status);
		expect(sent).toHaveBeenCalledTimes(1);
	});
});

describe("a request that wasn't answered", () => {
	const generic = (status: number) => Response.json({ error: "Sorry" }, { status });

	it.each([408, 424, 499, 500, 502, 503, 504, 524, 529])(
		"may have cost something and waits like an outage after a %i",
		async (status) => {
			expect(mayHaveWorked(status)).toBe(true);
			expect(faultOf(generic(status))).toEqual({ state: "Unavailable" });
			for (const own of [true, false]) {
				await expect(answered(generic(status), own)).resolves.toEqual({ state: "Unavailable" });
			}
		},
	);

	it.each([307, 400, 404, 405, 409, 410, 413, 415, 418, 422, 425, 451])(
		"cost nothing and ends the reply, instead of repeating it for ever, after a %i",
		(status) => {
			expect(mayHaveWorked(status)).toBe(false);
			expect(faultOf(generic(status))).toBeNull();
		},
	);

	it("never ends a reply that may have cost something, nor counts any other", () => {
		const waitsWithoutCost = [401, 402, 403, 429];
		for (let status = 300; status < 600; status += 1) {
			const waits = faultOf({ status, headers: new Headers() }) !== null;
			expect([status, waits]).toEqual([
				status,
				mayHaveWorked(status) || waitsWithoutCost.includes(status),
			]);
		}
	});
});

describe("a turn's request answered with 403", () => {
	const refusing = (proof: () => Response, message = "Blocked by moderation") => {
		let asked = 0;
		return answering(() => {
			asked += 1;
			return asked === 1 ? Response.json({ error: { message } }, { status: 403 }) : proof();
		});
	};

	it.each([
		["the key still works", () => Response.json({ choices: [{}] }), 400],
		["the key is refused", () => Response.json({}, { status: 403 }), 403],
		["the key was revoked", () => Response.json({}, { status: 401 }), 401],
		["the provider is down", () => Response.json({}, { status: 502 }), 502],
		["the provider timed out", () => Response.json({}, { status: 408 }), 408],
		["the account is throttled", () => Response.json({}, { status: 429 }), 429],
	])("ends as what one small request finds: %s", async (_, proof, status) => {
		const sent = refusing(proof);
		const answer = await forTurn(URL_ASKED, turnsRequest());
		expect(answer.status).toBe(status);
		expect(sent).toHaveBeenCalledTimes(2);
		expect(await answer.text()).toContain("The provider refused the request.");
	});

	it("needs no second request when the provider says the credit is used up", async () => {
		const sent = refusing(() => Response.json({}), "openrouter_key_limit");
		expect((await forTurn(URL_ASKED, turnsRequest())).status).toBe(403);
		expect(sent).toHaveBeenCalledTimes(1);
	});

	it("is dropped at once when the turn is stopped meanwhile", async () => {
		const stop = new AbortController();
		let asked = 0;
		vi.stubGlobal("fetch", async () => {
			asked += 1;
			if (asked === 1) return Response.json({}, { status: 403 });
			setTimeout(() => stop.abort(new Error("Stopped")));
			return new Promise<Response>(() => {});
		});
		await expect(forTurn(URL_ASKED, turnsRequest(stop.signal))).rejects.toThrow("Stopped");
	});
});

describe("reading a provider's models", () => {
	it("sends one request for Edit, with the owner's key", async () => {
		const sent = answering(() => Response.json({ data: [{ id: "model-a" }] }));
		await expect(listModels(env, provider("openai"))).resolves.toEqual(["model-a"]);
		expect(sent.mock.calls.map(([request]) => request.headers.get("authorization"))).toEqual([
			"Bearer sk-mine",
		]);
	});

	it.each([
		[200, { listed: ["model-a"], accepted: true }],
		[401, "KeyRefused"],
		[500, { listed: ["model-a"], accepted: false }],
	])("believes OpenRouter's key endpoint (%i), not its public list", async (status, answer) => {
		answering(({ url }) =>
			url.endsWith("/key")
				? Response.json({}, { status })
				: Response.json({ data: [{ id: "model-a" }] }),
		);
		await expect(checkKey(env, provider("openrouter"))).resolves.toEqual(answer);
	});
});
