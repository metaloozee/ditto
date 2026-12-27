import { describe, expect, it } from "vite-plus/test";

import {
	connectFailure,
	dollars,
	monthState,
	providerName,
	readTokens,
} from "../src/lib/model-connections.ts";

const month = {
	models: [{ id: "c", name: "Model C" }],
	resetsAt: new Date("2027-01-01T00:00:00Z"),
};

describe("this month’s included use", () => {
	it("shows whole cents and never rounds up to a limit that isn’t reached", () => {
		expect(dollars(1_840_000)).toBe("$1.84");
		expect(dollars(4_999_900)).toBe("$4.99");
	});

	it("follows what the limit decided, since a held reservation can reach it below the amount", () => {
		expect(monthState({ ...month, used: 4_700_000, limit: 5_000_000 })).toBe("near");
		expect(monthState({ ...month, used: 4_700_000, limit: 5_000_000, reached: "account" })).toBe(
			"account",
		);
	});

	it("is only near a limit that is set", () => {
		expect(monthState({ ...month, used: 900_000_000 })).toBe("open");
		expect(monthState({ ...month, used: 1_840_000, limit: 5_000_000 })).toBe("open");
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
