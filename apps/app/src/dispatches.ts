// Every reviewed command the Workspace sent to the shared computer, written down before it is sent,
// so one whose answer is lost is found again or asked about, never sent twice on its own.
import type {
	ActionApproval,
	AnsweredVia,
	GatedAction,
	TaskAction,
	UncertainAnswer,
} from "./workspace-rpc.ts";

/** One command on its way to the computer, or sent. `id` also names it to the computer's runner. */
export interface Dispatch {
	id: string;
	bot: string;
	/**
	 * The delegated task it was sent in, else its turn. A turn's ID can be another bot's too, when
	 * one thread message started both.
	 */
	task: string;
	turn: string;
	action: GatedAction;
	/** The bot's own name for the try that sent it, by which it asks after a lost answer. */
	call?: string;
	/** Names the exact action, as `ActionApproval.digest` does. */
	digest: string;
	seq: number;
	/** What let it through: `retry` is the owner's word to try an uncertain one once more. */
	by: "approval" | "rule" | "review" | "retry";
	/**
	 * `sent` until the computer answered. `started` once its runner named the job, `refused` when
	 * it said it started nothing, and `unknown` when nobody can tell.
	 */
	status: "sent" | "started" | "refused" | "unknown";
	sentAt: string;
	/** Where the filter's record of shell traffic stood before it was sent. */
	cursor: { started: string; after: number } | null;
	job?: string;
	/** Its bot has read how it went, so the same command again is a new one. */
	read?: boolean;
	/** Its answer was lost, and the runner's own record then showed it had started. */
	recovered?: boolean;
	exit?: number | null;
	/** The owner's cancellation of its task cut it short. */
	stopped?: true;
	lostAt?: string;
	answer?: UncertainAnswer;
	answeredAt?: string;
	answeredVia?: AnsweredVia;
}

/** Names each dispatch still `sent`, so a new instance finds them without reading every one. */
const SENDING = "sending:";

const keyOf = ({ task, id }: Pick<Dispatch, "task" | "id">) => `dispatch:${task}:${id}`;

export class Dispatches {
	readonly #storage: DurableObjectStorage;

	constructor(storage: DurableObjectStorage) {
		this.#storage = storage;
		// Nothing is being sent yet, so the instance that awaited these is gone, their answers with it.
		const lostAt = new Date().toISOString();
		const sending = [...storage.kv.list<Pick<Dispatch, "task" | "id">>({ prefix: SENDING })];
		for (const [key, { task, id }] of sending) {
			const cutOff = this.get(task, id);
			if (cutOff) this.update(cutOff, { status: "unknown", lostAt });
			else storage.kv.delete(key);
		}
	}

	/** What was sent in `task`, in order. */
	of(task: string): Dispatch[] {
		return [...this.#storage.kv.list<Dispatch>({ prefix: `dispatch:${task}:` })]
			.map(([, dispatch]) => dispatch)
			.sort((a, b) => a.seq - b.seq);
	}

	/** What `bot` sent, in its tasks and outside them. */
	by(bot: string): Dispatch[] {
		return [...this.#storage.kv.list<Dispatch>({ prefix: "dispatch:" })]
			.map(([, dispatch]) => dispatch)
			.filter((dispatch) => dispatch.bot === bot);
	}

	/** Drops what deleted `bot` sent, except what `keeps` says a task still shows. */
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

	/**
	 * What was sent in `task`, by `bot` when it is given, with no answer yet: the computer's, or the
	 * owner's once it was lost.
	 */
	open(task: string, bot?: string): Dispatch[] {
		return this.of(task).filter(
			(each) =>
				(bot === undefined || each.bot === bot) &&
				(each.status === "sent" || (each.status === "unknown" && !each.answer)),
		);
	}

	/**
	 * Whether something in `task`, by `bot` when it is given, may have happened and the owner hasn't
	 * let it be tried again.
	 */
	unsettled(task: string, bot?: string): boolean {
		return this.of(task).some(
			(each) =>
				(bot === undefined || each.bot === bot) &&
				each.status === "unknown" &&
				each.answer !== "once",
		);
	}

	/** Writes `sent` down with the approval it spends, in one write, before the command goes out. */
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

	/**
	 * What `task` did outside Ditto, or may have. A command the reviewer let through is ordinary
	 * work in the bot's folder, so it counts only once its answer was lost or it was cut short.
	 */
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
