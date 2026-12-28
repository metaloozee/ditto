import * as z from "zod/mini";

import type { DollarsPerMillionTokens } from "./included-settings.ts";

export interface Spending {
	month: string;
	spent: number;
	held: Readonly<Record<string, number>>;
}

export const LIMIT_SCOPES = ["account", "deployment"] as const;

export type LimitScope = (typeof LIMIT_SCOPES)[number];

export const isLimitScope = (scope: unknown): scope is LimitScope =>
	LIMIT_SCOPES.some((each) => each === scope);

export interface TokensUsed {
	input: number;
	cachedInput: number;
	output: number;
}

const MOST_TOKENS_PER_BYTE = 1;
const MOST_TOKENS_THE_PROVIDER_ADDS = 1_024;

const monthOf = (now: Date) => now.toISOString().slice(0, 7);

export function monthAfter(month: string): Date {
	const [year = 0, number = 0] = month.split("-").map(Number);
	return new Date(Date.UTC(year, number));
}

export function thisMonth(stored: Spending | undefined, now: Date): Spending {
	const month = monthOf(now);
	return stored && stored.month >= month ? stored : { month, spent: 0, held: {} };
}

export const total = ({ spent, held }: Spending) =>
	Object.values(held).reduce((sum, cost) => sum + cost, spent);

export const hasRoom = (spending: Spending, cost: number, limit = Infinity) =>
	total(spending) + cost <= limit;

export function reserve(
	spending: Spending,
	id: string,
	cost: number,
	limit?: number,
): Spending | null {
	if (id in spending.held) return spending;
	if (!hasRoom(spending, cost, limit)) return null;
	return { ...spending, held: { ...spending.held, [id]: cost } };
}

export function settle(spending: Spending, id: string, cost?: number): Spending {
	const { [id]: reserved, ...held } = spending.held;
	if (reserved === undefined) return spending;
	return { ...spending, spent: spending.spent + (cost ?? reserved), held };
}

export const settleAllInFull = (spending: Spending): Spending => ({
	...spending,
	spent: total(spending),
	held: {},
});

export function costOf(used: TokensUsed, prices: DollarsPerMillionTokens): number {
	return Math.ceil(
		(used.input - used.cachedInput) * prices.input +
			used.cachedInput * prices.cachedInput +
			used.output * prices.output,
	);
}

interface PricedModel {
	contextWindow: number;
	maxTokens: number;
	prices: DollarsPerMillionTokens;
}

const mostFor = (input: number, output: number, { prices }: PricedModel) =>
	Math.ceil(input * Math.max(prices.input, prices.cachedInput) + output * prices.output);

export const dearestRequest = (model: PricedModel) =>
	mostFor(model.contextWindow, model.maxTokens, model);

export function mostItCanCost(body: string, model: PricedModel, output: number): number {
	const bytes = new TextEncoder().encode(body).byteLength;
	const input = bytes * MOST_TOKENS_PER_BYTE + MOST_TOKENS_THE_PROVIDER_ADDS;
	return mostFor(Math.min(input, model.contextWindow), output, model);
}

const tokens = z.int().check(z.gte(0));
const usageSchema = z.object({
	prompt_tokens: z.int().check(z.gte(1)),
	completion_tokens: tokens,
	total_tokens: z.optional(tokens),
	cached_tokens: z.nullish(tokens),
	prompt_cache_hit_tokens: z.nullish(tokens),
	prompt_tokens_details: z.nullish(z.object({ cached_tokens: z.nullish(tokens) })),
});
const answerSchema = z.object({
	usage: z.optional(z.unknown()),
	choices: z.optional(z.unknown()),
});
const endingSchema = z.array(z.object({ finish_reason: z.nullish(z.string()) }));

function tokensUsed(usage: unknown): TokensUsed | undefined {
	const { data } = usageSchema.safeParse(usage);
	if (!data) return undefined;
	const { prompt_tokens: input, completion_tokens: said, total_tokens: all = 0 } = data;
	const cached =
		data.prompt_tokens_details?.cached_tokens ??
		data.prompt_cache_hit_tokens ??
		data.cached_tokens ??
		0;
	return { input, cachedInput: Math.min(cached, input), output: Math.max(said, all - input) };
}

function decoded(text: string): z.infer<typeof answerSchema> | undefined {
	try {
		return answerSchema.safeParse(JSON.parse(text)).data;
	} catch {
		return undefined;
	}
}

export const usageInAnswer = (body: string) => tokensUsed(decoded(body)?.usage);

export class StreamedUsage {
	readonly #decoder = new TextDecoder();
	#line = "";
	#latest: TokensUsed | undefined;
	#isWhole = false;

	read(chunk: Uint8Array): void {
		const lines = (this.#line + this.#decoder.decode(chunk, { stream: true })).split("\n");
		this.#line = lines.pop() ?? "";
		for (const line of lines) this.#take(line);
	}

	ofWholeAnswer(): TokensUsed | undefined {
		this.#take(this.#line);
		this.#line = "";
		return this.#isWhole ? this.#latest : undefined;
	}

	#take(line: string): void {
		if (!line.startsWith("data:")) return;
		const data = line.slice("data:".length).trim();
		if (data === "[DONE]") this.#isWhole = true;
		if (!data.includes('"usage"') && !data.includes('"finish_reason"')) return;
		const event = decoded(data);
		this.#latest = tokensUsed(event?.usage) ?? this.#latest;
		const choices = endingSchema.safeParse(event?.choices).data ?? [];
		if (choices.some((each) => each.finish_reason)) this.#isWhole = true;
	}
}
