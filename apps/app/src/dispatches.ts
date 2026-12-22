import type {
	ActionApproval,
	AnsweredVia,
	GatedAction,
	TaskAction,
	UncertainAnswer,
} from "./workspace-rpc.ts";

export interface Dispatch {
	id: string;
	bot: string;
	task: string;
	turn: string;
	action: GatedAction;
	call?: string;
	digest: string;
	seq: number;
	by: "approval" | "rule" | "review" | "retry";
	status: "sent" | "started" | "refused" | "unknown";
	sentAt: string;
	cursor: { started: string; after: number } | null;
	job?: string;
	read?: boolean;
	recovered?: boolean;
	exit?: number | null;
	stopped?: true;
	lostAt?: string;
	answer?: UncertainAnswer;
	answeredAt?: string;
	answeredVia?: AnsweredVia;
}

const SENDING = "sending:";

const keyOf = ({ task, id }: Pick<Dispatch, "task" | "id">) => `dispatch:${task}:${id}`;

export class Dispatches {
	readonly #storage: DurableObjectStorage;

	constructor(storage: DurableObjectStorage) {
		this.#storage = storage;
		const lostAt = new Date().toISOString();
		const sending = [...storage.kv.list<Pick<Dispatch, "task" | "id">>({ prefix: SENDING })];
		for (const [key, { task, id }] of sending) {
			const cutOff = this.get(task, id);
			if (cutOff) this.update(cutOff, { status: "unknown", lostAt });
			else storage.kv.delete(key);
		}
	}

	of(task: string): Dispatch[] {
		return [...this.#storage.kv.list<Dispatch>({ prefix: `dispatch:${task}:` })]
			.map(([, dispatch]) => dispatch)
			.sort((a, b) => a.seq - b.seq);
	}

	by(bot: string): Dispatch[] {
		return [...this.#storage.kv.list<Dispatch>({ prefix: "dispatch:" })]
			.map(([, dispatch]) => dispatch)
			.filter((dispatch) => dispatch.bot === bot);
	}

	forget(bot: string, keeps: (task: string) => boolean): void {
		for (const dispatch of this.by(bot)) {
			if (keeps(dispatch.task)) continue;
			this.#storage.kv.delete(keyOf(dispatch));
			this.#storage.kv.delete(SENDING + dispatch.id);
		}
	}

	get(task: string, id: string): Dispatch | undefined {
		return this.#storage.kv.get<Dispatch>(keyOf({ task, id }));
	}

	latest(task: string, digest: string): Dispatch | undefined {
		return this.of(task)
			.filter((each) => each.digest === digest)
			.at(-1);
	}

	open(task: string, bot?: string): Dispatch[] {
		return this.of(task).filter(
			(each) =>
				(bot === undefined || each.bot === bot) &&
				(each.status === "sent" || (each.status === "unknown" && !each.answer)),
		);
	}

	unsettled(task: string, bot?: string): boolean {
		return this.of(task).some(
			(each) =>
				(bot === undefined || each.bot === bot) &&
				each.status === "unknown" &&
				each.answer !== "once",
		);
	}

	async begin(
		sent: Omit<Dispatch, "id" | "seq" | "status" | "sentAt">,
		spent?: ActionApproval,
	): Promise<Dispatch> {
		const dispatch: Dispatch = {
			...sent,
			id: `dispatch-${crypto.randomUUID()}`,
			seq: (this.of(sent.task).at(-1)?.seq ?? 0) + 1,
			status: "sent",
			sentAt: new Date().toISOString(),
		};
		this.#storage.transactionSync(() => {
			if (spent) this.#storage.kv.put(`approval:${spent.id}`, spent);
			this.#storage.kv.put(keyOf(dispatch), dispatch);
			this.#storage.kv.put(SENDING + dispatch.id, { task: dispatch.task, id: dispatch.id });
		});
		await this.#storage.sync();
		return dispatch;
	}

	update(dispatch: Dispatch, change: Partial<Dispatch>): Dispatch {
		const changed = { ...dispatch, ...change };
		this.#storage.kv.put(keyOf(changed), changed);
		if (changed.status !== "sent") this.#storage.kv.delete(SENDING + changed.id);
		return changed;
	}

	effects(task: string): TaskAction[] {
		return this.of(task).flatMap((each) => {
			const { id, action, sentAt, status, by, recovered, stopped, lostAt, answer } = each;
			const counts =
				status === "unknown" || (status === "started" && (by !== "review" || recovered || stopped));
			if (!counts) return [];
			return [
				{
					id,
					task,
					command: action.command,
					outcome: status === "unknown" ? "unknown" : stopped ? "stopped" : "confirmed",
					sentAt,
					started: each.job !== undefined,
					...(each.exit === undefined ? {} : { exit: each.exit }),
					...(lostAt ? { lostAt } : {}),
					...(answer ? { answer, answeredAt: each.answeredAt } : {}),
					...(each.answeredVia ? { answeredVia: each.answeredVia } : {}),
				} satisfies TaskAction,
			];
		});
	}
}
