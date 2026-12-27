import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { DeploymentBooks } from "../src/deployment-books.ts";
import { IncludedSpending } from "../src/included-spending.ts";
import { total } from "../src/lib/spending.ts";

const DEAREST = 300;
const DEPLOYMENT_LIMIT = 1_000;
const ACCOUNT_LIMIT = 700;

const drizzleDir = fileURLToPath(new URL("../drizzle/", import.meta.url));

function migrated() {
	const db = new DatabaseSync(":memory:");
	for (const migration of readdirSync(drizzleDir).sort()) {
		db.exec(readFileSync(`${drizzleDir}${migration}/migration.sql`, "utf8"));
	}
	return db;
}

type Fault = "never arrives" | "loses its answer" | "arrives late";

class Deployment {
	limit: number | undefined = DEPLOYMENT_LIMIT;
	nextFault: Fault | undefined;
	readonly #db = migrated();
	readonly #late: (() => void)[] = [];

	booksFor = (isRunning: () => boolean) =>
		new DeploymentBooks({
			prepare: (query) => ({
				bind: (...values) => ({
					first: async () => {
						if (!isRunning()) throw new Error("This object was reset");
						return this.#ask(query, values);
					},
				}),
			}),
		});

	#ask(query: string, values: (string | number)[]): object | null {
		const fault = this.nextFault;
		this.nextFault = undefined;
		const run = () => this.#db.prepare(query).get(...values) ?? null;
		if (fault === "arrives late") this.#late.push(run);
		if (fault === "loses its answer") run();
		if (fault) throw new Error(`The test's question ${fault}`);
		return run();
	}

	lateArrives(): void {
		this.#late.pop()?.();
	}

	owedBy(accountId: string): number {
		const row = this.#db
			.prepare("SELECT owed FROM included_spending WHERE account_id = ? ORDER BY month DESC")
			.get(accountId);
		return Number(row?.owed ?? 0);
	}
}

interface Sent {
	id: string;
	cost: number;
	isOpen: boolean;
}

class Account {
	readonly sent: Sent[] = [];
	readonly changed = vi.fn<() => void>();
	readonly name: string;
	readonly #deployment: Deployment;
	readonly #accountLimit: number | undefined;
	readonly #rows = new Map<string, unknown>();
	#asked = 0;
	#lifetime = 0;
	spending: IncludedSpending;

	constructor(name: string, deployment: Deployment, accountLimit?: number) {
		this.name = name;
		this.#deployment = deployment;
		this.#accountLimit = accountLimit;
		this.spending = this.#start();
	}

	#start(): IncludedSpending {
		const rows = this.#rows;
		const lifetime = ++this.#lifetime;
		const isRunning = () => lifetime === this.#lifetime;
		const write = (change: () => void) => {
			if (isRunning()) change();
		};
		return new IncludedSpending({
			kv: {
				get: <T>(key: string) => structuredClone(rows.get(key)) as T | undefined,
				put: (key, value) => write(() => rows.set(key, structuredClone(value))),
				delete: (key) => write(() => rows.delete(key)),
			},
			books: this.#deployment.booksFor(isRunning),
			accountId: () => this.name,
			limits: () => ({
				account: this.#accountLimit,
				deployment: this.#deployment.limit,
				dearestRequest: DEAREST,
			}),
			scheduleReport: async () => {
				expect(this.spending.nextReport()).toBeLessThan(Infinity);
			},
			changed: this.changed,
		});
	}

	async ask(cost: number) {
		const id = `${this.name}-${this.#asked++}`;
		const reservation = await this.spending.reserve(id, cost);
		if (reservation === "reserved") this.sent.push({ id, cost, isOpen: true });
		return reservation;
	}

	async answer(which: number, share: number | undefined): Promise<void> {
		const request = this.sent[which % this.sent.length];
		if (!request) return;
		const cost = share === undefined ? undefined : Math.floor(request.cost * share);
		this.spending.settle(request.id, cost);
		if (request.isOpen) request.cost = cost ?? request.cost;
		request.isOpen = false;
		await this.spending.catchUp();
	}

	async resetWhileAsking(cost: number, steps: number): Promise<void> {
		const id = `${this.name}-${this.#asked++}`;
		const cutOff = this.spending.reserve(id, cost);
		for (let step = 0; step < steps; step += 1) await Promise.resolve();
		const wasReserved = id in this.spending.month().held;
		if (wasReserved) this.sent.push({ id, cost, isOpen: true });
		this.reset();
		await cutOff;
	}

	reset(): void {
		this.spending = this.#start();
		this.spending.countWhatAResetCutOff();
		for (const request of this.sent) request.isOpen = false;
	}

	owes = () => this.sent.reduce((sum, { cost }) => sum + cost, 0);
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-15T12:00:00Z") });
	vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

