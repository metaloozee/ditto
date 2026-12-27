import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { inOurWords, providerFetch } from "../src/provider-fetch.ts";

const SECRET = "sk-SECRET";
const env = { BETTER_AUTH_URL: "https://ditto.example" };
const ADDRESS = "https://models.example.com/v1";

const streamed = (...events: string[]) =>
	new Response(new Blob(events).stream(), { headers: { "content-type": "text/event-stream" } });
const event = (data: unknown) => `data: ${JSON.stringify(data)}\n\n`;

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("a provider's own error text", () => {
	it.each([
		["context_length_exceeded", `${SECRET}: maximum context length is 32000 tokens`],
		["rate_limit_exceeded", `${SECRET}: Rate limit reached`],
		["insufficient_quota", `${SECRET}: credit_balance_exhausted, see the rate limit guide`],
		["tools_not_supported", `${SECRET}: No endpoints found that support tool use.`],
		["The provider refused the request.", `${SECRET} is not allowed here`],
	])("becomes %j, and keeps when to try again", async (message, said) => {
		const told = await inOurWords(
			Response.json({ error: { message: said } }, { status: 400, headers: { "retry-after": "7" } }),
		);
		expect(told.status).toBe(400);
		expect(told.headers.get("retry-after")).toBe("7");
		await expect(told.json()).resolves.toEqual({ error: { message } });
	});

	it("is replaced in an event that is only named an error", async () => {
		const sent = `event: error\n${event({ message: `${SECRET} is not allowed here` })}`;
		expect(await (await inOurWords(streamed(sent))).text()).not.toContain(SECRET);
	});

	it("is replaced in the middle of a stream, and the answer around it is not", async () => {
		const answer = event({ choices: [{ delta: { content: "An error is a fact." } }] });
		for (const failed of [
			{ error: { message: `${SECRET}: Rate limit reached` } },
			{ type: "error", message: `${SECRET}: Rate limit reached` },
			{
				type: "response.failed",
				response: { id: "r", error: { message: `${SECRET}: Rate limit` } },
			},
		]) {
			const sent = event(failed);
			const halves = [sent.slice(0, 12), sent.slice(12)];
			const text = await (await inOurWords(streamed(answer, ...halves))).text();
			expect(text).toContain(answer);
			expect(text).toContain("rate_limit_exceeded");
			expect(text).not.toContain(SECRET);
		}
	});

	it("still says that credit ran out in the middle of a stream", async () => {
		const metadata = { error_type: "payment_required" };
		const sent = event({ error: { code: 402, message: `${SECRET} owes`, metadata } });
		const text = await (await inOurWords(streamed(sent))).text();
		expect(text).toContain("insufficient_quota");
		expect(text).not.toContain(SECRET);
	});
});

describe("a request with a connection's key", () => {
	it("follows no redirect", async () => {
		const sent = vi.fn(async (_request: Request) => new Response(null, { status: 307 }));
		vi.stubGlobal("fetch", sent);
		await providerFetch(env, ADDRESS)(`${ADDRESS}/models`, { redirect: "follow" });
		expect(sent.mock.calls[0]?.[0].redirect).toBe("manual");
	});

	it("isn't sent outside its connection's address", async () => {
		const sent = vi.fn();
		vi.stubGlobal("fetch", sent);
		const away = providerFetch(env, ADDRESS)("https://other.example.com/v1/models");
		await expect(away).rejects.toThrow("left its connection's address");
		expect(sent).not.toHaveBeenCalled();
	});
});
