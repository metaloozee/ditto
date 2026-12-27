import { describe, expect, it } from "vite-plus/test";

import { includedSource } from "../src/lib/included-settings.ts";

const ORIGIN = "https://ditto.example";
const KEY = "sk-operator-SECRET";
const LARGE = {
	id: "vendor/large",
	name: "Large",
	contextWindow: 200_000,
	maxTokens: 8_000,
	prices: { input: 0.5, cachedInput: 0.05, output: 2 },
};
const SMALL = { ...LARGE, id: "vendor/small", name: "Small" };
const settings = (models: unknown = [LARGE, SMALL]) => ({
	INCLUDED_BASE_URL: "https://models.example.com/v1/",
	INCLUDED_API_KEY: KEY,
	INCLUDED_MODELS: typeof models === "string" ? models : JSON.stringify(models),
});

const refusalOf = (given: Parameters<typeof includedSource>[0]) => {
	try {
		includedSource(given, ORIGIN);
	} catch (error) {
		return String(error);
	}
	throw new Error("These settings were accepted");
};

describe("the operator's settings for included models", () => {
	it("offer every listed model, in order, from the operator's address", () => {
		expect(includedSource(settings(), ORIGIN)).toEqual({
			through: "provider",
			url: "https://models.example.com/v1",
			key: KEY,
			models: [LARGE, SMALL],
		});
	});

	it("offer the Workers AI model alone, or nothing", () => {
		expect(includedSource({ INCLUDED_MODEL: "on" }, ORIGIN)).toMatchObject({
			through: "workers-ai",
			models: [{ name: "DeepSeek V4.1 Flash" }],
		});
		const blank = { INCLUDED_BASE_URL: "", INCLUDED_API_KEY: "", INCLUDED_MODELS: "" };
		expect(includedSource({ INCLUDED_MODEL: "off", ...blank }, ORIGIN)).toBeNull();
		expect(includedSource({}, ORIGIN)).toBeNull();
	});

	it("limit what each account may spend in a month, on either source", () => {
		expect(includedSource({ ...settings(), INCLUDED_ACCOUNT_LIMIT: "2.50" }, ORIGIN)).toMatchObject(
			{
				accountLimit: 2_500_000,
			},
		);
		expect(
			includedSource({ INCLUDED_MODEL: "on", INCLUDED_ACCOUNT_LIMIT: "5" }, ORIGIN),
		).toMatchObject({ through: "workers-ai", accountLimit: 5_000_000 });
		expect(
			includedSource({ ...settings(), INCLUDED_ACCOUNT_LIMIT: "" }, ORIGIN),
		).not.toHaveProperty("accountLimit");
	});

	it("limit what the whole deployment may spend, with or without a limit for each account", () => {
		const deployment = { ...settings(), INCLUDED_DEPLOYMENT_LIMIT: "50" };
		expect(includedSource(deployment, ORIGIN)).toMatchObject({ deploymentLimit: 50_000_000 });
		expect(includedSource(deployment, ORIGIN)).not.toHaveProperty("accountLimit");
		expect(includedSource({ ...deployment, INCLUDED_ACCOUNT_LIMIT: "2.50" }, ORIGIN)).toMatchObject(
			{ accountLimit: 2_500_000, deploymentLimit: 50_000_000 },
		);
		expect(refusalOf({ ...deployment, INCLUDED_DEPLOYMENT_LIMIT: "0.05" })).toContain(
			"INCLUDED_DEPLOYMENT_LIMIT must be at least 0.12, because one request to Large",
		);
	});

	it.each(["0", "0.00", "-1", "$5", "5,00", "1e3", "2.505", "lots"])(
		"refuse %s as a limit, by name",
		(limit) => {
			expect(refusalOf({ ...settings(), INCLUDED_ACCOUNT_LIMIT: limit })).toContain(
				"INCLUDED_ACCOUNT_LIMIT must be US dollars a month",
			);
		},
	);

	it("refuse a limit that one request could pass, since that request could never be sent", () => {
		const dear = { ...SMALL, prices: { ...SMALL.prices, output: 100 } };
		expect(refusalOf({ ...settings([LARGE, dear]), INCLUDED_ACCOUNT_LIMIT: "0.89" })).toContain(
			"INCLUDED_ACCOUNT_LIMIT must be at least 0.90, because one request to Small",
		);
	});

	it("name both settings when both kinds are set", () => {
		const refusal = refusalOf({ ...settings(), INCLUDED_MODEL: "on" });
		expect(refusal).toContain("INCLUDED_MODEL ");
		expect(refusal).toContain("INCLUDED_BASE_URL");
	});

	it.each([
		["INCLUDED_MODEL", { INCLUDED_MODEL: "yes" }],
		["INCLUDED_BASE_URL", { ...settings(), INCLUDED_BASE_URL: "" }],
		["INCLUDED_BASE_URL", { INCLUDED_API_KEY: KEY }],
		["INCLUDED_BASE_URL", { ...settings(), INCLUDED_BASE_URL: "http://models.example.com/v1" }],
		["INCLUDED_BASE_URL", { ...settings(), INCLUDED_BASE_URL: `${ORIGIN}/v1` }],
		["INCLUDED_API_KEY", { ...settings(), INCLUDED_API_KEY: "" }],
		["INCLUDED_API_KEY", { ...settings(), INCLUDED_API_KEY: `${KEY}\nmore` }],
		["INCLUDED_MODELS", { ...settings(), INCLUDED_MODELS: "" }],
		["INCLUDED_MODELS", settings("[{")],
		["INCLUDED_MODELS", settings([])],
		["INCLUDED_MODELS", settings(LARGE)],
	])("name %s when it is missing or wrong, and never show the key", (setting, given) => {
		const refusal = refusalOf(given);
		expect(refusal).toMatch(new RegExp(`^Error: ${setting}\\b`));
		expect(refusal).not.toContain(KEY);
	});

	it.each([
		["model 2, id", { id: "" }],
		["model 2, id", { id: LARGE.id }],
		["model 2, name", { name: LARGE.name }],
		["model 2, contextWindow", { contextWindow: "200k" }],
		["model 2, contextWindow", { contextWindow: 4_000 }],
		["model 2, maxTokens", { maxTokens: 200_000 }],
		["model 2, prices", { prices: undefined }],
		["model 2, prices.cachedInput", { prices: { input: 1, output: 1 } }],
		["model 2, prices.output", { prices: { ...LARGE.prices, output: -1 } }],
	])("say which part of the list is wrong: %s", (part, wrong) => {
		expect(refusalOf(settings([LARGE, { ...SMALL, ...wrong }]))).toContain(
			`INCLUDED_MODELS: ${part} `,
		);
	});
});
