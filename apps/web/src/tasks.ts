// The work bots hand each other (ADR-0008), as the Workspace object keeps it: each task, what
// its bot still has to be told, and what the owner was shown of it. Every change of state goes
// through `move`, and every result comes in through `proposeResult`.
import type { TurnPublication } from "./bot-rpc.ts";
import {
	type ActionApproval,
	type Assignment,
	type AssignOrder,
	type DelegatedTask,
	MAX_TASK_DEPTH,
	type Member,
	type OrderingTurn,
	type ProposedResult,
	type ReturnedResult,
	TASK_BRIEF_LENGTH,
	TASK_TITLE_LENGTH,
	type TaskAction,
	type TaskAuthority,
	type TaskFile,
	type TaskState,
	type TaskUpdate,
	type TaskView,
} from "./workspace-rpc.ts";

const FINAL: readonly TaskState[] = ["completed", "failed", "cancelled"];

export const isFinal = ({ state }: Pick<DelegatedTask, "state">) => FINAL.includes(state);

/**
 * Whether `task` just reached something the owner is told of in the conversation. An approval or
 * an uncertain action it waits for is told from its own record.
 */
const reported = (task: DelegatedTask) =>
	isFinal(task) || task.state === "stalled" || isProposed(task);

/** Whether `task` has a result that still waits to be checked. */
const isProposed = ({ state, waitsFor }: DelegatedTask) =>
	state === "waiting" && waitsFor?.kind === "check";

/**
 * Something a bot still has to be told: a task to take on, the result of one it handed on, or how
 * the tree of `task` stands now, for the bot whose conversation shows it. `token` changes when the
 * same thing is due again.
 */
export interface Delivery {
	id: string;
	task: string;
	kind: "assignment" | "result" | "news";
	token: string;
}

/** An order with everything the Workspace resolved about it. */
export interface Draft {
	order: AssignOrder;
	requester: Member;
	/** The bot the order names, if the team has one. */
	bot: Member | undefined;
	chiefOfStaff: string;
	turn: OrderingTurn;
}

/** A task as it is stored: with the order that made it, the task its tree starts at, and its place. */
interface Kept extends DelegatedTask {
	order: string;
	root: string;
	seq: number;
	notices: TaskUpdate[];
}

/** `task` as kept before tasks had files, too. */
const whole = (task: Kept): Kept => ({ ...task, files: task.files ?? [] });

export class Tasks {
	readonly #storage: DurableObjectStorage;

	constructor(storage: DurableObjectStorage) {
		this.#storage = storage;
	}

	/** Every task, in the order they were assigned. */
	#all(): Kept[] {
		return [...this.#storage.kv.list<Kept>({ prefix: "task:" })]
			.map(([, task]) => whole(task))
			.sort((a, b) => a.seq - b.seq);
	}

	get(id: string): DelegatedTask | undefined {
		return this.#kept(id);
	}

