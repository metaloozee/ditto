// Group threads, as their Workspace object keeps them: who is in each, everything said there in
// the order the Workspace heard it, and the outbox that carries each message to the thread's
// other bots. Senders come from who reached the Workspace, never from what a message says.

import type { Timeline } from "./timeline.ts";
import {
	type GroupThreadRecord,
	MAX_THREAD_HOPS,
	MAX_THREAD_RATE,
	THREAD_RATE_WINDOW_MS,
	type ThreadStopRecord,
	type Member,
	type ThreadDelivery,
	type ThreadEntry,
	type ThreadPost,
	type Sender,
	type ThreadView,
} from "./workspace-rpc.ts";

/** The most of what a bot hasn't read yet that one delivery carries. */
const EARLIER_TOLD = 100;

const pad = (seq: number) => String(seq).padStart(12, "0");

/** What a catch-up's ID adds to that of the thread message it goes ahead of. */
const CAUGHT_UP = ":earlier:";

/** The thread message whose turn delivery `id` is part of: a catch-up names the one it precedes. */
const postOf = (id: string) => id.split(CAUGHT_UP)[0] ?? id;
const member = ({ id, name }: Member): Member => ({ id, name });

/** The owner's latest message in a thread. */
interface OwnerSaid {
	id: string;
	text: string;
}

/** A delivery waiting in the outbox, and the bot it goes to. */
export interface Outgoing {
	key: string;
	bot: string;
	delivery: ThreadDelivery;
}

export class Threads {
	readonly #storage: DurableObjectStorage;
	readonly #kv: SyncKvStorage;
	readonly #timeline: Timeline;

	constructor(storage: DurableObjectStorage, timeline: Timeline) {
		this.#storage = storage;
		this.#kv = storage.kv;
		this.#timeline = timeline;
	}

	/** Every thread, newest first. */
	list(): GroupThreadRecord[] {
		return [...this.#kv.list<GroupThreadRecord>({ prefix: "thread:" })]
			.map(([, thread]) => thread)
			.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
	}

	get(id: string): GroupThreadRecord | undefined {
		return this.#kv.get<GroupThreadRecord>(`thread:${id}`);
	}

	view(id: string): ThreadView | null {
		const thread = this.get(id);
		if (!thread) return null;
		return { ...thread, entries: this.#entries(id) };
	}

	/** A thread with bots `members`, once by `operation`. */
	start(operation: string, members: Member[], name?: string): GroupThreadRecord {
		const done = this.#kv.get<string>(`threadStarted:${operation}`);
		const before = done && this.get(done);
		if (before) return before;
		const at = new Date().toISOString();
		const thread: GroupThreadRecord = {
			id: crypto.randomUUID(),
			...(name ? { name } : {}),
			members: members.map(member),
			createdAt: at,
		};
		this.#storage.transactionSync(() => {
			this.#kv.put(`thread:${thread.id}`, thread);
			this.#kv.put(`threadStarted:${operation}`, thread.id);
			this.#append(thread.id, { kind: "started", members: thread.members }, at);
		});
		return thread;
	}

