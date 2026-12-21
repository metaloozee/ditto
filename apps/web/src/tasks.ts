// The work bots hand each other (ADR-0008), as the Workspace object keeps it: each task, what
// its bot still has to be told, and what the owner was shown of it. Every change of state goes
// through `move`, and every result comes in through `proposeResult`.
import type { TurnPublication } from "./bot-rpc.ts";
import { withSteers } from "./lib/action-review.ts";
import { whyNotRequired } from "./task-check.ts";
import type { Timeline } from "./timeline.ts";
import {
	type ActionApproval,
	type Assignment,
	type AssignOrder,
	type CheckOutcome,
	type DelegatedTask,
	type Finding,
	MAX_RETRIES,
	MAX_RETURNS,
	MAX_TASK_DEPTH,
	MAX_TASKS_PER_MESSAGE,
	type Member,
	type OrderingTurn,
	type ProposedResult,
	RESULT_LENGTH,
	type ReturnedResult,
	TASK_BRIEF_LENGTH,
	TASK_TITLE_LENGTH,
	type TaskAction,
	type TaskAuthority,
	type TaskFile,
	type TaskState,
	type TaskUpdate,
	type TaskView,
	waitsOnOwner,
} from "./workspace-rpc.ts";

const FINAL: readonly TaskState[] = ["completed", "failed", "cancelled"];

/** What a task on its way can become without its bot having had it. */
const ENDS_HAND_OVER: readonly TaskState[] = ["cancelled", "stalled", "failed"];

export const isFinal = ({ state }: Pick<DelegatedTask, "state">) => FINAL.includes(state);

/**
 * Whether `task` just reached something the owner is told of in the conversation. An approval or
 * an uncertain action it waits for is told from its own record.
 */
const reported = (task: DelegatedTask) =>
	isFinal(task) || task.state === "stalled" || isProposed(task) || isReturned(task);

/** Whether `task` has a result that still waits to be checked. */
const isProposed = ({ state, waitsFor }: DelegatedTask) =>
	state === "waiting" && waitsFor?.kind === "check";

/** Whether nobody checked the result of `task`, though its requester was asked again. */
const isOverdue = ({ waitsFor }: DelegatedTask) =>
	waitsFor?.kind === "check" && waitsFor.overdue === true;

/** Whether nobody works on `task`, which came to nothing. */
const stopped = ({ state }: DelegatedTask) => state === "stalled" || state === "failed";

/** Whether `task` went back to its bot, which hasn't taken it up again yet. */
const isReturned = ({ state, waitsFor }: DelegatedTask) =>
	state === "waiting" && waitsFor?.kind === "return";

/** Whether `task` is its bot's to get on with. */
const isWorkedOn = (task: DelegatedTask) =>
	["pending", "assigned", "running"].includes(task.state) || isReturned(task);

/** What the result of `task` checked last lacked, until one is accepted. */
const missingFrom = ({ verdict }: DelegatedTask) =>
	verdict && verdict.outcome !== "accepted" ? verdict.missing : undefined;

/**
 * Something a bot still has to be told: a task to take on, the result of one it handed on, that
 * cancelled `task` stops, its commands included, or how the tree of `task` stands now, for the bot
 * whose conversation shows it. `token` changes when the same thing is due again.
 */
export interface Delivery {
	id: string;
	task: string;
	kind: "assignment" | "result" | "stop" | "news";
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
	/** The turn its bot works on it in, or will. */
	turn?: string;
	/** The delivery that tells the requester the task stalled. */
	alert?: string;
	/** How often it was tried again after that. */
	retries?: number;
	/** The last look at it, for work `of`, and how often that work was nudged. */
	look?: { of: string; at: number; nudges: number };
}

/**
 * The turn that has to get further for a task to: its bot's on the work, or its requester's on the
 * result. `of` names the work, which stays the same when a result is sent again.
 */
export interface Watched {
	task: string;
	bot: string;
	turn: string | undefined;
	of: string;
	checks: boolean;
	/** When it last got further, or was looked at, in epoch milliseconds. */
	since: number;
	nudges: number;
}

