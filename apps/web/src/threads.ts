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
	type ThreadSender,
	type ThreadView,
} from "./workspace-rpc.ts";

/** The most of what a bot hasn't read yet that one delivery carries: the newest. */
const EARLIER_TOLD = 100;

const pad = (seq: number) => String(seq).padStart(12, "0");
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
	 * Undefined when there is no such thread.
	 */
	say(id: string, from: ThreadSender, operation: string, text: string): ThreadEntry | undefined {
		const by = from === "owner" ? "owner" : from.id;
		const seen = `threadPost:${id}:${by}:${operation}`;
		const before = this.#kv.get<string>(seen);
		if (before) return this.#kv.get<ThreadEntry>(before);
		const thread = this.get(id);
		if (!thread) return undefined;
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
				// Anything said meanwhile that it wasn't told comes with the next message it is sent.
			} else if (!stop) this.#kv.put(`threadRead:${id}:${from.id}`, entry.seq);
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
	 * Records `thread`'s `stop`, and drops every bot's message there still on its way to another
	 * bot, which reads it with the next message it is sent instead.
	 */
	#halt(thread: GroupThreadRecord, stop: ThreadStopRecord): void {
		const { id } = thread;
		this.#timeline.threadStopped(thread, stop);
		const seqs = new Map(this.#entries(id).map((entry) => [entry.id, entry.seq]));
		for (const { key, bot, delivery } of this.outgoing()) {
			if (delivery.thread.id !== id || delivery.from === "owner") continue;
			this.#kv.delete(key);
			const read = `threadRead:${id}:${bot}`;
			const before = (seqs.get(delivery.id) ?? 1) - 1;
			this.#kv.put(read, Math.min(this.#kv.get<number>(read) ?? 0, before));
		}
	}

	/** The thread whose message started `bot`'s turn `turn`, if one did. */
	threadOf(bot: string, turn: string): string | undefined {
		return /^thread:(.+):[^:]+$/.exec(this.taskOf(bot, turn) ?? "")?.[1];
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

	/** Takes `bot` out of thread `id`: nothing waiting for it there goes, and nothing new will. */
	remove(id: string, bot: string): ThreadView | null {
		const thread = this.get(id);
		const gone = thread?.members.find(({ id: each }) => each === bot);
		if (!thread) return null;
		if (!gone) return this.view(id);
		this.#storage.transactionSync(() => {
			const members = thread.members.filter(({ id: each }) => each !== bot);
			this.#kv.put<GroupThreadRecord>(`thread:${id}`, { ...thread, members });
			this.#append(id, { kind: "removed", bot: gone }, new Date().toISOString());
			for (const { key, delivery } of this.outgoing(bot)) {
				if (delivery.thread.id === id) this.#kv.delete(key);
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
	taskOf(bot: string, turn: string): string | undefined {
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

	delivered(key: string): void {
		this.#kv.delete(key);
	}

	#entries(id: string): ThreadEntry[] {
		return [...this.#kv.list<ThreadEntry>({ prefix: `threadEntry:${id}:` })].map(
			([, entry]) => entry,
		);
	}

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
	 * that `bot` hasn't read: everything before it joined, the first time.
	 */
	#send(thread: GroupThreadRecord, bot: string, post: ThreadPost, seq: number): void {
		const read = this.#kv.get<number>(`threadRead:${thread.id}:${bot}`) ?? 0;
		const earlier = this.#entries(thread.id)
			.filter(
				(entry): entry is Extract<ThreadEntry, { kind: "message" }> =>
					entry.kind === "message" &&
					entry.seq > read &&
					entry.seq < seq &&
					(entry.from === "owner" || entry.from.id !== bot),
			)
			.slice(-EARLIER_TOLD)
			.map(({ id, from, text, at }) => ({ id, from, text, at }));
		const owner = this.#kv.get<OwnerSaid>(`threadOwnerSaid:${thread.id}`);
		const { id, name, members } = thread;
		const delivery: ThreadDelivery = {
			...post,
			thread: { id, ...(name ? { name } : {}), members },
			earlier,
			...(owner === undefined ? {} : { owner: owner.text }),
		};
		this.#kv.put(`threadTurn:${bot}:${post.id}`, `thread:${thread.id}:${owner?.id ?? "start"}`);
		const next = (this.#kv.get<number>("threadDeliverySeq") ?? 0) + 1;
		this.#kv.put("threadDeliverySeq", next);
		this.#kv.put(`threadDelivery:${bot}:${pad(next)}`, delivery);
		this.#kv.put(`threadRead:${thread.id}:${bot}`, seq);
	}
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
