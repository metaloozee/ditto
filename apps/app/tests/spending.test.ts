import * as fc from "fast-check";
import { describe, expect, it } from "vite-plus/test";

import {
	costOf,
	dearestRequest,
	hasRoom,
	monthAfter,
	mostItCanCost,
	reserve,
	settle,
	settleAllInFull,
	type Spending,
	StreamedUsage,
	thisMonth,
	usageInAnswer,
} from "../src/lib/spending.ts";

const PRICES = { input: 0.5, cachedInput: 0.05, output: 2 };
const LIMIT = 1_000;

type Event =
	| { does: "reserve"; cost: number }
	| { does: "settle"; which: number; share: number }
	| { does: "keep"; which: number }
	| { does: "repeat"; which: number }
	| { does: "reset" }
	| { does: "next month" };

const events: fc.Arbitrary<Event> = fc.oneof(
	{ weight: 4, arbitrary: fc.record({ does: fc.constant("reserve"), cost: fc.nat(400) }) },
	{
		weight: 3,
		arbitrary: fc.record({
			does: fc.constant("settle"),
			which: fc.nat(),
			share: fc.double({ min: 0, max: 1, noNaN: true }),
		}),
	},
	fc.record({ does: fc.constant("keep"), which: fc.nat() }),
	fc.record({ does: fc.constant("repeat"), which: fc.nat() }),
	fc.constant({ does: "reset" }),
	fc.constant({ does: "next month" }),
);