const account = fc.nat(2);
const cost = fc.integer({ min: 1, max: DEAREST });
const events = fc.oneof(
	{ weight: 5, arbitrary: fc.record({ does: fc.constant("ask"), account, cost }) },
	{
		weight: 2,
		arbitrary: fc.record({
			does: fc.constant("ask together"),
			asked: fc.array(fc.record({ account, cost }), { minLength: 2, maxLength: 6 }),
		}),
	},
	{
		weight: 4,
		arbitrary: fc.record({
			does: fc.constant("answer"),
			account,
			which: fc.nat(),
			share: fc.option(fc.double({ min: 0, max: 1, noNaN: true }), { nil: undefined }),
		}),
	},
	{ weight: 2, arbitrary: fc.record({ does: fc.constant("reset"), account }) },
	fc.record({ does: fc.constant("reset while asking"), account, cost, after: fc.nat(8) }),
	fc.record({ does: fc.constant("look"), account }),
	{
		weight: 3,
		arbitrary: fc.record({
			does: fc.constant("fail next"),
			fault: fc.constantFrom<Fault[]>("never arrives", "loses its answer", "arrives late"),
		}),
	},
	fc.constant({ does: "late arrives" } as const),
);

describe("what the whole deployment spends on included models", () => {
	it("never passes the limit, never loses what was spent and holds nothing for ever", async () => {
		await fc.assert(
			fc.asyncProperty(fc.array(events, { maxLength: 50 }), async (played) => {
				const deployment = new Deployment();
				const accounts = [undefined, ACCOUNT_LIMIT, undefined].map(
					(limit, at) => new Account(`account-${at}`, deployment, limit),
				);
				const at = (index: number) => accounts[index] as Account;
				const sum = (of: (each: Account) => number) =>
					accounts.reduce((all, each) => all + of(each), 0);
				for (const event of played) {
					if ("fault" in event) deployment.nextFault = event.fault;
					else if ("asked" in event) {
						await Promise.all(event.asked.map((each) => at(each.account).ask(each.cost)));
					} else if ("which" in event) {
						await at(event.account).answer(event.which, event.share);
					} else if ("cost" in event && event.does === "ask") {
						await at(event.account).ask(event.cost);
					} else if ("cost" in event) {
						await at(event.account).resetWhileAsking(event.cost, event.after);
					} else if ("account" in event && event.does === "reset") at(event.account).reset();
					else if ("account" in event) await at(event.account).spending.look();
					else deployment.lateArrives();

					expect(sum((each) => deployment.owedBy(each.name))).toBeLessThanOrEqual(DEPLOYMENT_LIMIT);
					for (const each of accounts) {
						expect(total(each.spending.month())).toBe(each.owes());
						expect(deployment.owedBy(each.name)).toBeGreaterThanOrEqual(each.owes());
					}
					expect(at(1).owes()).toBeLessThanOrEqual(ACCOUNT_LIMIT);
				}
				deployment.nextFault = undefined;
				for (const each of accounts) await each.spending.look();
				for (const _ of played) deployment.lateArrives();
				for (const each of accounts) expect(deployment.owedBy(each.name)).toBe(each.owes());
			}),
			{ numRuns: 400 },
		);
	});

	it("stops an account with room of its own, whatever the size of its request", async () => {
		const deployment = new Deployment();
		const busy = new Account("busy", deployment);
		const quiet = new Account("quiet", deployment, ACCOUNT_LIMIT);
		await busy.ask(300);
		await busy.ask(300);
		await busy.ask(101);
		await expect(quiet.ask(1)).resolves.toBe("deployment");
		expect(quiet.spending.reached()).toBe("deployment");
		expect(quiet.spending.month()).toMatchObject({ spent: 0, held: {} });

		await busy.answer(0, 0.5);
		await quiet.spending.look();
		expect(quiet.spending.reached()).toBeUndefined();
		await expect(quiet.ask(1)).resolves.toBe("reserved");
	});

	it("isn't asked for a request that the account's own limit refuses", async () => {
		const deployment = new Deployment();
		const quiet = new Account("quiet", deployment, 100);
		await expect(quiet.ask(200)).resolves.toBe("account");
		expect(quiet.spending.reached()).toBe("account");
		expect(deployment.owedBy("quiet")).toBe(0);
	});

	it("holds back a request that it can't count, and lets the next one through", async () => {
		const deployment = new Deployment();
		const quiet = new Account("quiet", deployment);
		deployment.nextFault = "loses its answer";
		await expect(quiet.ask(200)).resolves.toBe("uncounted");
		expect(quiet.spending.reached()).toBeUndefined();
		expect(quiet.spending.nextReport()).toBeLessThan(Infinity);
		await quiet.spending.catchUp();
		expect(deployment.owedBy("quiet")).toBe(0);
		await expect(quiet.ask(200)).resolves.toBe("reserved");
	});

	it("gives up on a count that doesn't answer", async () => {
		vi.useFakeTimers();
		const silent = new DeploymentBooks({
			prepare: () => ({ bind: () => ({ first: () => new Promise(() => {}) }) }),
		});
		const asked = expect(silent.hasRoom("2026-12", { atLeast: 1, limit: 2 })).rejects.toThrow(
			"didn't answer",
		);
		await vi.advanceTimersByTimeAsync(10_000);
		await asked;
	});

	it("starts over in the next month, or once the limit is raised or removed", async () => {
		const deployment = new Deployment();
		const stopped = async () => {
			const each = new Account(crypto.randomUUID(), deployment);
			await expect(each.ask(1)).resolves.toBe("deployment");
			return each;
		};
		const busy = new Account("busy", deployment);
		for (const each of [300, 300, 200]) await busy.ask(each);

		const raised = await stopped();
		deployment.limit = 2_000;
		await raised.spending.look();
		expect(raised.spending.reached()).toBeUndefined();
		deployment.limit = DEPLOYMENT_LIMIT;

		const removed = await stopped();
		deployment.limit = undefined;
		expect(removed.spending.reached()).toBeUndefined();
		deployment.limit = DEPLOYMENT_LIMIT;

		const waiting = await stopped();
		vi.setSystemTime(new Date("2027-01-01T00:00:00Z"));
		expect(waiting.spending.reached()).toBeUndefined();
		await expect(waiting.ask(300)).resolves.toBe("reserved");
	});

	it("counts what an account spent before the limit was set, from its next request", async () => {
		const deployment = new Deployment();
		deployment.limit = undefined;
		const busy = new Account("busy", deployment);
		for (const each of [300, 300, 200]) await busy.ask(each);
		expect(deployment.owedBy("busy")).toBe(0);
		deployment.limit = DEPLOYMENT_LIMIT;
		await expect(busy.ask(1)).resolves.toBe("deployment");
		await busy.spending.look();
		expect(deployment.owedBy("busy")).toBe(800);
	});
});
