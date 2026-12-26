import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { followed } from "../src/lib/follow-thread.ts";
import { type Outgoing, Threads } from "../src/threads.ts";
import { Timeline } from "../src/timeline.ts";
import {
	type GroupThreadRecord,
	MAX_THREAD_HOPS,
	type Member,
	type ThreadDelivery,
	type ThreadEntry,
	type ThreadRead,
	type ThreadView,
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

	ownerStops(): void {
		this.threads.say(this.id, "owner", `owner-${this.#said++}`, "Okay. Stop.");
		expect(this.threads.outgoing()).toEqual([]);
		for (const { bot, posts } of this.threads.stopping()) {
			for (const turn of this.held) {
				if (turn.bot === bot && posts.includes(turn.delivery.id)) turn.stage = "over";
			}
		}
		expect(this.held.filter(({ stage }) => stage === "running")).toEqual([]);
		for (const { bot, delivery } of this.held.filter(({ stage }) => stage === "received")) {
			expect(this.threads.live(bot, delivery.id)).toBe(false);
		}
	}

	ownerSays(): void {
		const operation = `owner-${this.#said++}`;
		const text = `@everyone ${operation}`;
		const said = this.threads.say(this.id, "owner", operation, text);
		expect(this.record().stop).toBeUndefined();
		const rows = this.store.rows();
		expect(this.threads.say(this.id, "owner", operation, text)).toEqual(said);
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
		const others = BOTS.filter((bot) => bot !== turn.bot).map((bot) => `@${bot}`);
		const text = `reply-${this.#said++} ${others.join(" ")}`;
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
	{ weight: 1, arbitrary: fc.record({ do: fc.constant("owner stops") }) },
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
		case "owner stops":
			return thread.ownerStops();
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

function play(steps: Step[], afterEach?: (thread: Thread) => void): Thread {
	replayableIds();
	const thread = new Thread();
	for (const action of steps) {
		vi.advanceTimersByTime(1);
		take(thread, action);
		thread.expectRulesHold();
		afterEach?.(thread);
	}
	return thread;
}

class OpenPage {
	readonly #thread: Thread;
	readonly #underWay: ThreadRead[] = [];
	held: ThreadView | undefined;

	constructor(thread: Thread) {
		this.#thread = thread;
	}

	ask(): void {
		const read = this.#thread.threads.read(this.#thread.id, this.held?.entries.at(-1)?.seq);
		if (read) this.#underWay.push(read);
	}

	hearUntil(underWay: number, newestFirst: boolean): void {
		while (this.#underWay.length > underWay) {
			const read = newestFirst ? this.#underWay.pop() : this.#underWay.shift();
			if (read) this.held = followed(this.held, read);
		}
	}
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
		thread.threads.say(thread.id, member("ada"), owned?.id ?? "", "Three unread, @bo", {
			appsRead: ["Gmail"],
		});
		const heard = thread.threads.outgoing("bo").map(({ delivery }) => delivery);
		expect(heard.at(-1)).toMatchObject({ text: "Three unread, @bo", appsRead: ["Gmail"] });

		thread.threads.add(thread.id, member("cy"));
		thread.ownerSays();
		const [caughtUp] = thread.threads.outgoing("cy").map(({ delivery }) => delivery);
		expect(caughtUp?.earlier).toMatchObject([
			{},
			{ text: "Three unread, @bo", appsRead: ["Gmail"] },
		]);
	});

	it("asks one bot: whom the owner names, else the lead, and a bot only when another calls it", () => {
		const { storage } = memoryStorage();
		const threads = new Threads(storage, new Timeline(storage), (bot) => bot === "ditto");
		const team = ["Sky", "Ditto", "Seicho"].map((name) => ({ id: name.toLowerCase(), name }));
		const { id } = threads.start("start", team);
		const asked = (from: "owner" | Member, text: string) => {
			const before = new Set(threads.outgoing().map(({ key }) => key));
			threads.say(id, from, from === "owner" ? text : opened, text);
			return threads
				.outgoing()
				.filter(({ key }) => !before.has(key))
				.map(({ bot }) => bot);
		};
		const opened = threads.say(id, "owner", "first", "@everyone hello")?.id ?? "";
		expect(
			threads
				.outgoing()
				.map(({ bot }) => bot)
				.sort(),
		).toEqual(["ditto", "seicho", "sky"]);
		expect(asked("owner", "What's on today?")).toEqual(["ditto"]);
		expect(asked("owner", "Sky, what's on today?")).toEqual(["sky"]);
		expect(asked("owner", "@seicho find it, Ditto is busy")).toEqual(["seicho"]);
		expect(asked("owner", "The sky is blue")).toEqual(["ditto"]);
		expect(asked({ id: "sky", name: "Sky" }, "Done. Seicho knows more.")).toEqual([]);
		expect(asked({ id: "ditto", name: "Ditto" }, "@Seicho please check.")).toEqual(["seicho"]);
	});

	it("tells the owner alone that a bot couldn't finish", () => {
		const thread = new Thread();
		thread.ownerSays();
		const [next] = thread.threads.outgoing("ada");
		if (!next) throw new Error("Ada has nothing to answer");
		thread.receive(next);
		thread.begin(thread.held[0] as Held);
		const waiting = thread.threads.outgoing();
		for (const _ of [1, 2]) {
			thread.threads.failed(thread.id, member("ada"), next.delivery.id, "It broke.");
		}
		const entries = thread.threads.view(thread.id)?.entries ?? [];
		expect(entries.filter(({ kind }) => kind === "failed")).toMatchObject([{ text: "It broke." }]);
		expect(thread.threads.outgoing()).toEqual(waiting);
		thread.ownerSays();
		expect(JSON.stringify(thread.threads.outgoing())).not.toContain("It broke.");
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

describe("a page that follows an open thread", () => {
	beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-12-01T09:00:00Z") }));
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	const following = () => {
		const thread = new Thread();
		thread.ownerSays();
		const held = thread.threads.view(thread.id);
		const last = held?.entries.at(-1)?.seq;
		if (!held || !last) throw new Error("The thread has no entries");
		return { thread, held, last, read: () => thread.threads.read(thread.id, last) };
	};

	it("shows every entry once and in order while its reads overlap or arrive in reverse, whatever happens in the thread", async () => {
		await fc.assert(
			fc.property(anyOrder, fc.nat({ max: 3 }), fc.boolean(), (steps, late, newestFirst) => {
				let page: OpenPage | undefined;
				const thread = play(steps, (played) => {
					page ??= new OpenPage(played);
					page.ask();
					page.hearUntil(late, newestFirst);
					const now = played.threads.view(played.id)?.entries ?? [];
					const shown = page.held?.entries ?? [];
					expect(shown).toEqual(now.slice(0, shown.length));
				});
				page?.hearUntil(0, newestFirst);
				page?.ask();
				page?.hearUntil(0, newestFirst);
				expect(page?.held).toEqual(thread.threads.view(thread.id));
			}),
			{ numRuns: 100 },
		);
	}, 30_000);

	it("hears that nothing is new without a kept entry being read", () => {
		const { thread, held, last, read } = following();
		const { kv } = thread.store.storage;
		const list = kv.list;
		const rowsRead: string[] = [];
		vi.spyOn(kv, "list").mockImplementation((options) => {
			const rows = [...list(options)];
			rowsRead.push(...rows.map(([key]) => key));
			return rows.values() as ReturnType<typeof list>;
		});
		const { entries: _, ...record } = held;
		expect(read()).toEqual({ ...record, after: last, newEntries: [] });
		expect(rowsRead).toEqual([]);
	});

	it("shows a stop and a changed member list that came without a message", () => {
		const { thread, held, read } = following();
		const stop = { kind: "rate", bot: member("ada"), at: held.createdAt, count: 9 } as const;
		thread.threads.stop(thread.id, stop);
		const stopped = read();
		expect(stopped).toMatchObject({ stop, newEntries: [] });
		expect(stopped && followed(held, stopped)).toEqual({ ...held, stop });

		thread.threads.remove(thread.id, "ada");
		const removed = read();
		expect(removed).toMatchObject({ members: [member("bo")], newEntries: [{ kind: "removed" }] });
		expect(removed && followed(held, removed)).toEqual(thread.threads.view(thread.id));
	});

	it.each([0, -1, 1.5, Number.NaN, 3])(
		"gets the whole thread for %s, which names no entry",
		(after) => {
			const { thread, held } = following();
			expect(thread.threads.read(thread.id, after)).toEqual(held);
		},
	);

	it("names who is answering from the message until their turn ends, and nobody who isn't in the thread", () => {
		const { thread } = following();
		const { threads, id } = thread;
		const [first] = threads.outgoing("ada");
		if (!first) throw new Error("Nothing was sent to ada");
		expect(threads.answering(id, {})).toEqual(["ada", "bo"]);

		threads.started("ada", first.delivery.id);
		expect(threads.answering(id, { ada: first.delivery.id })).toEqual(["ada", "bo"]);
		expect(threads.answering(id, { ada: "a turn in ada's own chat" })).toEqual(["bo"]);

		threads.remove(id, "bo");
		expect(threads.answering(id, {})).toEqual([]);
		expect(threads.answering("another", { ada: first.delivery.id })).toEqual([]);
	});

	it("keeps what it shows when nothing is new, so the page isn't drawn again", () => {
		const { thread, held, read } = following();
		const unchanged = read();
		expect(unchanged && followed(held, unchanged)).toBe(held);
		const whole = thread.threads.read(thread.id);
		expect(whole && followed(held, structuredClone(whole))).toBe(held);
	});

	it("never extends another thread, nothing at all, or a thread it holds too little of", () => {
		const { thread, held, last } = following();
		thread.ownerSays();
		const read = thread.threads.read(thread.id, last);
		if (!read) throw new Error("The thread vanished");
		const other = { ...held, id: "another" };
		const behind = { ...held, entries: held.entries.slice(0, -1) };
		expect(followed(other, read)).toBe(other);
		expect(followed(undefined, read)).toBeUndefined();
		expect(followed(behind, read)).toBe(behind);
	});
});