	#kept(id: string): Kept | undefined {
		const task = this.#storage.kv.get<Kept>(`task:${id}`);
		return task && whole(task);
	}

	/** The task `bot` works on in turn `turn`, if another bot started that turn. */
	ofTurn(bot: string, turn: string): DelegatedTask | undefined {
		return this.#ofTurn(bot, turn);
	}

	#ofTurn(bot: string, turn: string): Kept | undefined {
		const id = this.#storage.kv.get<string>(`taskTurn:${turn}`);
		const task = id ? this.#kept(id) : undefined;
		return task?.bot.id === bot ? task : undefined;
	}

	/** The task the same order from `requester` already made. */
	ordered(requester: string, operation: string): DelegatedTask | undefined {
		return this.#all().find((task) => task.order === `${requester}:${operation}`);
	}

	/** The open tasks `bot` handed on. */
	openFrom(bot: string): DelegatedTask[] {
		return this.#all().filter((task) => task.requester.id === bot && !isFinal(task));
	}

	/**
	 * Why `draft` can't be assigned, for the bot that ordered it, or whose it becomes, the task it
	 * goes under, and what it may act on: the owner's message itself, or no more than that task may.
	 */
	#check({
		order,
		requester,
		bot,
		chiefOfStaff,
		turn,
	}: Draft): { refused: string } | { bot: Member; parent?: Kept; authority: TaskAuthority } {
		const title = order.title.trim();
		const brief = order.brief.trim();
		if (!title || title.length > TASK_TITLE_LENGTH) {
			return { refused: `Give the task a title of up to ${TASK_TITLE_LENGTH} characters.` };
		}
		if (!brief || brief.length > TASK_BRIEF_LENGTH) {
			return { refused: `Give the task a brief of up to ${TASK_BRIEF_LENGTH} characters.` };
		}
		let parent: Kept | undefined;
		let authority: TaskAuthority;
		if ("task" in turn) {
			parent = this.#ofTurn(requester.id, turn.id);
			if (!parent || parent.id !== turn.task) {
				return { refused: "That task isn't yours, so you can't hand any of it on." };
			}
			if (isFinal(parent)) return { refused: "That task is over, so nothing more is handed on." };
			if (parent.depth >= MAX_TASK_DEPTH) {
				return {
					refused:
						"This work was already handed on as far as it may go. Do it yourself, or say what you need.",
				};
			}
			authority = parent.authority;
		} else {
			if (requester.id !== chiefOfStaff) {
				return { refused: "Only Ditto starts a task. Ask the owner to give this one to Ditto." };
			}
			authority = { bot: requester.id, turn: turn.id, message: turn.message };
		}
		if (bot?.id === requester.id) return { refused: "You can't assign a task to yourself." };
		for (let above = parent; above; above = above.parent ? this.#kept(above.parent) : undefined) {
			if (bot && (bot.id === above.requester.id || bot.id === above.bot.id)) {
				return { refused: `${bot.name} is waiting for this work, so it can't take it on.` };
			}
		}
		if (!bot) return { refused: `There is no bot named ${order.bot} on the team.` };
		return { bot, parent, authority };
	}

	whyNot(draft: Draft): string | undefined {
		const checked = this.#check(draft);
		return "refused" in checked ? checked.refused : undefined;
	}

	/**
	 * Keeps `draft` as a pending task and its assignment's delivery, in one write. An order that
	 * made a task already answers that one. Answers why not.
	 */
	assign(draft: Draft): { assigned: DelegatedTask } | { refused: string } {
		const { order, requester } = draft;
		const before = this.ordered(requester.id, order.operation);
		if (before) return { assigned: before };
		const checked = this.#check(draft);
		if ("refused" in checked) return checked;
		const { bot, parent, authority } = checked;
		const now = new Date().toISOString();
		const id = `task-${crypto.randomUUID()}`;
		const task: Kept = {
			id,
			title: order.title.trim(),
			brief: order.brief.trim(),
			state: "pending",
			requester,
			bot,
			...(parent ? { parent: parent.id } : {}),
			depth: (parent?.depth ?? 0) + 1,
			authority,
			files: [],
			createdAt: now,
			updatedAt: now,
			order: `${requester.id}:${order.operation}`,
			root: parent?.root ?? id,
			seq: (this.#all().at(-1)?.seq ?? 0) + 1,
			notices: [],
		};
		this.#storage.transactionSync(() => {
			const turnId = crypto.randomUUID();
			this.#storage.kv.put(`taskTurn:${turnId}`, id);
			this.#due({ id: turnId, task: id, kind: "assignment" });
			this.#keep({ ...task, notices: noticed(task) });
		});
		return { assigned: task };
	}

	/**
	 * Moves task `id` to `state`, and has the owner's page told. The one way a task changes state:
	 * nothing leaves a final state, and only a task still on its way becomes assigned. Null when the
	 * move isn't one.
	 */
	move(
		id: string,
		state: Exclude<TaskState, "pending">,
		{ waitsFor }: Pick<DelegatedTask, "waitsFor"> = {},
	): DelegatedTask | null {
		const task = this.#kept(id);
		if (!task || isFinal(task)) return null;
		if (state === "assigned" && task.state !== "pending") return null;
		if (state === task.state && JSON.stringify(waitsFor) === JSON.stringify(task.waitsFor)) {
			return null;
		}
		// The hand-over is one notice, which settles once the bot has the task.
		const notices = task.notices.map((each) =>
			each.state === "pending" ? { ...each, state: "assigned" as const } : each,
		);
		const { waitsFor: _, ...rest } = task;
		const moved: Kept = {
			...rest,
			...(waitsFor ? { waitsFor } : {}),
			state,
			updatedAt: new Date().toISOString(),
			notices,
		};
		if (reported(moved)) moved.notices = noticed(moved);
		this.#storage.transactionSync(() => this.#keep(moved));
		return moved;
	}

	/** Keeps `file`, which its bot published for task `id`, in place of an earlier one from its path. */
	published(id: string, file: TaskFile): void {
		const task = this.#kept(id);
		if (!task) return;
		const files = [...task.files.filter(({ path }) => path !== file.path), file];
		this.#storage.transactionSync(() => this.#keep({ ...task, files }));
	}

	/** `bot` began turn `turn` on its task. Told late, once the turn is over, it changes nothing. */
	started(bot: string, turn: string): void {
		const task = this.#ofTurn(bot, turn);
		if (!task || this.#hasEnded(turn)) return;
		const handedOn = task.state === "waiting" && task.waitsFor?.kind === "subtasks";
		if (task.state === "pending" || task.state === "assigned" || handedOn) {
			this.move(task.id, "running");
		}
	}

	/**
	 * Keeps `result` as what `bot` proposes for the task of its turn, with the task's files, and its
	 * delivery to the requester, in one write. The one way a result enters. An operation counts
	 * once, however often it is told.
	 */
	proposeResult(bot: string, { operation, turn, text }: ProposedResult): void {
		const task = this.#ofTurn(bot, turn);
		const seen = `taskResult:${operation}`;
		if (!task || this.#storage.kv.get(seen)) return;
		const { files } = task;
		const said =
			text.trim() ||
			files
				.filter((file) => file.turn === turn)
				.map(({ name }) => `Published ${name}.`)
				.join("\n");
		if (!said) return this.endedWithoutResult(bot, turn);
		this.#storage.transactionSync(() => {
			this.#storage.kv.put(seen, true);
			this.#end(turn);
			if (isFinal(task) || isProposed(task)) return;
			if (this.#awaits(task)) {
				this.move(task.id, "waiting", { waitsFor: { kind: "subtasks" } });
				return;
			}
			const delivery = crypto.randomUUID();
			const at = new Date().toISOString();
			const result = { operation, turn, text: said, files, at, delivery };
			this.#storage.kv.put<Kept>(`task:${task.id}`, { ...task, result });
			// The requester reads it in a turn on its own task, when this was a part of one.
			if (task.parent) this.#storage.kv.put(`taskTurn:${delivery}`, task.parent);
			this.#due({ id: delivery, task: task.id, kind: "result" });
			this.move(task.id, "waiting", { waitsFor: { kind: "check" } });
		});
	}

	/** `bot`'s turn `turn` ended with nothing to propose: its task stalls, unless other work is out. */
	endedWithoutResult(bot: string, turn: string): void {
		const task = this.#ofTurn(bot, turn);
		if (!task || this.#hasEnded(turn)) return;
		this.#storage.transactionSync(() => {
			this.#end(turn);
			if (isProposed(task)) return;
			if (this.#awaits(task)) {
				this.move(task.id, "waiting", { waitsFor: { kind: "subtasks" } });
			} else this.move(task.id, "stalled");
		});
	}

	#end(turn: string): void {
		this.#storage.kv.put(`taskTurnEnded:${turn}`, true);
	}

	#hasEnded(turn: string): boolean {
		return this.#storage.kv.get(`taskTurnEnded:${turn}`) === true;
	}

	/** Whether work `task`'s bot handed on is still out: not over, and no result of it read yet. */
	#awaits(task: Kept): boolean {
		return this.#all().some(
			(each) =>
				each.parent === task.id &&
				!isFinal(each) &&
				!(isProposed(each) && each.result && this.#hasEnded(each.result.delivery)),
		);
	}

	/** Result delivery `id` of task `task` as its requester receives it, while it still matters. */
	returned(id: string, task: string): ReturnedResult | undefined {
		const kept = this.#kept(task);
		const parent = kept?.parent ? this.#kept(kept.parent) : undefined;
		if (!kept?.result || kept.result.delivery !== id) return undefined;
		if (isFinal(kept) || (parent && isFinal(parent))) return undefined;
		const { title, bot, authority, result } = kept;
		const within = parent && assignmentOf(id, parent);
		return {
			id,
			task,
			title,
			from: bot,
			text: result.text,
			files: result.files.map(fileShown),
			authority,
			...(within
				? {
						within: {
							task: within.task,
							title: within.title,
							from: within.from,
							depth: within.depth,
							authority: within.authority,
						},
					}
				: {}),
		};
	}

	/** Stores `task`, and makes news of its tree due. */
	#keep(task: Kept): void {
		this.#storage.kv.put(`task:${task.id}`, task);
		this.#due({ id: `news:${task.root}`, task: task.root, kind: "news" });
	}

	/** Something shown with task `id` changed, though not its state: has the owner's page told. */
	changed(id: string): void {
		const task = this.#kept(id);
		if (task) this.#due({ id: `news:${task.root}`, task: task.root, kind: "news" });
	}

	#due(delivery: Omit<Delivery, "token">): void {
		this.#storage.kv.put<Delivery>(`taskDelivery:${delivery.id}`, {
			...delivery,
			token: crypto.randomUUID(),
		});
	}

	/** What bots still have to be told. */
	deliveries(): Delivery[] {
		return [...this.#storage.kv.list<Delivery>({ prefix: "taskDelivery:" })].map(
			([, delivery]) => delivery,
		);
	}

	/** `delivery` arrived: it goes, unless the same thing fell due again meanwhile. */
	delivered({ id, token }: Delivery): void {
		const key = `taskDelivery:${id}`;
		if (this.#storage.kv.get<Delivery>(key)?.token === token) this.#storage.kv.delete(key);
	}

	/**
	 * The tasks started by the owner's word to `bot`, oldest first, each with everything under it, as
	 * the owner's page shows them. `approvals` are the workspace's, and `actionsOf` what a task did.
	 */
	views(
		bot: string,
		approvals: ActionApproval[],
		actionsOf: (task: string) => TaskAction[],
	): TaskView[] {
		const all = this.#all();
		return all
			.filter((task) => task.id === task.root && task.requester.id === bot)
			.map((root) => {
				const tree = all.filter((task) => task.root === root.id);
				return {
					...shown(root),
					subtasks: tree.filter((task) => task !== root).map(shown),
					files: root.files.map(fileShown),
					notices: root.notices,
					approvals: approvals.filter((approval) => tree.some(({ id }) => id === approval.task)),
					actions: tree.flatMap(({ id }) => actionsOf(id)),
				};
			});
	}
}

/** `task`'s notices with how it stands now. A subtask has none: it shows inside its task instead. */
const noticed = (task: Kept): TaskUpdate[] => {
	const { parent, notices, state, waitsFor, files, updatedAt } = task;
	if (parent) return notices;
	const notice: TaskUpdate = { id: `notice-${crypto.randomUUID()}`, at: updatedAt, state };
	// The files a result came with stay on its notice, whatever is published later.
	const proposed = isProposed(task) ? { waitsFor, files: files.map(fileShown) } : {};
	return [...notices, { ...notice, ...proposed }];
};

const fileShown = ({ name, bytes, link }: TaskFile): TurnPublication => ({ name, bytes, link });

const shown = ({ id, title, bot, state, waitsFor }: DelegatedTask) => ({
	id,
	title,
	bot,
	state,
	...(waitsFor ? { waitsFor } : {}),
});

/** Task `task` as its bot receives it, under delivery `id`. */
export const assignmentOf = (id: string, task: DelegatedTask): Assignment => ({
	id,
	task: task.id,
	title: task.title,
	brief: task.brief,
	from: task.requester,
	depth: task.depth,
	authority: task.authority,
});
