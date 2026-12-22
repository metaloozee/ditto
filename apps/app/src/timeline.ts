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

const keyOf = (seq: number) => `timeline:${String(seq).padStart(12, "0")}`;

export type TransactionalKv = Pick<DurableObjectStorage, "kv" | "transactionSync">;

export class Timeline {
	readonly #kv: SyncKvStorage;

	constructor(storage: TransactionalKv) {
		this.#kv = storage.kv;
	}

	entries(): TimelineRecord[] {
		return [...this.#kv.list<TimelineRecord>({ prefix: "timeline:" })].map(([, record]) => record);
	}

	said(bot: Member, { id, text, at }: SaidToBot): void {
		const to = member(bot);
		const place = { kind: "direct", bot: to } as const;
		this.#add({ kind: "message", id: `message:${id}`, at, from: "owner", to, place, text });
	}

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

	ruled(result: TaskResult, verdict: TaskVerdict): void {
		const key = this.#kv.get<string>(`timelineEntry:result:${result.operation}`);
		const record = key ? this.#kv.get<TimelineRecord>(key) : undefined;
		if (!key || record?.kind !== "result") return;
		const kind = verdict.outcome === "accepted" ? "verified" : "returned";
		const note = (verdict.missing ?? []).join(" ");
		this.#kv.put<TimelineRecord>(key, { ...record, verdict: { kind, note } });
	}

	forget(bot: string): void {
		const entries = [...this.#kv.list<TimelineRecord>({ prefix: "timeline:" })];
		for (const [key, record] of entries) {
			if (record.kind !== "message" || record.place.bot.id !== bot) continue;
			this.#kv.delete(key);
			this.#kv.delete(`timelineEntry:${record.id}`);
		}
	}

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