/** `task` as kept before tasks had files or requirements, too. */
const whole = (task: Kept): Kept => ({
	...task,
	files: task.files ?? [],
	requires: task.requires ?? {},
	returns: task.returns ?? 0,
});

export class Tasks {
	readonly #storage: DurableObjectStorage;

	readonly #timeline: Timeline;

	constructor(storage: DurableObjectStorage, timeline: Timeline) {
		this.#storage = storage;
		this.#timeline = timeline;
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

	/**
	 * `id`, each task it was handed on from, then what the owner's decisions in the turn of the
	 * owner's message behind them hold for: `scopeOf` that bot and turn.
	 */
	lineOf(id: string, scopeOf: (bot: string, turn: string) => string): string[] {
		const line: string[] = [];
		let task = this.#kept(id);
		for (; task; task = task.parent ? this.#kept(task.parent) : undefined) {
			line.push(task.id);
			if (!task.parent) line.push(scopeOf(task.authority.bot, task.authority.turn));
		}
		return line;
	}

	/** The task `bot` works on in turn `turn`, if another bot started that turn. */
	ofTurn(bot: string, turn: string): DelegatedTask | undefined {
		return this.#ofTurn(bot, turn);
	}

	/** The task `bot` works on in turn `turn`, unless a later turn has taken it over. */
	stillIn(bot: string, turn: string): DelegatedTask | undefined {
		const task = this.#ofTurn(bot, turn);
		return task?.turn === undefined || task.turn === turn ? task : undefined;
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

	/** The unfinished trees `bot` has any part in, finished or not, each by the task it starts at. */
	unfinishedWith(bot: string): DelegatedTask[] {
		const all = this.#all();
		const roots = new Set(all.filter((task) => !isFinal(task)).map(({ root }) => root));
		const its = new Set(
			all
				.filter((task) => task.bot.id === bot || task.requester.id === bot)
				.map(({ root }) => root),
		);
		return all.filter(({ id }) => roots.has(id) && its.has(id));
	}

	/** The unfinished tasks of the tree that starts at task `root`. */
	openIn(root: string): DelegatedTask[] {
		return this.#all().filter((task) => task.root === root && !isFinal(task));
	}

	/**
	 * Why `draft` can't be assigned, for the bot that ordered it, or whose it becomes, the task it
	 * goes under, and what it may act on: the owner's message itself, the one behind the task whose
	 * word woke the turn, or no more than the task above may.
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
		const unchecked = whyNotRequired(order.requires ?? {});
		if (unchecked) return { refused: unchecked };
		let parent: Kept | undefined;
		let authority: TaskAuthority;
		const source = this.#storage.kv.get<string>(`taskWoke:${turn.id}`);
		const woke = source ? this.#kept(source) : undefined;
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
			// A subtask's result can carry a steer the parent read before handing it on.
			authority = woke?.parent === parent.id ? woke.authority : parent.authority;
		} else {
			if (requester.id !== chiefOfStaff) {
				return { refused: "Only Ditto starts a task. Ask the owner to give this one to Ditto." };
			}
			if ("message" in turn) {
				authority = { bot: requester.id, turn: turn.id, message: turn.message };
			} else {
				if (!woke || woke.parent)
					return { refused: "No result woke this turn, so it starts no task." };
				if (woke.state === "cancelled") {
					return { refused: "The owner cancelled that work, so nothing follows from it." };
				}
				authority = woke.authority;
			}
			const started = this.#all().filter(
				(task) => !task.parent && task.authority.turn === authority.turn,
			);
			if (started.length >= MAX_TASKS_PER_MESSAGE) {
				return {
					refused: `The owner's message already led to ${MAX_TASKS_PER_MESSAGE} tasks, the most it may. Tell the owner what is left, and ask how to go on.`,
				};
			}
		}
		if (bot?.id === requester.id) return { refused: "You can't assign a task to yourself." };
		for (let above = parent; above; above = above.parent ? this.#kept(above.parent) : undefined) {
			if (bot && (bot.id === above.requester.id || bot.id === above.bot.id)) {
				return { refused: `${bot.name} is waiting for this work, so it can't take it on.` };
			}
		}
		if (!bot) return { refused: `There is no bot named ${order.bot} on the team.` };
		if (turn.steered?.length) {
			authority = { ...authority, message: withSteers(authority.message, turn.steered) };
		}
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
			requires: order.requires ?? {},
			files: [],
			returns: 0,
			createdAt: now,
			updatedAt: now,
			order: `${requester.id}:${order.operation}`,
			root: parent?.root ?? id,
			seq: (this.#all().at(-1)?.seq ?? 0) + 1,
			notices: [],
		};
		this.#storage.transactionSync(() => {
			this.#keep({ ...task, turn: this.#hand(id), notices: noticed(task) });
			this.#timeline.assigned(task);
		});
		return { assigned: task };
	}

	/** Makes a turn on task `id` due at its bot. Answers the turn. */
	#hand(id: string): string {
		const turn = crypto.randomUUID();
		this.#storage.kv.put(`taskTurn:${turn}`, id);
		this.#due({ id: turn, task: id, kind: "assignment" });
		return turn;
	}

	/**
	 * Gives stalled task `id`, which `requester` handed on, back to its bot in a new turn, or makes
	 * its unchecked result due at `requester` again. Only Ditto, `chiefOfStaff`, gives stalled work
	 * back. Answers why not.
	 */
	retry(
		requester: string,
		id: string,
		chiefOfStaff: string,
	): { retried: DelegatedTask } | { refused: string } {
		const task = this.#kept(id);
		if (task?.requester.id !== requester) return { refused: "You assigned no task with that ID." };
		const parent = task.parent ? this.#kept(task.parent) : undefined;
		if (isFinal(task) || (parent && isFinal(parent))) return { refused: "That task is over." };
		const unchecked = isProposed(task) && isOverdue(task);
		if (task.state !== "stalled" && !unchecked) {
			return { refused: `${task.bot.name} hasn't stopped working on that task.` };
		}
		if (!unchecked && requester !== chiefOfStaff) {
			return {
				refused:
					"Only Ditto gives a stalled task back. Do that part yourself, or go on without it and say so.",
			};
		}
		const retries = (task.retries ?? 0) + 1;
		if (retries > MAX_RETRIES) {
			return { refused: "That was tried as often as it may be. Ask the owner how to go on." };
		}
		this.#storage.transactionSync(() => {
			const { look: _, alert: __, ...rest } = task;
			if (unchecked) {
				this.#storage.kv.put<Kept>(`task:${id}`, { ...rest, retries });
				this.#sendResult(id);
				this.move(id, "waiting", { waitsFor: { kind: "check" } });
				return;
			}
			// The turn it stalled in, if that never reached its bot.
			this.#storage.kv.delete(`taskDelivery:${task.turn}`);
			this.#storage.kv.put<Kept>(`task:${id}`, { ...rest, retries, turn: this.#hand(id) });
			this.move(id, "pending");
		});
		return { retried: this.#kept(id) ?? task };
	}

