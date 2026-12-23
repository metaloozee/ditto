import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { type Outgoing, Threads } from "../src/threads.ts";
import { Timeline } from "../src/timeline.ts";
import {
	type GroupThreadRecord,
	MAX_THREAD_HOPS,
	type Member,
	type ThreadDelivery,
	type ThreadEntry,
} from "../src/workspace-rpc.ts";
import { memoryStorage, replayableIds } from "./memory-storage.ts";

const BOTS = ["ada", "bo", "cy"];
const member = (id: string): Member => ({ id, name: id });

interface Held {
	bot: string;
	delivery: ThreadDelivery;
	stage: "received" | "running" | "over";
}

const pick = <T>(from: readonly T[], at: number): T | undefined => from[at % from.length];

class Thread {
	readonly store = memoryStorage();
	readonly timeline = new Timeline(this.store.storage);
	readonly threads = new Threads(this.store.storage, this.timeline);
	readonly id = this.threads.start("start", BOTS.slice(0, 2).map(member)).id;
	readonly held: Held[] = [];
	#said = 0;

	record(): GroupThreadRecord {
		const record = this.threads.get(this.id);
		if (!record) throw new Error("The thread vanished");
		return record;
	}

	messages(): Extract<ThreadEntry, { kind: "message" }>[] {
		const entries = this.threads.view(this.id)?.entries ?? [];
		return entries.filter((entry) => entry.kind === "message");
	}

	ownerSays(): void {
		const operation = `owner-${this.#said++}`;
		const said = this.threads.say(this.id, "owner", operation, operation);
		expect(this.record().stop).toBeUndefined();
		const rows = this.store.rows();
		expect(this.threads.say(this.id, "owner", operation, operation)).toEqual(said);
		expect(this.store.rows()).toEqual(rows);
	}

	receive({ key, bot, delivery }: Outgoing, acknowledged = true): void {
		if (!this.held.some((each) => each.bot === bot && each.delivery.id === delivery.id)) {
			this.held.push({ bot, delivery, stage: "received" });
		}
		if (acknowledged) this.threads.accepted(key, bot);
	}

	begin(turn: Held): void {
		const live = this.threads.live(turn.bot, turn.delivery.id);
		const started = this.threads.started(turn.bot, turn.delivery.id);
		expect(started).toBe(live);
		expect(this.threads.started(turn.bot, turn.delivery.id)).toBe(started);
		turn.stage = started ? "running" : "over";
		if (started) this.told.get(turn.bot)?.push(...this.#toldBy(turn.delivery));
	}

	readonly told = new Map(BOTS.map((bot): [string, string[]] => [bot, []]));

	#toldBy({ id, earlier, catchUpFor }: ThreadDelivery): string[] {
		return [...earlier.map((post) => post.id), ...(catchUpFor ? [] : [id])];
	}

	release(turn: Held): void {
		turn.stage = "over";
		this.threads.released(turn.bot, turn.delivery.id);
	}

	reply(turn: Held): void {
		turn.stage = "over";
		if (turn.delivery.catchUpFor) return;
		const text = `reply-${this.#said++}`;
		this.threads.say(this.id, member(turn.bot), turn.delivery.id, text);
	}

	expectRulesHold(): void {
		const messages = this.messages();
		const order = new Map(messages.map(({ id }, index) => [id, index]));
		for (const [bot, told] of this.told) {
			expect(new Set(told).size).toBe(told.length);
			for (const id of told) {
				const message = messages[order.get(id) ?? -1];
				expect(message?.from === "owner" || message?.from.id !== bot).toBe(true);
			}
		}
		let withoutOwner = 0;
		for (const { from } of messages) {
			withoutOwner = from === "owner" ? 0 : withoutOwner + 1;
		}
		if (withoutOwner >= MAX_THREAD_HOPS) expect(this.record().stop).toBeDefined();
		const { stop, members } = this.record();
		if (stop?.kind === "hops") expect(stop.count).toBe(MAX_THREAD_HOPS);
		for (const { bot, delivery, stage } of this.held) {
			if (stage === "running") expect(this.threads.live(bot, delivery.id)).toBe(true);
		}
		for (const { bot, delivery } of this.threads.outgoing()) {
			expect(members.map(({ id }) => id)).toContain(bot);
			if (stop) expect(delivery.from).toBe("owner");
		}
	}
}

const at = fc.nat({ max: 50 });
const step = fc.oneof(
	{ weight: 3, arbitrary: fc.record({ do: fc.constant("owner says") }) },
	{
		weight: 6,
		arbitrary: fc.record({
			do: fc.constant("receive"),
			at,
			acknowledged: fc.constantFrom(true, true, true, false),
		}),
	},
	{ weight: 6, arbitrary: fc.record({ do: fc.constant("begin"), at }) },
	{ weight: 6, arbitrary: fc.record({ do: fc.constant("reply"), at }) },
	{ weight: 1, arbitrary: fc.record({ do: fc.constant("release"), at }) },
	{ weight: 1, arbitrary: fc.record({ do: fc.constant("stop") }) },
	{
		weight: 1,
		arbitrary: fc.record({ do: fc.constant("add"), bot: fc.constantFrom(...BOTS) }),
	},
	{
		weight: 1,
		arbitrary: fc.record({ do: fc.constant("remove"), bot: fc.constantFrom(...BOTS) }),
	},
	{ weight: 1, arbitrary: fc.record({ do: fc.constant("wait"), ms: fc.nat({ max: 90_000 }) }) },
);
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never;

