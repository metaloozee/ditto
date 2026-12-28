import type { AppFailure } from "./app-rpc.ts";
import { unhandledKind } from "./lib/actions.ts";
import type { OpenedPullRequest } from "./lib/pushes.ts";
import type {
	ActionApproval,
	AnsweredVia,
	AppChangeAction,
	GatedAction,
	PushAction,
	ReadPart,
	ShellAction,
	TaskAction,
	TooLate,
	UncertainAnswer,
} from "./workspace-rpc.ts";

interface DispatchOf<A extends GatedAction> {
	id: string;
	bot: string;
	task: string;
	turn: string;
	action: A;
	call?: string;
	digest: string;
	seq: number;
	by: "approval" | "rule" | "review" | "retry";
	sentAt: string;
	lostAt?: string;
	answer?: UncertainAnswer;
	answeredAt?: string;
	answeredVia?: AnsweredVia;
}

export interface ShellDispatch extends DispatchOf<ShellAction> {
	status: "sent" | "started" | "refused" | "unknown";
	cursor: { started: string; after: number } | null;
	job?: string;
	timeout?: number;
	read?: boolean;
	recovered?: boolean;
	exit?: number | null;
	stopped?: true;
}

export interface AppDispatch extends DispatchOf<AppChangeAction> {
	status: "sent" | "done" | "refused" | "unknown";
	result?: ReadPart;
	why?: AppFailure;
	tooLate?: TooLate;
}

export interface PushDispatch extends DispatchOf<PushAction> {
	status: "sent" | "pushed" | "done" | "refused" | "unknown";
	missing?: true;
	opened?: OpenedPullRequest;
	tooLate?: TooLate;
}

export type Dispatch = ShellDispatch | AppDispatch | PushDispatch;

type Unsent<D> = D extends Dispatch ? Omit<D, "id" | "seq" | "status" | "sentAt"> : never;

export const isShellDispatch = (sent: Dispatch): sent is ShellDispatch =>
	sent.action.kind === "shell";

export const isAppDispatch = (sent: Dispatch): sent is AppDispatch => sent.action.kind === "app";

export const isPushDispatch = (sent: Dispatch): sent is PushDispatch => sent.action.kind === "push";

const hasArrived = ({ status }: PushDispatch) => status === "pushed" || status === "done";

function whatCameOf(sent: Dispatch): Pick<TaskAction, "outcome" | "started" | "exit"> {
	if (isShellDispatch(sent)) {
		return {
			outcome: sent.status === "unknown" ? "unknown" : sent.stopped ? "stopped" : "confirmed",
			started: sent.job !== undefined,
			...(sent.exit === undefined ? {} : { exit: sent.exit }),
		};
	}
	if (isAppDispatch(sent)) {
		return {
			outcome: sent.status === "unknown" ? "unknown" : "confirmed",
			started: sent.status === "done",
		};
	}
	if (isPushDispatch(sent)) {
		return {
			outcome: sent.status === "unknown" ? "unknown" : "confirmed",
			started: hasArrived(sent),
		};
	}
	return unhandledKind(sent);
}

function tookEffect(sent: Dispatch): boolean {
	if (isShellDispatch(sent)) {
		return (
			sent.status === "started" &&
			(sent.by !== "review" || Boolean(sent.recovered) || Boolean(sent.stopped))
		);
	}
	if (isAppDispatch(sent)) return sent.status === "done";
	if (isPushDispatch(sent)) return hasArrived(sent);
	return unhandledKind(sent);
}

export const effectOf = (sent: Dispatch): TaskAction => ({
	...sent.action,
	id: sent.id,
	task: sent.task,
	sentAt: sent.sentAt,
	...whatCameOf(sent),
	...(sent.lostAt ? { lostAt: sent.lostAt } : {}),
	...(sent.answer ? { answer: sent.answer, answeredAt: sent.answeredAt } : {}),
	...(sent.answeredVia ? { answeredVia: sent.answeredVia } : {}),
	...("tooLate" in sent && sent.tooLate ? { tooLate: sent.tooLate } : {}),
	...("missing" in sent && sent.missing ? { missing: sent.missing } : {}),
});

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

	#all(): Dispatch[] {
		return [...this.#storage.kv.list<Dispatch>({ prefix: "dispatch:" })].map(
			([, dispatch]) => dispatch,
		);
	}

	by(bot: string): Dispatch[] {
		return this.#all().filter((dispatch) => dispatch.bot === bot);
	}

	pushes(): PushDispatch[] {
		return this.#all().filter(isPushDispatch);
	}

	uncertain(): Dispatch[] {
		return this.#all().filter(({ status }) => status === "unknown");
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

	async begin<S extends Unsent<Dispatch>>(sent: S, spent?: ActionApproval) {
		const dispatch = {
			...sent,
			id: `dispatch-${crypto.randomUUID()}`,
			seq: (this.of(sent.task).at(-1)?.seq ?? 0) + 1,
			status: "sent" as const,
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

	update<D extends Dispatch>(dispatch: D, change: Partial<D>): D {
		const changed = { ...dispatch, ...change };
		this.#storage.kv.put(keyOf(changed), changed);
		if (changed.status !== "sent") this.#storage.kv.delete(SENDING + changed.id);
		return changed;
	}

	effects(task: string): TaskAction[] {
		return this.of(task)
			.filter((sent) => sent.status === "unknown" || tookEffect(sent))
			.map(effectOf);
	}
}