	/**
	 * Moves task `id` to `state`, and has the owner's page told. The one way a task changes state:
	 * nothing leaves a final state, only a task still on its way becomes assigned, only a stalled one
	 * is on its way again, and only one whose last result was accepted is completed. Null when the
	 * move isn't one.
	 */
	move(
		id: string,
		state: TaskState,
		{ waitsFor }: Pick<DelegatedTask, "waitsFor"> = {},
	): DelegatedTask | null {
		const task = this.#kept(id);
		if (!task || isFinal(task)) return null;
		if (state === "assigned" && task.state !== "pending") return null;
		if (state === "pending" && task.state !== "stalled") return null;
		if (state === "completed" && !isAccepted(task)) return null;
		// A turn that was given up can still meet something to ask the owner, with no one to answer.
		if (
			waitsOnOwner(waitsFor) &&
			task.state === "stalled" &&
			task.turn &&
			this.#hasEnded(task.turn)
		)
			return null;
		if (state === task.state && JSON.stringify(waitsFor) === JSON.stringify(task.waitsFor)) {
			return null;
		}
		// The hand-over is one notice, which settles once the bot has the task. Ended before it got
		// there, it stays as it was: nothing shows the bot ever had it.
		const handedOver = task.state !== "pending" || !ENDS_HAND_OVER.includes(state);
		const notices = task.notices.map((each) =>
			each.state === "pending" && handedOver ? { ...each, state: "assigned" as const } : each,
		);
		const { waitsFor: _, ...rest } = task;
		const moved: Kept = {
			...rest,
			...(waitsFor ? { waitsFor } : {}),
			state,
			updatedAt: new Date().toISOString(),
			notices,
		};
		// So is a result, which settles on being checked or not, until nobody came to check it.
		if (isProposed(task) && isProposed(moved) && !isOverdue(moved)) {
			const last = notices.at(-1);
			if (last && waitsFor) moved.notices = [...notices.slice(0, -1), { ...last, waitsFor }];
		} else if (reported(moved) || state === "pending") moved.notices = noticed(moved);
		this.#storage.transactionSync(() => this.#keep(moved));
		return moved;
	}

