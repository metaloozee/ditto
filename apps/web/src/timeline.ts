// The team timeline, as its Workspace object keeps it: who said what to whom, in the order the
// Workspace heard it. Each entry is recorded once by its ID and never edited, except that a
// result gains the verdict on it. Deleting a bot drops the owner's direct messages to it; every other
// entry names the bots at both ends, so it still reads right.

import type {
	DelegatedTask,
	Member,
	SaidToBot,
	TaskResult,
	TaskVerdict,
	ThreadPost,
	ThreadRef,
	ThreadStopRecord,
	TimelineRecord,
} from "./workspace-rpc.ts";

const member = ({ id, name }: Member): Member => ({ id, name });

/** Where entry `seq` is kept: the keys sort in the order the Workspace heard them. */
const keyOf = (seq: number) => `timeline:${String(seq).padStart(12, "0")}`;

export class Timeline {
	readonly #kv: SyncKvStorage;

	constructor(storage: DurableObjectStorage) {
		this.#kv = storage.kv;
	}

	/** Every entry, oldest first. */
	entries(): TimelineRecord[] {
		return [...this.#kv.list<TimelineRecord>({ prefix: "timeline:" })].map(([, record]) => record);
	}

	/** The owner's direct message to `bot`. */
	said(bot: Member, { id, text, at }: SaidToBot): void {
		const to = member(bot);
		const place = { kind: "direct", bot: to } as const;
		this.#add({ kind: "message", id: `message:${id}`, at, from: "owner", to, place, text });
	}

	/** `post`, said in `thread` to everyone else in it. */
	threadSaid(thread: ThreadRef, { id, from, text, at }: ThreadPost): void {
		const sender = from === "owner" ? from : member(from);
		const bots = thread.members.map(member).filter((bot) => from === "owner" || bot.id !== from.id);
		const to = from === "owner" ? bots : (["owner", ...bots] as const);
		const place = { ...thread, members: thread.members.map(member) };
		this.#add({
			kind: "thread-message",
			id: `thread:${id}`,
			at,
			from: sender,
			to: [...to],
			thread: place,
			text,
		});
	}

	/** `thread`, which a bot stopped for `stop`. */
	threadStopped({ id, name, members }: ThreadRef, stop: ThreadStopRecord): void {
		const thread = { id, ...(name ? { name } : {}), members: members.map(member) };
		this.#add({
			kind: "thread-stopped",
			id: `stopped:${id}:${stop.at}`,
			at: stop.at,
			thread,
			stop,
		});
	}

	/** `task`, as its requester handed it to its bot. */
	assigned(task: DelegatedTask): void {
		this.#add({
			kind: "assigned",
			id: `assigned:${task.id}`,
			at: task.createdAt,
			from: member(task.requester),
			to: member(task.bot),
			task: task.title,
			subtask: Boolean(task.parent),
		});
	}

	/** `result`, as `task`'s bot sent it to the requester. */
	proposed(task: DelegatedTask, result: TaskResult): void {
		this.#add({
			kind: "result",
			id: `result:${result.operation}`,
			at: result.at,
			from: member(task.bot),
			to: member(task.requester),
			task: task.title,
			files: result.files.map(({ name }) => name),
		});
	}

	/** The requester's `verdict` on `result`. */
	ruled(result: TaskResult, verdict: TaskVerdict): void {
		const key = this.#kv.get<string>(`timelineEntry:result:${result.operation}`);
		const record = key ? this.#kv.get<TimelineRecord>(key) : undefined;
		if (!key || record?.kind !== "result") return;
		const kind = verdict.outcome === "accepted" ? "verified" : "returned";
		const note = (verdict.missing ?? []).join(" ");
		this.#kv.put<TimelineRecord>(key, { ...record, verdict: { kind, note } });
	}

	/** Drops deleted `bot`'s direct conversation. What it said in threads and its tasks stay. */
	forget(bot: string): void {
		const entries = [...this.#kv.list<TimelineRecord>({ prefix: "timeline:" })];
		for (const [key, record] of entries) {
			if (record.kind !== "message" || record.place.bot.id !== bot) continue;
			this.#kv.delete(key);
			this.#kv.delete(`timelineEntry:${record.id}`);
		}
	}

	/** Adds `record` after every other entry, unless an entry of its ID is already there. */
	#add(record: TimelineRecord): void {
		const seen = `timelineEntry:${record.id}`;
		if (this.#kv.get(seen)) return;
		const seq = (this.#kv.get<number>("timelineSeq") ?? 0) + 1;
		const key = keyOf(seq);
		this.#kv.put("timelineSeq", seq);
		this.#kv.put(key, record);
		this.#kv.put(seen, key);
	}
}