class Account {
	#months = 0;
	#sent: { id: string; cost: number; month: number; settledAt?: number }[] = [];
	spending: Spending = thisMonth(undefined, this.#now());

	#now() {
		return new Date(Date.UTC(2026, 10 + this.#months, 15));
	}

	#settle(which: number, share?: number) {
		const request = this.#sent[which % this.#sent.length];
		if (!request) return;
		const cost = share === undefined ? undefined : Math.floor(request.cost * share);
		this.spending = settle(this.spending, request.id, cost);
		request.settledAt ??= cost ?? request.cost;
	}

	play(event: Event) {
		if (event.does === "reserve") {
			const id = `request-${this.#sent.length}`;
			const reserved = reserve(this.spending, id, event.cost, LIMIT);
			expect(reserved === null).toBe(this.owed() + event.cost > LIMIT);
			if (!reserved) return;
			this.spending = reserved;
			this.#sent.push({ id, cost: event.cost, month: this.#months });
			expect(reserve(this.spending, id, event.cost, LIMIT)).toEqual(this.spending);
		}
		if (event.does === "settle") this.#settle(event.which, event.share);
		if (event.does === "keep") this.#settle(event.which);
		if (event.does === "repeat") {
			this.#settle(event.which);
			this.#settle(event.which, 0);
		}
		if (event.does === "reset") {
			this.spending = settleAllInFull(this.spending);
			for (const request of this.#sent) request.settledAt ??= request.cost;
		}
		if (event.does === "next month") this.#months += 1;
		this.spending = thisMonth(this.spending, this.#now());
	}

	owed(): number {
		return this.#sent
			.filter(({ month }) => month === this.#months)
			.reduce((sum, { cost, settledAt = cost }) => sum + settledAt, 0);
	}
}

describe("a month's spending", () => {
	it("holds what every request cost, once, and never reserves past the limit", async () => {
		await fc.assert(
			fc.property(fc.array(events, { maxLength: 60 }), (played) => {
				const account = new Account();
				for (const event of played) {
					account.play(event);
					const { spent, held } = account.spending;
					const kept = Object.values(held).reduce((sum, cost) => sum + cost, spent);
					expect(kept).toBe(account.owed());
					expect(kept).toBeLessThanOrEqual(LIMIT);
				}
			}),
			{ numRuns: 500 },
		);
	});

	it("counts a request that cost more than it reserved for what it cost", () => {
		const before = thisMonth(undefined, new Date("2026-12-05T00:00:00Z"));
		const reserved = reserve(before, "one", 900, LIMIT);
		const after = reserved && settle(reserved, "one", 1_200);
		expect(after).toMatchObject({ spent: 1_200, held: {} });
		expect(after && hasRoom(after, 1, LIMIT)).toBe(false);
	});

	it("starts over at midnight UTC, and not again when the clock steps back over it", () => {
		const december: Spending = { month: "2026-12", spent: 700, held: { late: 200 } };
		expect(thisMonth(december, new Date("2026-12-31T23:59:59Z"))).toBe(december);
		const january = thisMonth(december, new Date("2027-01-01T00:00:00Z"));
		expect(january).toEqual({ month: "2027-01", spent: 0, held: {} });
		expect(settle(january, "late", 50)).toBe(january);
		const spent = { ...january, spent: 30 };
		expect(thisMonth(spent, new Date("2026-12-31T23:59:58Z"))).toBe(spent);
		expect(monthAfter("2026-12")).toEqual(new Date("2027-01-01T00:00:00Z"));
	});
});

describe("what a request costs", () => {
	it("is in whole micro-dollars, with cached input at its own price", () => {
		expect(costOf({ input: 1_000, cachedInput: 600, output: 100 }, PRICES)).toBe(430);
		expect(costOf({ input: 1, cachedInput: 0, output: 0 }, PRICES)).toBe(1);
	});

	it("is reserved with a token for every byte, those a provider adds and the longest answer", () => {
		const model = { contextWindow: 16_000, maxTokens: 1_000, prices: PRICES };
		expect(mostItCanCost("x".repeat(8_000), model, 1_000)).toBe(6_512);
		expect(mostItCanCost("é".repeat(4_000), model, 1_000)).toBe(6_512);
		expect(mostItCanCost("x".repeat(8_000), model, 100)).toBe(4_712);
	});

	it("is never reserved past the context window", () => {
		const model = { contextWindow: 16_000, maxTokens: 1_000, prices: PRICES };
		expect(mostItCanCost("x".repeat(1_000_000), model, 1_000)).toBe(10_000);
		expect(dearestRequest(model)).toBe(10_000);
	});
});

const event = (data: unknown) =>
	`data: ${typeof data === "string" ? data : JSON.stringify(data)}\n\n`;
const words = { choices: [{ delta: { content: "Hello" }, finish_reason: null }] };
const ending = { choices: [{ delta: {}, finish_reason: "stop" }] };
const usage = { prompt_tokens: 40, completion_tokens: 6, total_tokens: 46 };

function usageIn(...events: string[]) {
	const sent = new TextEncoder().encode(events.join(""));
	const streamed = new StreamedUsage();
	for (let at = 0; at < sent.length; at += 7) streamed.read(sent.slice(at, at + 7));
	return streamed.ofWholeAnswer();
}

describe("the usage a provider reports", () => {
	it("is read from the end of a whole stream", () => {
		const read = { input: 40, cachedInput: 0, output: 6 };
		expect(usageIn(event(words), event(ending), event({ choices: [], usage }))).toEqual(read);
		expect(usageIn(event({ ...words, usage }), event("[DONE]"))).toEqual(read);
	});

	it("is unknown when the stream was cut or never reported any", () => {
		expect(usageIn(event({ ...words, usage }), event(words))).toBeUndefined();
		expect(usageIn(event(words), event(ending), event("[DONE]"))).toBeUndefined();
	});

	it.each([
		[{ prompt_tokens_details: { cached_tokens: 30 } }, { cachedInput: 30, output: 6 }],
		[{ prompt_cache_hit_tokens: 20 }, { cachedInput: 20, output: 6 }],
		[
			{ prompt_tokens_details: null, cached_tokens: 10 },
			{ cachedInput: 10, output: 6 },
		],
		[{ total_tokens: 100 }, { cachedInput: 0, output: 60 }],
	])("counts cached input and hidden output from %j", (more, expected) => {
		expect(usageInAnswer(JSON.stringify({ usage: { ...usage, ...more } }))).toEqual({
			input: 40,
			...expected,
		});
	});

	it.each([
		"not JSON",
		"{}",
		JSON.stringify({ usage: null }),
		JSON.stringify({ usage: { prompt_tokens: 0, completion_tokens: 0 } }),
		JSON.stringify({ usage: { prompt_tokens: -4, completion_tokens: 6 } }),
	])("is unknown in %s", (body) => {
		expect(usageInAnswer(body)).toBeUndefined();
	});
});
