import { isStopOrder, whoAnswersBot, whoAnswersOwner } from "./thread-orders.ts";
import type { Timeline, TransactionalKv } from "./timeline.ts";
import {
	type AppsRead,
	appsReadIn,
	type GroupThreadRecord,
	MAX_THREAD_HOPS,
	MAX_THREAD_RATE,
	THREAD_RATE_WINDOW_MS,
	type ThreadStopRecord,
	type Member,
	type ThreadDelivery,
	type ThreadEntry,
	type ThreadPost,
	type ThreadRead,
	type Sender,
	type ThreadView,
} from "./workspace-rpc.ts";

const EARLIER_TOLD = 100;

const pad = (seq: number) => String(seq).padStart(12, "0");

const CAUGHT_UP = ":earlier:";

const postOf = (id: string) => id.split(CAUGHT_UP)[0] ?? id;
const member = ({ id, name }: Member): Member => ({ id, name });

interface OwnerSaid {
	id: string;
	text: string;
}

export interface Outgoing {
	key: string;
	bot: string;
	delivery: ThreadDelivery;
}

export interface Stopping {
	key: string;
	bot: string;
	posts: string[];
}

export class Threads {
	readonly #storage: TransactionalKv;
	readonly #kv: SyncKvStorage;
	readonly #timeline: Timeline;
	readonly #isLead: (bot: string) => boolean;

	constructor(
		storage: TransactionalKv,
		timeline: Timeline,
		isLead: (bot: string) => boolean = () => false,
	) {
		this.#isLead = isLead;
		this.#storage = storage;
		this.#kv = storage.kv;
		this.#timeline = timeline;
	}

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

	read(id: string, after = 0): ThreadRead | null {
		const thread = this.get(id);
		const isKnownEntry = Number.isInteger(after) && after > 0 && after <= this.#lastSeq(id);
		if (!thread || !isKnownEntry) return this.view(id);
		return { ...thread, after, newEntries: this.#entries(id, after) };
	}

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

	say(
		id: string,
		from: Sender,
		operation: string,
		text: string,
		{ zone, ...read }: AppsRead & { zone?: string } = {},
	): ThreadEntry | undefined {
		const by = from === "owner" ? "owner" : from.id;
		const seen = `threadPost:${id}:${by}:${operation}`;
		const before = this.#kv.get<string>(seen);
		if (before) return this.#kv.get<ThreadEntry>(before);
		const thread = this.get(id);
		if (!thread) return undefined;
		if (from !== "owner" && !this.#answers(thread, from.id, operation)) return undefined;
		const at = new Date().toISOString();
		const sender = from === "owner" ? from : member(from);
		const isStop = from === "owner" && isStopOrder(text);
		const asked =
			from === "owner"
				? whoAnswersOwner(text, thread.members, this.#isLead)
				: whoAnswersBot(text, from.id, thread.members);
		return this.#storage.transactionSync(() => {
			const stop =
				sender === "owner"
					? undefined
					: (thread.stop ?? this.#limit(thread, sender, at, asked.length > 0));
			const entry = this.#append(
				id,
				{ kind: "message", from: sender, text, ...appsReadIn(read) },
				at,
			);
			this.#kv.put(seen, this.#entryKey(id, entry.seq));
			const post: ThreadPost = { id: entry.id, from: sender, text, at, ...appsReadIn(read) };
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
			if (isStop) this.#stopAll(thread);
			else {
				const asking = { ...post, ...(sender === "owner" && zone ? { zone } : {}) };
				for (const bot of asked) this.#send(thread, bot.id, asking, entry.seq);
			}
			return entry;
		});
	}

	failed(id: string, from: Member, turn: string, text: string): void {
		const seen = `threadFailed:${id}:${from.id}:${turn}`;
		const thread = this.get(id);
		if (!thread || this.#kv.get(seen) || !this.#answers(thread, from.id, turn)) return;
		this.#storage.transactionSync(() => {
			this.#append(id, { kind: "failed", bot: member(from), text }, new Date().toISOString());
			this.#kv.put(seen, true);
		});
	}

