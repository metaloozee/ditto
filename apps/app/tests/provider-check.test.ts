import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { ProviderKind } from "../src/lib/model-connections.ts";
import { FIXED_ADDRESSES } from "../src/lib/provider-address.ts";
import { checkKey, listModels, tryModel } from "../src/provider-check.ts";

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
	])("tells %s from the rest", async (_, status, message, failure) => {
		answering(() => Response.json({ error: { message } }, { status }));
		await expect(tryModel(env, provider("openrouter"), model)).resolves.toBe(failure);
	});

	it("asks OpenAI through the one API that lets its models use tools", async () => {
		const sent = answering(() => Response.json({ output: [] }));
		await expect(tryModel(env, provider("openai"), model)).resolves.toBeNull();
		expect(sent.mock.calls[0]?.[0].url).toBe("https://api.openai.com/v1/responses");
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