	/**
	 * Cancels task `id` and every unfinished one under it, with word to stop each due in the same
	 * write. Answers the tasks this cancelled.
	 */
	cancel(id: string): string[] {
		const open = this.openIn(id);
		this.#storage.transactionSync(() => {
			for (const task of open) {
				this.move(task.id, "cancelled");
				this.#due({ id: `stop:${task.id}`, task: task.id, kind: "stop" });
			}
		});
		return open.map((task) => task.id);
	}

	/** Whether the owner cancelled the task `bot` works on or checks in turn `turn`. */
	isCancelled(bot: string, turn: string): boolean {
		const task = this.#ofTurn(bot, turn);
		if (task) return task.state === "cancelled";
		const id = this.#storage.kv.get<string>(`taskWoke:${turn}`);
		const woke = id && this.#kept(id);
		return !!woke && woke.requester.id === bot && woke.state === "cancelled";
	}

	/**
	 * Every turn the requester was given for root task `id`: each result it checked, a revised one
	 * included, and each alert. A subtask's result is read on the parent task, in its turns.
	 */
	#requesterTurns(task: Kept): string[] {
		if (task.parent) return [];
		return [...this.#storage.kv.list<string>({ prefix: "taskWoke:" })]
			.filter(([, of]) => of === task.id)
			.map(([key]) => key.slice("taskWoke:".length));
	}

	/** Keys under which the specialist and its requester recorded approvals and commands. */
	actionKeys(id: string): string[] {
		const task = this.#kept(id);
		return task ? [id, ...this.#requesterTurns(task)] : [id];
	}

	/** The turns given out for task `id`, by the bot that has each. */
	turnsOf(id: string): Map<string, string[]> {
		const task = this.#kept(id);
		if (!task) return new Map();
		const turns = [...this.#storage.kv.list<string>({ prefix: "taskTurn:" })]
			.filter(([, of]) => of === id)
			.map(([key]) => key.slice("taskTurn:".length));
		return new Map([
			[task.bot.id, turns],
			[task.requester.id, this.#requesterTurns(task)],
		]);
	}

	/** Keeps `file`, which its bot published for task `id`, in place of an earlier one from its path. */
	published(id: string, file: TaskFile): void {
		const task = this.#kept(id);
		if (!task) return;
		const files = [...task.files.filter(({ path }) => path !== file.path), file];
		this.#storage.transactionSync(() => this.#keep({ ...task, files }));
	}

	/**
	 * `bot` began turn `turn` on its task, or on a result it is to check. Told late, once the turn
	 * is over, it changes nothing.
	 */
	started(bot: string, turn: string): void {
		if (this.#hasEnded(turn)) return;
		const checked = this.readIn(bot, turn);
		if (checked && isProposed(checked)) {
			this.move(checked.id, "waiting", { waitsFor: { kind: "check", checking: true } });
		}
		const task = this.#ofTurn(bot, turn);
		if (!task) return;
		if (task.turn !== turn) this.#storage.kv.put<Kept>(`task:${task.id}`, { ...task, turn });
		const handedOn = task.state === "waiting" && task.waitsFor?.kind === "subtasks";
		if (["pending", "assigned"].includes(task.state) || handedOn || isReturned(task)) {
			this.move(task.id, "running");
		}
	}

	/** The task whose result `bot` reads in its turn `turn`, if that is still its last one. */
	readIn(bot: string, turn: string): DelegatedTask | undefined {
		return this.#all().find((task) => task.requester.id === bot && task.result?.delivery === turn);
	}

	/** `bot`'s turn `turn` is over: a result it read and didn't rule on waits to be checked again. */
	#checkEnded(bot: string, turn: string): void {
		const task = this.readIn(bot, turn);
		if (!task) return;
		this.#end(turn);
		if (isProposed(task)) this.move(task.id, "waiting", { waitsFor: { kind: "check" } });
	}

	/**
	 * Accepts the result of task `id` delivered as `delivery`, which completes it. For the caller
	 * that checked it: false when that result no longer waits for a ruling.
	 */
	accept(id: string, delivery: string, findings: Finding[]): boolean {
		const task = this.#kept(id);
		if (!task || !isProposed(task) || task.result?.delivery !== delivery) return false;
		const at = new Date().toISOString();
		this.#storage.transactionSync(() => {
			const verdict = { delivery, outcome: "accepted" as const, at, findings };
			this.#storage.kv.put<Kept>(`task:${id}`, { ...task, verdict });
			if (task.result) this.#timeline.ruled(task.result, verdict);
			this.move(id, "completed");
		});
		return true;
	}

	/**
	 * Returns the result of task `id` delivered as `delivery` to its bot for what is `missing`, with
	 * the new turn's delivery in the same write. One returned too often fails its task instead. Null
	 * when that result no longer waits for a ruling.
	 */
	giveBack(id: string, delivery: string, missing: string[]): CheckOutcome | null {
		const task = this.#kept(id);
		if (!task || task.result?.delivery !== delivery) return null;
		if (task.verdict?.delivery === delivery) return task.verdict.outcome;
		if (!isProposed(task)) return null;
		const outcome = task.returns < MAX_RETURNS ? "returned" : "failed";
		const verdict = { delivery, outcome, at: new Date().toISOString(), missing } as const;
		this.#storage.transactionSync(() => {
			if (task.result) this.#timeline.ruled(task.result, verdict);
			if (outcome === "failed") {
				this.#storage.kv.put<Kept>(`task:${id}`, { ...task, verdict });
				this.move(id, "failed");
				return;
			}
			const returns = task.returns + 1;
			const turn = this.#hand(id);
			this.#storage.kv.put<Kept>(`task:${id}`, { ...task, verdict, returns, turn });
			this.move(id, "waiting", { waitsFor: { kind: "return" } });
		});
		return outcome;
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
		const whole = text.trim();
		const said =
			(whole.length > RESULT_LENGTH
				? `${whole.slice(0, RESULT_LENGTH)}\n[Cut at ${RESULT_LENGTH} characters.]`
				: whole) ||
			files
				.filter((file) => file.turn === turn)
				.map(({ name }) => `Published ${name}.`)
				.join("\n");
		if (!said) return this.endedWithoutResult(bot, turn);
		this.#storage.transactionSync(() => {
			this.#storage.kv.put(seen, true);
			this.#end(turn);
			this.#checkEnded(bot, turn);
			if (isFinal(task) || isProposed(task)) return;
			if (this.#awaits(task)) {
				this.move(task.id, "waiting", { waitsFor: { kind: "subtasks" } });
				return;
			}
			const at = new Date().toISOString();
			const delivery = this.#toRequester(task);
			const result = { operation, turn, text: said, files, at, delivery };
			this.#storage.kv.put<Kept>(`task:${task.id}`, { ...task, result });
			this.#timeline.proposed(task, result);
			this.move(task.id, "waiting", { waitsFor: { kind: "check" } });
		});
	}

	/** Makes word of `task` due at its requester. Answers the delivery, the turn it is read in. */
	#toRequester(task: Kept): string {
		const delivery = crypto.randomUUID();
		// The requester reads it in a turn on its own task, when this was a part of one.
		if (task.parent) this.#storage.kv.put(`taskTurn:${delivery}`, task.parent);
		this.#storage.kv.put(`taskWoke:${delivery}`, task.id);
		this.#due({ id: delivery, task: task.id, kind: "result" });
		return delivery;
	}

	/** Makes the result of task `id` due at its requester again, to be read in a new turn. */
	#sendResult(id: string): void {
		const task = this.#kept(id);
		if (!task?.result) return;
		const result = { ...task.result, delivery: this.#toRequester(task) };
		this.#storage.kv.put<Kept>(`task:${id}`, { ...task, result });
	}

	/**
	 * `bot`'s turn `turn` ended with nothing to propose. What it published is proposed all the same;
	 * otherwise its task stalls, unless other work is out or a later turn carries it on.
	 */
	endedWithoutResult(bot: string, turn: string): void {
		if (this.#hasEnded(turn)) return;
		const task = this.#ofTurn(bot, turn);
		if (task?.files.some((file) => file.turn === turn)) {
			return this.proposeResult(bot, { operation: turn, turn, text: "" });
		}
		this.#storage.transactionSync(() => {
			this.#checkEnded(bot, turn);
			if (!task) return;
			this.#end(turn);
			if (isFinal(task) || isProposed(task)) return;
			if (this.#awaits(task)) {
				this.move(task.id, "waiting", { waitsFor: { kind: "subtasks" } });
			} else if (task.turn === undefined || task.turn === turn || this.#hasEnded(task.turn)) {
				this.#stall(task);
			}
		});
	}

	/** Nobody works on `task` any more: its requester is told, once. It fails when it may not be tried again. */
	#stall(task: Kept): void {
		if (task.state === "stalled") return;
		this.#storage.kv.put<Kept>(`task:${task.id}`, { ...task, alert: this.#toRequester(task) });
		this.move(task.id, (task.retries ?? 0) < MAX_RETRIES ? "stalled" : "failed");
	}

	/** What has to get further for the tasks to, each with when it last did. The owner's answers aren't. */
	watched(): Watched[] {
		return this.#all().flatMap((task) => {
			const parent = task.parent ? this.#kept(task.parent) : undefined;
			if (parent && isFinal(parent)) return [];
			const works = isWorkedOn(task);
			const { result } = task;
			// A subtask's result was taken in once the turn that read it ended.
			const checks =
				isProposed(task) &&
				!isOverdue(task) &&
				!(task.parent && result && this.#hasEnded(result.delivery));
			if (!works && !(checks && result)) return [];
			const { bot, turn, of } =
				checks && result
					? { bot: task.requester.id, turn: result.delivery, of: result.operation }
					: { bot: task.bot.id, turn: task.turn, of: task.turn ?? task.id };
			const look = task.look?.of === of ? task.look : undefined;
			const since = Math.max(Date.parse(task.updatedAt), look?.at ?? 0);
			return [{ task: task.id, bot, turn, of, checks, since, nudges: look?.nudges ?? 0 }];
		});
	}

	/** Notes a look at `watched`, whose work last got further at `at`, or was `nudged` then. */
	looked({ task: id, of, nudges }: Watched, at: number, nudged: boolean): void {
		const task = this.#kept(id);
		if (!task) return;
		const look = { of, at, nudges: nudges + (nudged ? 1 : 0) };
		this.#storage.kv.put<Kept>(`task:${id}`, { ...task, look });
	}

	/** The turn that read the result of `watched` ended with no ruling on it: it is read once more. */
	checkAgain({ task: id, turn }: Watched): void {
		const task = this.#kept(id);
		// A subtask's was taken in by that turn, whatever it said.
		if (!task || task.parent || !isProposed(task) || task.result?.delivery !== turn) return;
		this.#storage.transactionSync(() => this.#sendResult(id));
	}

	/**
	 * Gives up on the turn of `watched`: its task stalls, or, when that turn was to check a result
	 * of Ditto's, the result stays and is overdue.
	 */
	giveUp({ task: id, bot, turn, checks }: Watched): void {
		if (turn) this.endedWithoutResult(bot, turn);
		const task = this.#kept(id);
		if (!task) return;
		this.#storage.transactionSync(() => {
			if (!checks) {
				if (isWorkedOn(task) && task.turn === turn) this.#stall(task);
			} else if (!task.parent && isProposed(task) && task.result?.delivery === turn) {
				this.move(id, "waiting", { waitsFor: { kind: "check", overdue: true } });
			}
		});
	}

	#end(turn: string): void {
		this.#storage.kv.put(`taskTurnEnded:${turn}`, true);
	}

	#hasEnded(turn: string): boolean {
		return this.#storage.kv.get(`taskTurnEnded:${turn}`) === true;
	}

	/** Whether work `task`'s bot handed on is still out: its end, or a result of it, wasn't read yet. */
	#awaits(task: Kept): boolean {
		return this.#all().some((each) => {
			if (each.parent !== task.id) return false;
			const told = isProposed(each) ? each.result?.delivery : stopped(each) && each.alert;
			return told ? !this.#hasEnded(told) : !isFinal(each);
		});
	}

	/** An undelivered assignment stops being due when its attempt stalls or is replaced. */
	assignment(id: string, task: string): Assignment | undefined {
		const kept = this.#kept(task);
		if (!kept || kept.turn !== id || !isWorkedOn(kept)) return undefined;
		return assignmentOf(id, kept);
	}

	/** Result delivery `id` of task `task` as its requester receives it, while it still matters. */
	returned(id: string, task: string): ReturnedResult | undefined {
		const kept = this.#kept(task);
		const parent = kept?.parent ? this.#kept(kept.parent) : undefined;
		if (!kept || (parent && isFinal(parent))) return undefined;
		const stalled = stopped(kept) && kept.alert === id;
		const result = kept.result?.delivery === id ? kept.result : undefined;
		const failed = result !== undefined && kept.state === "failed" && kept.verdict?.delivery === id;
		if (!stalled && !failed && !(result && isProposed(kept))) return undefined;
		const { title, bot, authority, requires } = kept;
		const within = parent && assignmentOf(id, parent);
		return {
			id,
			task,
			title,
			from: bot,
			text: result?.text ?? `${bot.name} stopped without sending a result.`,
			files: (result ?? kept).files.map(fileShown),
			authority,
			...(stalled ? { stalled: kept.state === "failed" ? "over" : "open" } : {}),
			brief: briefOf(kept),
			requires,
			...(failed ? { failed: missingFrom(kept) ?? [] } : {}),
			...(within
				? {
						within: {
							task: within.task,
							title: within.title,
							from: within.from,
							depth: within.depth,
							authority: within.authority,
							...(within.requires ? { requires: within.requires } : {}),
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
					// Cancelled, the parts are never put together, so each one's files are what is left.
					files: (root.state === "cancelled" ? tree : [root]).flatMap(({ files }) =>
						files.map(fileShown),
					),
					...(missingFrom(root) ? { missing: missingFrom(root) } : {}),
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
	const returned = isReturned(task) ? { waitsFor } : {};
	const missing = missingFrom(task);
	const lacking =
		missing && (state === "failed" || isReturned(task))
			? { missing, files: files.map(fileShown) }
			: {};
	const accepted = state === "completed" ? { files: files.map(fileShown) } : {};
	return [...notices, { ...notice, ...proposed, ...returned, ...lacking, ...accepted }];
};

const fileShown = ({ name, bytes, link }: TaskFile): TurnPublication => ({ name, bytes, link });

const shown = ({ id, title, bot, requester, state, waitsFor }: DelegatedTask) => ({
	id,
	title,
	bot,
	requester,
	state,
	...(waitsFor ? { waitsFor } : {}),
});

const isAccepted = ({ result, verdict }: DelegatedTask) =>
	verdict?.outcome === "accepted" && verdict.delivery === result?.delivery;

/** What `task` asks for, with what its last result lacked. */
const briefOf = (task: DelegatedTask): string => {
	const missing = missingFrom(task);
	if (!missing) return task.brief;
	return `${task.brief}\n\nMissing from the last result:\n${missing.map((each) => `- ${each}`).join("\n")}`;
};

/** Task `task` as its bot receives it, under delivery `id`. */
const assignmentOf = (id: string, task: DelegatedTask & Pick<Kept, "retries">): Assignment => ({
	id,
	task: task.id,
	title: task.title,
	brief: briefOf(task),
	from: task.requester,
	depth: task.depth,
	authority: task.authority,
	...(task.state === "pending" && task.retries ? { again: true as const } : {}),
	requires: task.requires,
	...(missingFrom(task) ? { returned: true as const } : {}),
});
