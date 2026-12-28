import { describe, expect, it } from "vite-plus/test";

import { connectFailure, dollars, providerName, readTokens } from "../src/lib/model-connections.ts";

describe("this month’s included use", () => {
	it("shows whole cents and never rounds up to a limit that isn’t reached", () => {
		expect(dollars(1_840_000)).toBe("$1.84");
		expect(dollars(4_999_900)).toBe("$4.99");
	});
});

describe("a typed context window", () => {
	it.each([
		["128,000", 128_000],
		["128.000", 128_000],
		["200k", 200_000],
		["1.5 M", 1_500_000],
		["", undefined],
		["lots", undefined],
		["0", undefined],
	])("reads %j as %j", (text, tokens) => {
		expect(readTokens(text)).toBe(tokens);
	});
});

describe("a connection that fails", () => {
	it("puts the reason on the field that fixes it", () => {
		expect(connectFailure("KeyRefused", "OpenAI", { addressShown: false })).toEqual({
			field: "key",
			text: "OpenAI didn’t accept this key.",
		});
		expect(connectFailure("AddressSilent", "Studio", { addressShown: true }).field).toBe("url");
		expect(connectFailure("Unavailable", "Studio", { addressShown: true })).toEqual({
			field: "url",
			text: "Studio isn’t responding. Try again in a moment.",
		});
	});

	it("never points at a key that Edit doesn’t show", () => {
		const shown = { addressShown: false, keyShown: false };
		expect(connectFailure("Unavailable", "OpenAI", shown).field).toBe("model");
	});

	it("asks for credit, not for another key", () => {
		expect(connectFailure("OutOfCredit", "OpenRouter", { addressShown: false })).toEqual({
			field: "model",
			text: "Your account is out of credit. Add some at OpenRouter, then try again.",
		});
	});

	it("never points a preset’s owner at an address they can’t see", () => {
		expect(connectFailure("AddressSilent", "OpenAI", { addressShown: false })).toEqual({
			field: "key",
			text: "OpenAI isn’t responding. Try again in a moment.",
		});
	});
});

it("names another provider by its host until it has a name", () => {
	expect(providerName("custom", "https://models.example.com/v1")).toBe("models.example.com");
	expect(providerName("custom", "not an address")).toBe("This provider");
	expect(providerName("openrouter", "")).toBe("OpenRouter");
});