	/**
	 * `text`, said in thread `id` by `from`, once by `operation`: on the team timeline, and on its
	 * way to every other bot in the thread. A bot's message that takes the thread past a limit stops
	 * it, and while it is stopped no bot's message goes on to another. The owner's clears the stop.
	 * Undefined when there is no such thread, or `from` is a bot that may not answer there.
	 */
	say(id: string, from: Sender, operation: string, text: string): ThreadEntry | undefined {
		const by = from === "owner" ? "owner" : from.id;
		const seen = `threadPost:${id}:${by}:${operation}`;
		const before = this.#kv.get<string>(seen);
		if (before) return this.#kv.get<ThreadEntry>(before);
		const thread = this.get(id);
		if (!thread) return undefined;
		if (from !== "owner" && !this.#answers(thread, from.id, operation)) return undefined;
		const at = new Date().toISOString();
		const sender = from === "owner" ? from : member(from);
		return this.#storage.transactionSync(() => {
			const stop =
				sender === "owner" ? undefined : (thread.stop ?? this.#limit(thread, sender, at));
			const entry = this.#append(id, { kind: "message", from: sender, text }, at);
			this.#kv.put(seen, this.#entryKey(id, entry.seq));
			const post: ThreadPost = { id: entry.id, from: sender, text, at };
			const { stop: _, ...rest } = thread;
			this.#kv.put<GroupThreadRecord>(`thread:${id}`, {
				...rest,
				last: { from: sender, text },
				...(stop ? { stop } : {}),
			});
			if (from === "owner") {
				this.#kv.put<OwnerSaid>(`threadOwnerSaid:${id}`, { id: entry.id, text });
				if (thread.stop) this.#kv.put(`threadCleared:${id}`, at);
			}
			this.#timeline.threadSaid(thread, post);
			if (stop) {
				if (!thread.stop) this.#halt(thread, stop);
				return entry;
			}
			for (const bot of thread.members) {
				if (from !== "owner" && bot.id === from.id) continue;
				this.#send(thread, bot.id, post, entry.seq);
			}
			return entry;
		});
	}

	/**
	 * Whether `bot` may answer in `thread` from its turn `turn`: it is in the thread now, and has been
	 * since the message there that started that turn. A bot taken out keeps none of its earlier
	 * turns there, even once it is added back.
	 */
	#answers(thread: GroupThreadRecord, bot: string, turn: string): boolean {
		if (!thread.members.some(({ id }) => id === bot)) return false;
		let joined = 0;
		let started: number | undefined;
		for (const entry of this.#entries(thread.id)) {
			if (entry.kind === "added" && entry.bot.id === bot) joined = entry.seq;
			if (entry.id === turn) started = entry.seq;
		}
		return started !== undefined && started > joined;
	}

	/**
	 * Why `from`'s message, said `at`, takes `thread` past a limit, or undefined. Hops count every
	 * bot message since the owner last wrote; the rate counts bot messages another bot hears, within
	 * the window and since the owner last cleared a stop.
	 */
	#limit(thread: GroupThreadRecord, from: Member, at: string): ThreadStopRecord | undefined {
		const since: Member[] = [];
		for (const entry of this.#entries(thread.id).reverse()) {
			if (entry.kind !== "message") continue;
			if (entry.from === "owner") break;
			since.push(entry.from);
		}
		const toBots = thread.members.some(({ id }) => id !== from.id);
		const rateKey = `threadRate:${thread.id}`;
		const cleared = this.#kv.get<string>(`threadCleared:${thread.id}`) ?? "";
		const after = new Date(Date.parse(at) - THREAD_RATE_WINDOW_MS).toISOString();
		const recent = (this.#kv.get<string[]>(rateKey) ?? []).filter(
			(each) => each > after && each > cleared,
		);
		if (toBots) recent.push(at);
		this.#kv.put(rateKey, recent);
		const bot = member(from);
		if (toBots && recent.length >= MAX_THREAD_RATE) {
			return { kind: "rate", bot, at, count: recent.length };
		}
		if (since.length + 1 >= MAX_THREAD_HOPS) {
			const other = since.find(({ id }) => id !== from.id) ?? from;
			return { kind: "hops", bot, with: member(other), at, count: since.length + 1 };
		}
		return undefined;
	}

	/** Stops thread `id` for `stop`, unless it is stopped already. */
	stop(id: string, stop: ThreadStopRecord): void {
		const thread = this.get(id);
		if (!thread || thread.stop) return;
		this.#storage.transactionSync(() => {
			this.#kv.put<GroupThreadRecord>(`thread:${id}`, { ...thread, stop });
			this.#halt(thread, stop);
		});
	}

	/**
	 * Records `thread`'s `stop`, and drops every bot's message there whose turn hasn't started on
	 * another bot, which reads it with the next message it is sent instead. The owner's still go.
	 */
	#halt(thread: GroupThreadRecord, stop: ThreadStopRecord): void {
		const { id } = thread;
		this.#timeline.threadStopped(thread, stop);
		const seqs = this.#seqs(id);
		for (const { key, bot, delivery } of this.#unstarted()) {
			if (delivery.thread.id !== id || delivery.from === "owner") continue;
			this.#kv.delete(key);
			this.#unsend(id, bot, delivery, seqs);
		}
	}

	/**
	 * Leaves unread for `bot` everything `delivery`, which won't start a turn, would have told it,
	 * and nothing any other delivery told it: those stay in `threadHeld` when `threadRead` moves
	 * back. The bot then never starts a turn from it, even if it already holds it.
	 */
	#unsend(id: string, bot: string, delivery: ThreadDelivery, seqs: Map<string, number>): void {
		const readKey = `threadRead:${id}:${bot}`;
		const heldKey = `threadHeld:${id}:${bot}`;
		const read = this.#kv.get<number>(readKey) ?? 0;
		const held = this.#kv.get<number[]>(heldKey) ?? [];
		const covered = new Set(
			[...delivery.earlier, delivery].flatMap(({ id: each }) => seqs.get(each) ?? []),
		);
		const back = Math.min(read, Math.min(...covered) - 1);
		const told = this.#entries(id).flatMap((entry) =>
			entry.kind === "message" &&
			(entry.from === "owner" || entry.from.id !== bot) &&
			entry.seq > back &&
			(entry.seq <= read || held.includes(entry.seq)) &&
			!covered.has(entry.seq)
				? [entry.seq]
				: [],
		);
		this.#kv.put(readKey, back);
		if (told.length > 0) this.#kv.put(heldKey, told);
		else this.#kv.delete(heldKey);
		this.#kv.put(`threadCancelled:${bot}:${delivery.id}`, true);
	}

	/** What waits to be delivered, and what was delivered but has started no turn yet. */
	#unstarted(bot?: string): Outgoing[] {
		const prefix = bot === undefined ? "threadAccepted:" : `threadAccepted:${bot}:`;
		const accepted = [...this.#kv.list<ThreadDelivery>({ prefix })].map(([key, delivery]) => ({
			key,
			bot: key.split(":")[1] ?? "",
			delivery,
		}));
		return [...this.outgoing(bot), ...accepted];
	}

	/**
	 * Whether `bot` may start a turn from thread message `post` now: it started it already, or it
	 * may still. Asking changes nothing; only `started` decides.
	 */
	live(bot: string, post: string): boolean {
		return Boolean(this.#kv.get(`threadBegun:${bot}:${post}`)) || this.#may(bot, post);
	}

	/**
	 * Whether `bot` starts its turn from thread message `post`, decided once: yes while it has been
	 * in the thread since that message, nothing took the message back, and, for a bot's message,
	 * the thread isn't stopped. After a yes no stop or removal takes the message back, and asking
	 * again answers yes. After a no the bot reads the message with the next one it is sent, unless
	 * a stop dropped it.
	 */
	started(bot: string, post: string): boolean {
		const begun = `threadBegun:${bot}:${post}`;
		return this.#storage.transactionSync(() => {
			if (this.#kv.get(begun)) return true;
			const may = this.#may(bot, post);
			if (may) this.#kv.put(begun, true);
			for (const { key, delivery } of this.#unstarted(bot)) {
				if (delivery.id !== post) continue;
				this.#kv.delete(key);
				if (!may) this.#unsend(delivery.thread.id, bot, delivery, this.#seqs(delivery.thread.id));
			}
			return may;
		});
	}

	/**
	 * Whether `bot` may still start from thread message `post`, which it hasn't started from yet.
	 * A catch-up ahead of a message may start as that message may.
	 */
	#may(bot: string, post: string): boolean {
		const id = this.threadOf(bot, post);
		const thread = id && this.get(id);
		if (!thread || this.#kv.get(`threadCancelled:${bot}:${post}`)) return false;
		const message = postOf(post);
		if (!this.#answers(thread, bot, message)) return false;
		if (!thread.stop) return true;
		const entry = this.#entries(thread.id).find(({ id: each }) => each === message);
		return entry?.kind === "message" && entry.from === "owner";
	}

	/**
	 * `bot` gave up thread message `post` without starting it: it is taken back now, for the bot to
	 * read with the next message it is sent. Nothing changes once the turn started, or a stop or
	 * removal took the message back.
	 */
	released(bot: string, post: string): void {
		this.#storage.transactionSync(() => {
			for (const { key, delivery } of this.#unstarted(bot)) {
				if (delivery.id !== post) continue;
				this.#kv.delete(key);
				this.#unsend(delivery.thread.id, bot, delivery, this.#seqs(delivery.thread.id));
			}
		});
	}

	/** The thread whose message started `bot`'s turn `turn`, if one did. */
	threadOf(bot: string, turn: string): string | undefined {
		return /^thread:(.+):[^:]+$/.exec(this.scopeOf(bot, turn) ?? "")?.[1];
	}

	/** Adds `bot` to thread `id`. It reads what it missed with the next message it is sent. */
	add(id: string, bot: Member): ThreadView | null {
		const thread = this.get(id);
		if (!thread) return null;
		if (thread.members.some(({ id: each }) => each === bot.id)) return this.view(id);
		this.#storage.transactionSync(() => {
			const members = [...thread.members, member(bot)];
			this.#kv.put<GroupThreadRecord>(`thread:${id}`, { ...thread, members });
			this.#append(id, { kind: "added", bot: member(bot) }, new Date().toISOString());
		});
		return this.view(id);
	}

	/**
	 * Takes `bot` out of thread `id`, because the owner removed it or, with `deleted`, deleted it:
	 * nothing waiting for it there goes, and nothing new will.
	 */
	remove(id: string, bot: string, deleted = false): ThreadView | null {
		const thread = this.get(id);
		const gone = thread?.members.find(({ id: each }) => each === bot);
		if (!thread) return null;
		if (!gone) return this.view(id);
		this.#storage.transactionSync(() => {
			const members = thread.members.filter(({ id: each }) => each !== bot);
			this.#kv.put<GroupThreadRecord>(`thread:${id}`, { ...thread, members });
			this.#append(
				id,
				{ kind: "removed", bot: gone, ...(deleted ? { deleted } : {}) },
				new Date().toISOString(),
			);
			const seqs = this.#seqs(id);
			for (const { key, delivery } of this.#unstarted(bot)) {
				if (delivery.thread.id !== id) continue;
				this.#kv.delete(key);
				// Added back, it reads them with the next message it is sent.
				this.#unsend(id, bot, delivery, seqs);
			}
		});
		return this.view(id);
	}

	/** Whether `bot` is in thread `id` now. */
	isIn(id: string, bot: string): boolean {
		return Boolean(this.get(id)?.members.some(({ id: each }) => each === bot));
	}

	/**
	 * What the owner's decisions on `bot`'s actions in its turn `turn` hold for, when a thread
	 * message started it: everything that bot does in the thread until the owner writes there
	 * again. Another bot's message never starts afresh what the owner denied.
	 */
	scopeOf(bot: string, turn: string): string | undefined {
		return this.#kv.get<string>(`threadTurn:${bot}:${turn}`);
	}

	/** What waits to be delivered, oldest first; only `bot`'s when it is given. */
	outgoing(bot?: string): Outgoing[] {
		const prefix = bot === undefined ? "threadDelivery:" : `threadDelivery:${bot}:`;
		return [...this.#kv.list<ThreadDelivery>({ prefix })].map(([key, delivery]) => ({
			key,
			bot: key.split(":")[1] ?? "",
			delivery,
		}));
	}

	/** Whether delivery `key` still waits in the outbox. */
	waiting(key: string): boolean {
		return this.#kv.get(key) !== undefined;
	}

	delivered(key: string): void {
		this.#kv.delete(key);
	}

	/**
	 * `bot` holds delivery `key` now. Until its turn starts, a stop or removal can still take it
	 * back. Nothing changes when one already did, or the turn already started.
	 */
	accepted(key: string, bot: string): void {
		const delivery = this.#kv.get<ThreadDelivery>(key);
		if (!delivery) return;
		this.#storage.transactionSync(() => {
			this.#kv.delete(key);
			this.#kv.put(`threadAccepted:${bot}:${delivery.id}`, delivery);
		});
	}

	#entries(id: string): ThreadEntry[] {
		return [...this.#kv.list<ThreadEntry>({ prefix: `threadEntry:${id}:` })].map(
			([, entry]) => entry,
		);
	}

	#seqs = (id: string) => new Map(this.#entries(id).map((entry) => [entry.id, entry.seq]));

	#entryKey = (id: string, seq: number) => `threadEntry:${id}:${pad(seq)}`;

	/** Adds `entry` after everything else said in thread `id`. */
	#append(id: string, entry: DistributiveOmit<ThreadEntry, "id" | "seq" | "at">, at: string) {
		const seq = (this.#kv.get<number>(`threadSeq:${id}`) ?? 0) + 1;
		const kept = { ...entry, id: crypto.randomUUID(), seq, at } as ThreadEntry;
		this.#kv.put(`threadSeq:${id}`, seq);
		this.#kv.put(this.#entryKey(id, seq), kept);
		return kept;
	}

	/**
	 * Puts `post`, entry `seq` of `thread`, in the outbox for `bot`, with whatever was said before it
	 * that `bot` hasn't read: everything before it joined, the first time. When more is unread than
	 * one delivery carries, the newest of it goes with `post`, and catch-ups go ahead of it with
	 * the rest, oldest first, so the bot is told everything once and in order.
	 *
	 * `threadRead` is how far `bot` has read everything; it never passes what `bot` wasn't sent.
	 * `threadHeld` keeps what deliveries still on their way told it beyond `threadRead`, once one
	 * of them was taken back, so none of it comes twice.
	 */
	#send(thread: GroupThreadRecord, bot: string, post: ThreadPost, seq: number): void {
		const readKey = `threadRead:${thread.id}:${bot}`;
		const heldKey = `threadHeld:${thread.id}:${bot}`;
		const read = this.#kv.get<number>(readKey) ?? 0;
		const held = this.#kv.get<number[]>(heldKey) ?? [];
		const unread = this.#entries(thread.id).flatMap((entry): ThreadPost[] =>
			entry.kind === "message" &&
			entry.seq > read &&
			entry.seq < seq &&
			!held.includes(entry.seq) &&
			(entry.from === "owner" || entry.from.id !== bot)
				? [{ id: entry.id, from: entry.from, text: entry.text, at: entry.at }]
				: [],
		);
		const ahead = unread.slice(0, Math.max(0, unread.length - EARLIER_TOLD));
		const owner = this.#kv.get<OwnerSaid>(`threadOwnerSaid:${thread.id}`);
		const { id, name, members } = thread;
		const ref = { id, ...(name ? { name } : {}), members };
		const scope = `thread:${thread.id}:${owner?.id ?? "start"}`;
		const queue = (delivery: ThreadDelivery) => {
			this.#kv.put(`threadTurn:${bot}:${delivery.id}`, scope);
			const next = (this.#kv.get<number>("threadDeliverySeq") ?? 0) + 1;
			this.#kv.put("threadDeliverySeq", next);
			this.#kv.put(`threadDelivery:${bot}:${pad(next)}`, delivery);
		};
		for (let from = 0; from < ahead.length; from += EARLIER_TOLD) {
			queue({
				...post,
				id: `${post.id}${CAUGHT_UP}${from / EARLIER_TOLD + 1}`,
				text: "",
				thread: ref,
				earlier: ahead.slice(from, from + EARLIER_TOLD),
				catchUpFor: post.id,
			});
		}
		queue({
			...post,
			thread: ref,
			earlier: unread.slice(ahead.length),
			...(owner === undefined ? {} : { owner: owner.text }),
			...(ahead.length ? { caughtUp: ahead.length } : {}),
		});
		this.#kv.put(readKey, seq);
		this.#kv.delete(heldKey);
	}
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
