import * as z from "zod/mini";

import { WORKERS_AI_MODEL } from "./model-access.ts";
import { LARGEST_CONTEXT_WINDOW, SMALLEST_CONTEXT_WINDOW } from "./model-connections.ts";
import { baseAddress } from "./provider-address.ts";
import { dearestRequest } from "./spending.ts";

export interface IncludedSettings {
	INCLUDED_MODEL?: string;
	INCLUDED_BASE_URL?: string;
	INCLUDED_API_KEY?: string;
	INCLUDED_MODELS?: string;
	INCLUDED_ACCOUNT_LIMIT?: string;
	INCLUDED_DEPLOYMENT_LIMIT?: string;
}

export interface OperatorModel {
	id: string;
	name: string;
	contextWindow: number;
	maxTokens: number;
	prices: DollarsPerMillionTokens;
}

export interface DollarsPerMillionTokens {
	input: number;
	cachedInput: number;
	output: number;
}

export type IncludedSource = {
	models: readonly OperatorModel[];
	accountLimit?: number;
	deploymentLimit?: number;
} & ({ through: "workers-ai" } | { through: "provider"; url: string; key: string });

const price = z.number().check(z.gte(0));
const modelsSchema: z.ZodMiniType<OperatorModel[]> = z
	.array(
		z.object({
			id: z.string().check(z.regex(/^\S+$/), z.maxLength(200)),
			name: z.string().check(z.regex(/\S/), z.maxLength(100)),
			contextWindow: z.int().check(z.gte(SMALLEST_CONTEXT_WINDOW), z.lte(LARGEST_CONTEXT_WINDOW)),
			maxTokens: z.int().check(z.gte(1)),
			prices: z.object({ input: price, cachedInput: price, output: price }),
		}),
	)
	.check(z.minLength(1));

const PRICE = "must be US dollars per million tokens, 0 or more";
const RULES: Record<string, string> = {
	id: "must be the provider’s model ID, without spaces",
	name: "must be the name people see, up to 100 characters",
	contextWindow: `must be a whole number of tokens from ${SMALLEST_CONTEXT_WINDOW} to ${LARGEST_CONTEXT_WINDOW}`,
	maxTokens: "must be a whole number of tokens, smaller than contextWindow",
	prices: "must hold input, cachedInput and output",
	"prices.input": PRICE,
	"prices.cachedInput": PRICE,
	"prices.output": PRICE,
};

const wrongModels = (part: string) => new Error(`INCLUDED_MODELS: ${part}`);

function decoded(text: string): unknown {
	try {
		const sent: unknown = JSON.parse(text);
		return sent;
	} catch {
		throw wrongModels("must be a JSON list of models");
	}
}

function readModels(text: string): OperatorModel[] {
	const { data: models, error } = modelsSchema.safeParse(decoded(text));
	if (!models) {
		const [at, ...path] = error.issues[0]?.path ?? [];
		if (typeof at !== "number") throw wrongModels("must be a JSON list of at least one model");
		const part = path.join(".");
		throw wrongModels(
			`model ${at + 1}${part && `, ${part}`} ${RULES[part] ?? "must be an object"}`,
		);
	}
	for (const [at, { id, name, contextWindow, maxTokens }] of models.entries()) {
		const earlier = models.slice(0, at);
		const wrong = (part: string) => wrongModels(`model ${at + 1}, ${part}`);
		if (earlier.some((each) => each.id === id)) throw wrong("id is listed twice");
		if (earlier.some((each) => each.name === name)) throw wrong("name is used twice");
		if (maxTokens >= contextWindow) throw wrong(`maxTokens ${RULES.maxTokens}`);
	}
	return models;
}

const MICRO_DOLLARS = 1_000_000;

function readLimit(setting: string, text: string, models: readonly OperatorModel[]): number {
	const limit = Math.round(Number(text) * MICRO_DOLLARS);
	if (!/^\d+(\.\d{1,2})?$/.test(text) || limit === 0) {
		throw new Error(
			`${setting} must be US dollars a month, such as 5 or 2.50. Leave it out for no limit`,
		);
	}
	for (const model of models) {
		const dearest = dearestRequest(model);
		if (limit >= dearest) continue;
		const least = (Math.ceil(dearest / 10_000) / 100).toFixed(2);
		throw new Error(
			`${setting} must be at least ${least}, because one request to ${model.name} can cost that much. A smaller contextWindow or maxTokens costs less`,
		);
	}
	return limit;
}

export function includedSource(
	settings: IncludedSettings,
	ownOrigin: string,
): IncludedSource | null {
	const source = offeredBy(settings, ownOrigin);
	const limitFrom = (setting: "INCLUDED_ACCOUNT_LIMIT" | "INCLUDED_DEPLOYMENT_LIMIT") => {
		const { [setting]: limit } = settings;
		return limit ? readLimit(setting, limit, source?.models ?? []) : undefined;
	};
	const accountLimit = limitFrom("INCLUDED_ACCOUNT_LIMIT");
	const deploymentLimit = limitFrom("INCLUDED_DEPLOYMENT_LIMIT");
	return (
		source && {
			...source,
			...(accountLimit !== undefined && { accountLimit }),
			...(deploymentLimit !== undefined && { deploymentLimit }),
		}
	);
}

function offeredBy(settings: IncludedSettings, ownOrigin: string): IncludedSource | null {
	const {
		INCLUDED_MODEL: workersAi = "",
		INCLUDED_BASE_URL: typedUrl = "",
		INCLUDED_API_KEY: key = "",
		INCLUDED_MODELS: models = "",
	} = settings;
	if (!["", "on", "off"].includes(workersAi)) throw new Error("INCLUDED_MODEL must be on or off");
	if (workersAi === "on" && typedUrl) {
		throw new Error(
			"INCLUDED_MODEL and INCLUDED_BASE_URL are both set. Included models come from one provider, so remove one of them",
		);
	}
	if (!typedUrl) {
		if (key || models) {
			throw new Error(
				"INCLUDED_BASE_URL is missing, but INCLUDED_API_KEY or INCLUDED_MODELS is set",
			);
		}
		return workersAi === "on" ? { through: "workers-ai", models: [WORKERS_AI_MODEL] } : null;
	}
	const url = baseAddress(typedUrl, ownOrigin);
	if (!url) {
		throw new Error(
			"INCLUDED_BASE_URL must be a public https address, without a username or an IP address",
		);
	}
	if (!/^[\x21-\x7e]+$/.test(key)) {
		throw new Error("INCLUDED_API_KEY must be the provider’s key, on one line and without spaces");
	}
	if (!models) throw wrongModels("is missing. List at least one model as JSON");
	return { through: "provider", url, key, models: readModels(models) };
}