const anyOrder = fc.array(step, { minLength: 20, maxLength: 120, size: "max" });

function take(thread: Thread, action: Step): void {
	const { threads } = thread;
	const at = (stage: Held["stage"], index: number) =>
		pick(
			thread.held.filter((turn) => turn.stage === stage),
			index,
		);
	switch (action.do) {
		case "owner says":
			return thread.ownerSays();
		case "receive": {
			const next = pick(threads.outgoing(), action.at);
			const first = next && threads.outgoing(next.bot)[0];
			if (first) thread.receive(first, action.acknowledged);
			return;
		}
		case "begin": {
			const turn = at("received", action.at);
			if (turn) thread.begin(turn);
			return;
		}
		case "reply": {
			const turn = at("running", action.at);
			if (turn) thread.reply(turn);
			return;
		}
		case "release": {
			const turn = at("received", action.at);
			if (turn) thread.release(turn);
			return;
		}
		case "stop": {
			const now = new Date().toISOString();
			return threads.stop(thread.id, { kind: "rate", bot: member("ada"), at: now, count: 0 });
		}
		case "add":
			threads.add(thread.id, member(action.bot));
			return;
		case "remove":
			threads.remove(thread.id, action.bot);
			return;
		case "wait":
			vi.advanceTimersByTime(action.ms);
	}
}

function play(steps: Step[]): Thread {
	replayableIds();
	const thread = new Thread();
	for (const action of steps) {
		vi.advanceTimersByTime(1);
		take(thread, action);
		thread.expectRulesHold();
	}
	return thread;
}

describe("group threads, whatever order things happen in", { timeout: 30_000 }, () => {
	beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-12-01T09:00:00Z") }));
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("never tells a bot a message twice, and stops bots that only answer each other", async () => {
		await fc.assert(
			fc.property(anyOrder, (steps) => {
				play(steps);
			}),
			{ numRuns: 100 },
		);
	});

	it("tells the other bots which apps a post was read from, also when they hear it later", () => {
		const thread = new Thread();
		thread.ownerSays();
		const [owned] = thread.messages();
		thread.threads.say(thread.id, member("ada"), owned?.id ?? "", "Three unread", {
			appsRead: ["Gmail"],
		});
		const heard = thread.threads.outgoing("bo").map(({ delivery }) => delivery);
		expect(heard.at(-1)).toMatchObject({ text: "Three unread", appsRead: ["Gmail"] });

		thread.threads.add(thread.id, member("cy"));
		thread.ownerSays();
		const [caughtUp] = thread.threads.outgoing("cy").map(({ delivery }) => delivery);
		expect(caughtUp?.earlier).toMatchObject([{}, { text: "Three unread", appsRead: ["Gmail"] }]);
	});

	it("stops at exactly the number of messages bots may exchange without the owner", () => {
		const thread = new Thread();
		thread.ownerSays();
		const stops: boolean[] = [];
		for (let said = 0; said < MAX_THREAD_HOPS; said++) {
			vi.advanceTimersByTime(60_000);
			const [next] = thread.threads.outgoing();
			if (!next) throw new Error("No bot has anything to answer");
			thread.receive(next);
			const turn = thread.held.at(-1);
			if (!turn) throw new Error("No bot received it");
			thread.begin(turn);
			thread.reply(turn);
			stops.push(thread.record().stop !== undefined);
		}
		expect(stops).toEqual([...Array(MAX_THREAD_HOPS - 1).fill(false), true]);
	});

	it("tells every bot in the thread all it missed, in order, with the owner's next message", async () => {
		await fc.assert(
			fc.property(anyOrder, (steps) => {
				const thread = play(steps);
				const settled = new Map([...thread.told].map(([bot, told]) => [bot, new Set(told)]));
				for (const turn of thread.held.filter(({ stage }) => stage === "received")) {
					thread.release(turn);
				}
				for (const { key, bot, delivery } of thread.threads.outgoing()) {
					thread.threads.accepted(key, bot);
					thread.threads.released(bot, delivery.id);
				}
				thread.ownerSays();
				for (const each of thread.threads.outgoing()) thread.receive(each);
				for (const turn of thread.held.filter(({ stage }) => stage === "received")) {
					thread.begin(turn);
				}
				thread.expectRulesHold();
				for (const { id: bot } of thread.record().members) {
					const missed = thread
						.messages()
						.filter(({ from }) => from === "owner" || from.id !== bot)
						.map(({ id }) => id)
						.filter((id) => !settled.get(bot)?.has(id));
					const told = (thread.told.get(bot) ?? []).filter((id) => !settled.get(bot)?.has(id));
					expect(told).toEqual(missed);
				}
			}),
			{ numRuns: 100 },
		);
	});
});