	#stopAll({ id }: GroupThreadRecord): void {
		const seqs = this.#seqs(id);
		for (const { key, bot, delivery } of this.#unstarted()) {
			if (delivery.thread.id !== id) continue;
			this.#kv.delete(key);
			this.#unsend(id, bot, delivery, seqs);
		}
		const underWay = new Map<string, string[]>();
		for (const [key] of this.#kv.list({ prefix: "threadBegun:" })) {
			const [, bot = "", ...post] = key.split(":");
			const begun = post.join(":");
			const hasAnswered = this.#kv.get(`threadPost:${id}:${bot}:${begun}`) !== undefined;
			if (hasAnswered || this.threadOf(bot, begun) !== id) continue;
			underWay.set(bot, [...(underWay.get(bot) ?? []), begun]);
		}
		for (const [bot, posts] of underWay) {
			this.#kv.put<string[]>(`threadStopping:${bot}:${id}`, posts);
		}
	}

	stopping(): Stopping[] {
		return [...this.#kv.list<string[]>({ prefix: "threadStopping:" })].map(([key, posts]) => ({
			key,
			bot: key.split(":")[1] ?? "",
			posts,
		}));
	}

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

	#limit(
		thread: GroupThreadRecord,
		from: Member,
		at: string,
		wakesBots: boolean,
	): ThreadStopRecord | undefined {
		if (!wakesBots) return undefined;
		const since: Member[] = [];
		for (const entry of this.#entries(thread.id).reverse()) {
			if (entry.kind !== "message") continue;
			if (entry.from === "owner") break;
			since.push(entry.from);
		}
		const rateKey = `threadRate:${thread.id}`;
		const cleared = this.#kv.get<string>(`threadCleared:${thread.id}`) ?? "";
		const after = new Date(Date.parse(at) - THREAD_RATE_WINDOW_MS).toISOString();
		const recent = (this.#kv.get<string[]>(rateKey) ?? []).filter(
			(each) => each > after && each > cleared,
		);
		recent.push(at);
		this.#kv.put(rateKey, recent);
		const bot = member(from);
		if (recent.length >= MAX_THREAD_RATE) {
			return { kind: "rate", bot, at, count: recent.length };
		}
		if (since.length + 1 >= MAX_THREAD_HOPS) {
			const other = since.find(({ id }) => id !== from.id) ?? from;
			return { kind: "hops", bot, with: member(other), at, count: since.length + 1 };
		}
		return undefined;
	}

	stop(id: string, stop: ThreadStopRecord): void {
		const thread = this.get(id);
		if (!thread || thread.stop) return;
		this.#storage.transactionSync(() => {
			this.#kv.put<GroupThreadRecord>(`thread:${id}`, { ...thread, stop });
			this.#halt(thread, stop);
		});
	}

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

	#unstarted(bot?: string): Outgoing[] {
		const prefix = bot === undefined ? "threadAccepted:" : `threadAccepted:${bot}:`;
		const accepted = [...this.#kv.list<ThreadDelivery>({ prefix })].map(([key, delivery]) => ({
			key,
			bot: key.split(":")[1] ?? "",
			delivery,
		}));
		return [...this.outgoing(bot), ...accepted];
	}

	answering(id: string, running: Readonly<Record<string, string>>): string[] {
		const asked = this.#unstarted().flatMap(({ bot, delivery }) =>
			delivery.thread.id === id ? [bot] : [],
		);
		const atWork = Object.entries(running).flatMap(([bot, turn]) =>
			this.threadOf(bot, turn) === id ? [bot] : [],
		);
		const members = this.get(id)?.members ?? [];
		return members.flatMap(({ id: bot }) =>
			asked.includes(bot) || atWork.includes(bot) ? [bot] : [],
		);
	}

	live(bot: string, post: string): boolean {
		return Boolean(this.#kv.get(`threadBegun:${bot}:${post}`)) || this.#may(bot, post);
	}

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

	released(bot: string, post: string): void {
		this.#storage.transactionSync(() => {
			for (const { key, delivery } of this.#unstarted(bot)) {
				if (delivery.id !== post) continue;
				this.#kv.delete(key);
				this.#unsend(delivery.thread.id, bot, delivery, this.#seqs(delivery.thread.id));
			}
		});
	}

	threadOf(bot: string, turn: string): string | undefined {
		return /^thread:(.+):[^:]+$/.exec(this.scopeOf(bot, turn) ?? "")?.[1];
	}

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
				this.#unsend(id, bot, delivery, seqs);
			}
		});
		return this.view(id);
	}

	isIn(id: string, bot: string): boolean {
		return Boolean(this.get(id)?.members.some(({ id: each }) => each === bot));
	}

	scopeOf(bot: string, turn: string): string | undefined {
		return this.#kv.get<string>(`threadTurn:${bot}:${turn}`);
	}

	outgoing(bot?: string): Outgoing[] {
		const prefix = bot === undefined ? "threadDelivery:" : `threadDelivery:${bot}:`;
		return [...this.#kv.list<ThreadDelivery>({ prefix })].map(([key, delivery]) => ({
			key,
			bot: key.split(":")[1] ?? "",
			delivery,
		}));
	}

	waiting(key: string): boolean {
		return this.#kv.get(key) !== undefined;
	}

	delivered(key: string): void {
		this.#kv.delete(key);
	}

	accepted(key: string, bot: string): void {
		const delivery = this.#kv.get<ThreadDelivery>(key);
		if (!delivery) return;
		this.#storage.transactionSync(() => {
			this.#kv.delete(key);
			this.#kv.put(`threadAccepted:${bot}:${delivery.id}`, delivery);
		});
	}

	#entries(id: string, after = 0): ThreadEntry[] {
		const prefix = `threadEntry:${id}:`;
		const startAfter = this.#entryKey(id, after);
		return [...this.#kv.list<ThreadEntry>({ prefix, startAfter })].map(([, entry]) => entry);
	}

	#lastSeq = (id: string) => this.#kv.get<number>(`threadSeq:${id}`) ?? 0;

	#seqs = (id: string) => new Map(this.#entries(id).map((entry) => [entry.id, entry.seq]));

	#entryKey = (id: string, seq: number) => `threadEntry:${id}:${pad(seq)}`;

	#append(id: string, entry: DistributiveOmit<ThreadEntry, "id" | "seq" | "at">, at: string) {
		const seq = this.#lastSeq(id) + 1;
		const kept = { ...entry, id: crypto.randomUUID(), seq, at } as ThreadEntry;
		this.#kv.put(`threadSeq:${id}`, seq);
		this.#kv.put(this.#entryKey(id, seq), kept);
		return kept;
	}

	#send(
		thread: GroupThreadRecord,
		bot: string,
		post: ThreadPost & Pick<ThreadDelivery, "zone">,
		seq: number,
	): void {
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
				? [
						{
							id: entry.id,
							from: entry.from,
							text: entry.text,
							at: entry.at,
							...appsReadIn(entry),
						},
					]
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
