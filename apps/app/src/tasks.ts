import type { TurnPublication, TurnSteer } from "./bot-rpc.ts";
import { jointAuthority, withSteers } from "./lib/action-review.ts";
import type { ShownApp } from "./lib/apps.ts";
import type { OpenedPullRequest } from "./lib/pushes.ts";
import { whyNotRequired } from "./task-check.ts";
import type { Timeline, TransactionalKv } from "./timeline.ts";
import {
	type ActionApproval,
	type AppsRead,
	appsReadIn,
	type Assignment,
	type AssignOrder,
	type CheckOutcome,
	type DelegatedTask,
	type EndedTurn,
	type Finding,
	type HandedOn,
	type InstructionDelivery,
	type InstructionOrder,
	MAX_INSTRUCTIONS,
	MAX_RETRIES,
	MAX_RETURNS,
	MAX_TASK_DEPTH,
	MAX_TASKS_PER_MESSAGE,
	MAX_WORK_THREADS,
	MAX_WORK_THREADS_ON_COMPUTER,
	type Member,
	type OrderingTurn,
	type OwnerWait,
	type ProposedResult,
	RESULT_LENGTH,
	type ReturnedResult,
	TASK_BRIEF_LENGTH,
	TASK_TITLE_LENGTH,
	STOPPED_THREADS_LISTED,
	type StoppedThread,
	type TaskAction,
	type TaskAuthority,
	type TaskFile,
	type TaskState,
	type TaskUpdate,
	type TaskView,
	waitsOnOwner,
	type WorkThreadStanding,
	type WorkThreadView,
} from "./workspace-rpc.ts";

const FINAL: readonly TaskState[] = ["completed", "failed", "cancelled"];

const ENDS_HAND_OVER: readonly TaskState[] = ["cancelled", "stalled", "failed"];

export const isFinal = ({ state }: Pick<DelegatedTask, "state">) => FINAL.includes(state);

const reported = (task: DelegatedTask) =>
	isFinal(task) || task.state === "stalled" || isProposed(task) || isReturned(task);

const isProposed = ({ state, waitsFor }: DelegatedTask) =>
	state === "waiting" && waitsFor?.kind === "check";

const isOverdue = ({ waitsFor }: DelegatedTask) =>
	waitsFor?.kind === "check" && waitsFor.overdue === true;

export const STOPPED_BY_OWNER = "owner";

const hasStopped = ({ state, stoppedIn }: Kept) =>
	state === "stalled" || state === "failed" || stoppedIn !== undefined;

const isReturned = ({ state, waitsFor }: DelegatedTask) =>
	state === "waiting" && waitsFor?.kind === "return";

const isWorkedOn = (task: DelegatedTask) =>
	["pending", "assigned", "running"].includes(task.state) || isReturned(task);

const isInLine = ({ waitsFor }: DelegatedTask) => waitsFor?.kind === "place";

const waitsForComputer = ({ waitsFor }: DelegatedTask) => waitsFor?.kind === "computer";

const holdsPlace = (task: DelegatedTask) =>
	task.workThread === true && (isWorkedOn(task) || waitsForComputer(task));

const TURN_JOINED = "taskTurnJoined:";

const ON_COMPUTER = "threadsOnComputer";

interface OnComputer {
	task: string;
	bot: string;
}

const goingOn = (task: Kept): Kept =>
	task.computerLine
		? { ...task, state: "waiting", waitsFor: { kind: "computer" } }
		: { ...task, state: "running" };

const mayGoOn = (task: Kept) =>
	isWorkedOn(task) ||
	waitsForComputer(task) ||
	waitsOnOwner(task.waitsFor) ||
	task.line?.next === "running";

const takesInstructions = (task: Kept) => isInLine(task) || mayGoOn(task);

const missingFrom = ({ verdict }: DelegatedTask) =>
	verdict && verdict.outcome !== "accepted" ? verdict.missing : undefined;

export interface Delivery {
	id: string;
	task: string;
	kind:
		| "assignment"
		| "result"
		| "stop"
		| "news"
		| "instruction"
		| "place"
		| "computer"
		| "give-back";
	turn?: string;
	token: string;
}

export interface Draft {
	order: AssignOrder;
	requester: Member;
	bot: Member | undefined;
	workThread?: true;
	chiefOfStaff: string;
	turn: OrderingTurn;
}

interface Kept extends DelegatedTask {
	order: string;
	root: string;
	seq: number;
	notices: TaskUpdate[];
	turn?: string;
	begun?: string[];
	alert?: string;
	steered?: TurnSteer[];
	retries?: number;
	look?: { of: string; at: number; nudges: number };
	line?: { at: number; next: "pending" | "running" | "return" };
	computerLine?: { at: number; wait: string; turn: string };
	stoppedIn?: string;
	startedIn?: string;
	appsOpened?: ShownApp[];
	pullRequests?: OpenedPullRequest[];
	staleAlerts?: string[];
}

export interface Watched {
	task: string;
	bot: string;
	turn: string | undefined;
	of: string;
	checks: boolean;
	since: number;
	nudges: number;
}

const whole = (task: Kept): Kept => ({
	...task,
	files: task.files ?? [],
	requires: task.requires ?? {},
	returns: task.returns ?? 0,
});

export class Tasks {
	readonly #storage: TransactionalKv;

	readonly #timeline: Timeline;

	constructor(storage: TransactionalKv, timeline: Timeline) {
		this.#storage = storage;
		this.#timeline = timeline;
	}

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

	lineOf(id: string, scopeOf: (bot: string, turn: string) => string): string[] {
		const line: string[] = [];
		let task = this.#kept(id);
		for (; task; task = task.parent ? this.#kept(task.parent) : undefined) {
			line.push(task.id);
			if (!task.parent) line.push(scopeOf(task.authority.bot, task.authority.turn));
		}
		return line;
	}

	ofTurn(bot: string, turn: string): DelegatedTask | undefined {
		return this.#ofTurn(bot, turn);
	}

	stillIn(bot: string, turn: string): DelegatedTask | undefined {
		const task = this.#ofTurn(bot, turn);
		if (!task || task.turn === undefined || task.turn === turn) return task;
		return this.#openTurns(task).includes(turn) ? task : undefined;
	}

	waitsToGoOn(bot: string, turn: string): boolean {
		return this.#ofTurn(bot, turn)?.line?.next === "running";
	}

	#ofTurn(bot: string, turn: string): Kept | undefined {
		const id = this.#storage.kv.get<string>(`taskTurn:${turn}`);
		const task = id ? this.#kept(id) : undefined;
		return task?.bot.id === bot ? task : undefined;
	}

	ordered(requester: string, operation: string): DelegatedTask | undefined {
		return this.#all().find((task) => task.order === `${requester}:${operation}`);
	}

	openFrom(bot: string): DelegatedTask[] {
		return this.#all().filter((task) => task.requester.id === bot && !isFinal(task));
	}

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

	handedOnIn(bot: string, turn: string): HandedOn {
		const its = this.#all().filter(
			({ authority }) => authority.bot === bot && authority.turn === turn,
		);
		const ids = new Set(its.map(({ id }) => id));
		const isLeft = (task: Kept) => task.state === "stalled" || isOverdue(task);
		const own = its.filter(({ parent }) => !parent);
		const isReportDue = this.deliveries().some(
			({ kind, task }) => kind === "result" && ids.has(task),
		);
		const isGoing = isReportDue || own.some((task) => !isFinal(task) && !isLeft(task));
		const waits = its.some((task) => !isFinal(task) && waitsOnOwner(task.waitsFor));
		const going = isGoing ? (waits ? "owner" : "handed-on") : undefined;
		const failed = own.some(({ state }) => state === "completed")
			? undefined
			: own.find((task) => task.state === "failed" || isLeft(task));
		return {
			...(going && { going }),
			...(failed && { failed: failed.title }),
			reports: [...this.#storage.kv.list<string>({ prefix: "taskWoke:" })].flatMap(([key, task]) =>
				ids.has(task) ? [key.slice("taskWoke:".length)] : [],
			),
		};
	}

	stopHandedOn(bot: string, turn: string): { cancelled: string[]; reports: string[] } {
		return this.#storage.transactionSync(() => {
			const own = this.#all().filter(
				({ authority, parent }) => !parent && authority.bot === bot && authority.turn === turn,
			);
			const cancelled = own.flatMap(({ id }) => this.cancel(id));
			const { reports } = this.handedOnIn(bot, turn);
			for (const report of reports) {
				this.#end(report);
				this.#storage.kv.delete(`taskDelivery:${report}`);
			}
			return { cancelled, reports };
		});
	}

	openIn(root: string): DelegatedTask[] {
		return this.#all().filter((task) => task.root === root && !isFinal(task));
	}

	#check({
		order,
		requester,
		bot,
		workThread,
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
		const reported = this.#reportedIn(turn);
		const woke = reported.find((task) => !isOverruled(task, turn.id)) ?? reported[0];
		if ("task" in turn) {
			parent = this.#ofTurn(requester.id, turn.id);
			if (!parent || parent.id !== turn.task) {
				return { refused: "That task isn't yours, so you can't hand any of it on." };
			}
			if (isFinal(parent)) return { refused: "That task is over, so nothing more is handed on." };
			if (parent.workThread) {
				return { refused: "A work thread does its work itself, and hands none of it on." };
			}
			if (parent.depth >= MAX_TASK_DEPTH && !workThread) {
				return {
					refused:
						"This work was already handed on as far as it may go. Do it yourself, or say what you need.",
				};
			}
			const parts = reported.filter((task) => task.parent === parent?.id);
			authority = woke?.parent === parent.id ? jointAuthority(woke, parts) : parent.authority;
		} else {
			if (requester.id !== chiefOfStaff && !workThread) {
				return { refused: "Only Ditto starts a task. Ask the owner to give this one to Ditto." };
			}
			if ("message" in turn) {
				authority = { bot: requester.id, turn: turn.id, message: turn.message };
			} else {
				if (!woke || woke.parent)
					return { refused: "No result woke this turn, so it starts no task." };
				if (isOverruled(woke, turn.id)) {
					return { refused: "The owner cancelled that work, so nothing follows from it." };
				}
				const standing = reported.filter((task) => !isOverruled(task, turn.id));
				authority = jointAuthority(woke, standing);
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

	#reportedIn(turn: OrderingTurn): Kept[] {
		const joined = "result" in turn ? (turn.joined ?? []) : [];
		return [turn.id, ...joined].flatMap((delivery) => {
			const id = this.#storage.kv.get<string>(`taskWoke:${delivery}`);
			return (id && this.#kept(id)) || [];
		});
	}

	whyNot(draft: Draft): string | undefined {
		const checked = this.#check(draft);
		return "refused" in checked ? checked.refused : undefined;
	}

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
			...appsReadIn(draft.turn),
			state: "pending",
			requester,
			bot,
			...(draft.workThread ? { workThread: true, startedIn: draft.turn.id } : {}),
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
			if (task.workThread) return this.#standInLine(task, "pending");
			this.#keep({ ...task, turn: this.#hand(id), notices: noticed(task) });
			this.#timeline.assigned(task);
		});
		return { assigned: this.#kept(id) ?? task };
	}

	#standInLine(from: Kept, next: NonNullable<Kept["line"]>["next"]): void {
		const { waitsFor: _, computerLine, ...task } = from;
		const last = Math.max(0, ...this.#all().map(({ line }) => line?.at ?? 0));
		this.#keep({
			...task,
			state: "waiting",
			waitsFor: { kind: "place" },
			line: { at: last + 1, next },
			...(computerLine && next === "running" ? { computerLine } : {}),
			updatedAt: new Date().toISOString(),
		});
		this.#giveTurns();
	}

	#giveTurns(): void {
		this.#givePlaces();
		this.#giveComputer();
	}

	#onComputer(): OnComputer[] {
		return this.#storage.kv.get<OnComputer[]>(ON_COMPUTER) ?? [];
	}

	onComputer(): string[] {
		return this.#onComputer().map(({ task }) => task);
	}

	idleOnComputer(): (OnComputer & { isOver: boolean })[] {
		return this.#onComputer().flatMap((each) => {
			const task = this.#kept(each.task);
			return task && holdsPlace(task) ? [] : [{ ...each, isOver: !task || !mayGoOn(task) }];
		});
	}

	takeComputer(bot: string, turn: string): "taken" | "over" | { wait: string } {
		const task = this.#ofTurn(bot, turn);
		if (!task || !mayGoOn(task) || this.#hasEnded(turn)) return "over";
		const onIt = this.#onComputer();
		if (isWorkedOn(task)) {
			if (onIt.some((each) => each.task === task.id)) return "taken";
			if (onIt.length < MAX_WORK_THREADS_ON_COMPUTER) {
				this.#storage.kv.put<OnComputer[]>(ON_COMPUTER, [...onIt, { task: task.id, bot }]);
				return "taken";
			}
		}
		if (task.computerLine?.turn === turn) return { wait: task.computerLine.wait };
		const last = Math.max(0, ...this.#all().map(({ computerLine }) => computerLine?.at ?? 0));
		const wait = `computer-${crypto.randomUUID()}`;
		const begun = [...new Set([...this.#openTurns(task), turn])];
		this.#storage.transactionSync(() => {
			const inLine: Kept = { ...task, begun, computerLine: { at: last + 1, wait, turn } };
			this.#storage.kv.put<Kept>(`task:${task.id}`, inLine);
			if (isWorkedOn(task)) this.move(task.id, "waiting", { waitsFor: { kind: "computer" } });
		});
		return { wait };
	}

	giveBackComputer(bot: string): void {
		const isLeft = this.idleOnComputer().some((each) => each.bot === bot);
		if (!isLeft) return;
		this.#storage.transactionSync(() => {
			const others = this.#onComputer().filter((each) => each.bot !== bot);
			this.#storage.kv.put<OnComputer[]>(ON_COMPUTER, others);
			this.#giveComputer();
		});
	}

	#giveComputer(): void {
		for (;;) {
			const onIt = this.#onComputer();
			const isOnIt = ({ id }: Kept) => onIt.some(({ task }) => task === id);
			const isFree = onIt.length < MAX_WORK_THREADS_ON_COMPUTER;
			const [next] = this.#all()
				.filter((task) => waitsForComputer(task) && (isFree || isOnIt(task)))
				.sort((a, b) => (a.computerLine?.at ?? 0) - (b.computerLine?.at ?? 0));
			if (!next?.computerLine) return;
			const { computerLine, waitsFor: _, ...rest } = next;
			const { id, bot } = next;
			if (!isOnIt(next)) {
				this.#storage.kv.put<OnComputer[]>(ON_COMPUTER, [...onIt, { task: id, bot: bot.id }]);
			}
			this.#keep({ ...rest, state: "running", updatedAt: new Date().toISOString() });
			const { wait, turn } = computerLine;
			this.#due({ id: wait, task: id, kind: "computer", turn });
		}
	}

	#givePlaces(): void {
		for (;;) {
			const [first] = this.#inLine();
			if (!first?.line || this.#all().filter(holdsPlace).length >= MAX_WORK_THREADS) return;
			const { line, waitsFor: _, ...rest } = first;
			const updatedAt = new Date().toISOString();
			if (line.next === "running") {
				this.#keep(goingOn({ ...rest, updatedAt }));
				this.#due({ id: `place:${first.id}`, task: first.id, kind: "place" });
				continue;
			}
			const begins: Kept = {
				...rest,
				...(line.next === "pending"
					? { state: "pending" }
					: { state: "waiting", waitsFor: { kind: "return" } }),
				turn: this.#hand(first.id),
				updatedAt,
			};
			this.#keep({ ...begins, notices: noticed(begins) });
		}
	}

	instruct(
		requester: string,
		{ operation, task: id, text, appsRead }: InstructionOrder,
	): { instructed: DelegatedTask } | { refused: string } {
		const task = this.#startedBy(requester, id);
		if (!task) return { refused: this.#notStarted(requester) };
		const said = text.trim();
		if (!said || said.length > TASK_BRIEF_LENGTH) {
			return { refused: `Write a message of up to ${TASK_BRIEF_LENGTH} characters.` };
		}
		const { instructions = [] } = task;
		const instruction = `${requester}:${operation}`;
		if (instructions.some((each) => each.id === instruction)) return { instructed: task };
		if (isFinal(task))
			return { refused: "That work thread is over. Start another if you need one." };
		if (task.state === "stalled") {
			return {
				refused: "That work thread stopped. Give it its task again first, then write to it.",
			};
		}
		if (!takesInstructions(task)) {
			return {
				refused:
					"That work thread already sent its result. When you check it, return it with what is missing.",
			};
		}
		if (instructions.length >= MAX_INSTRUCTIONS) {
			return {
				refused: `You wrote to that work thread ${MAX_INSTRUCTIONS} times, the most you may. Stop it, or wait for its result.`,
			};
		}
		const added = {
			id: instruction,
			text: said,
			at: new Date().toISOString(),
			...appsReadIn({ appsRead }),
		};
		const instructed: Kept = { ...task, instructions: [...instructions, added] };
		this.#storage.transactionSync(() => {
			this.#keep(instructed);
			const comesWithItsBrief = task.line !== undefined && task.line.next !== "running";
			if (!comesWithItsBrief) this.#due({ id: instruction, task: id, kind: "instruction" });
		});
		return { instructed };
	}

	instruction(id: string, taskId: string): InstructionDelivery | undefined {
		const task = this.#kept(taskId);
		const instruction = task?.instructions?.find((each) => each.id === id);
		if (!task?.turn || !instruction || !takesInstructions(task)) return undefined;
		return { ...instruction, turn: task.turn };
	}

	stopWorkThread(requester: string, id: string, turn: string): { refused: string } | string[] {
		const task = this.#startedBy(requester, id);
		if (!task) return { refused: this.#notStarted(requester) };
		if (task.state === "cancelled") return [];
		if (isFinal(task)) return { refused: "That work thread is already over." };
		this.#storage.transactionSync(() => {
			const { alert: _, ...rest } = task;
			this.#storage.kv.put<Kept>(`task:${id}`, { ...rest, stoppedIn: turn });
			this.#cancelOne(id);
			const parent = task.parent ? this.#kept(task.parent) : undefined;
			if (parent?.waitsFor?.kind !== "subtasks" || this.#awaits(parent)) return;
			const stopped = this.#kept(id);
			if (!stopped) return;
			this.#storage.kv.put<Kept>(`task:${id}`, { ...stopped, alert: this.#toRequester(stopped) });
		});
		return [id];
	}

	threadsStoppedUnheard(requester: string): StoppedThread[] {
		return this.#all()
			.filter(({ workThread, requester: its, state, stoppedIn, parent, alert }) => {
				const stoppedItself = stoppedIn !== undefined && stoppedIn !== STOPPED_BY_OWNER;
				const isTold = parent !== undefined && alert !== undefined;
				return (
					workThread && its.id === requester && state === "cancelled" && !stoppedItself && !isTold
				);
			})
			.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt))
			.slice(-STOPPED_THREADS_LISTED)
			.map(({ id, authority }) => ({ id, ownerWrote: authority.message }));
	}

	forgetWorkThreadsOf(requester: string): void {
		const { kv } = this.#storage;
		const ids = this.#all()
			.filter((task) => task.workThread && !task.parent && task.requester.id === requester)
			.map(({ id }) => id);
		for (const id of ids) kv.delete(`task:${id}`);
		for (const due of this.deliveries()) {
			if (ids.includes(due.task)) kv.delete(`taskDelivery:${due.id}`);
		}
	}

	#startedBy(requester: string, id: string): Kept | undefined {
		const task = this.#kept(id);
		return task?.workThread && task.requester.id === requester ? task : undefined;
	}

	#notStarted(requester: string): string {
		const open = this.openFrom(requester).filter(({ workThread }) => workThread);
		if (open.length === 0) return "You have no open work thread.";
		const named = open.map(({ id, title }) => `${id} ("${title}")`).join(", ");
		return `You started no work thread with that ID. Your open ones: ${named}.`;
	}

	#hand(id: string): string {
		const turn = crypto.randomUUID();
		this.#storage.kv.put(`taskTurn:${turn}`, id);
		this.#due({ id: turn, task: id, kind: "assignment" });
		return turn;
	}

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
		if (!unchecked && requester !== chiefOfStaff && !task.workThread) {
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
			const { look: _, alert, ...kept } = task;
			const isHandedOver = alert && !this.#storage.kv.get(`taskDelivery:${alert}`);
			const staleAlerts = [...(kept.staleAlerts ?? []), ...(isHandedOver ? [alert] : [])];
			const rest: Kept = staleAlerts.length ? { ...kept, staleAlerts } : kept;
			if (unchecked) {
				this.#storage.kv.put<Kept>(`task:${id}`, { ...rest, retries });
				this.#sendResult(id);
				this.move(id, "waiting", { waitsFor: { kind: "check" } });
				return;
			}
			this.#storage.kv.delete(`taskDelivery:${task.turn}`);
			if (task.workThread) return this.#standInLine({ ...rest, retries }, "pending");
			this.#storage.kv.put<Kept>(`task:${id}`, { ...rest, retries, turn: this.#hand(id) });
			this.move(id, "pending");
		});
		return { retried: this.#kept(id) ?? task };
	}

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
		if (state === "running" && waitsForComputer(task)) return null;
		if (task.workThread && !holdsPlace(task)) {
			const leavesLine =
				isFinal({ state }) || waitsFor?.kind === "check" || task.line?.next === "running";
			if (isInLine(task) && !leavesLine) return null;
			if (state === "running") {
				if (isInLine(task)) return null;
				this.#storage.transactionSync(() => this.#standInLine(task, "running"));
				return this.#kept(id) ?? null;
			}
		}
		const handedOver = task.state !== "pending" || !ENDS_HAND_OVER.includes(state);
		const notices = task.notices.map((each) =>
			each.state === "pending" && handedOver ? { ...each, state: "assigned" as const } : each,
		);
		const { waitsFor: _, line: __, computerLine, ...rest } = task;
		const staysInLine = waitsOnOwner(waitsFor) || waitsFor?.kind === "computer";
		const moved: Kept = {
			...rest,
			...(waitsFor ? { waitsFor } : {}),
			...(computerLine && staysInLine ? { computerLine } : {}),
			state,
			updatedAt: new Date().toISOString(),
			notices,
		};
		if (isProposed(task) && isProposed(moved) && !isOverdue(moved)) {
			const last = notices.at(-1);
			if (last && waitsFor) moved.notices = [...notices.slice(0, -1), { ...last, waitsFor }];
		} else if (reported(moved) || state === "pending") moved.notices = noticed(moved);
		this.#storage.transactionSync(() => {
			this.#keep(moved);
			if (isFinal(moved)) this.#endWorkThreadsOf(id);
			if (moved.workThread) this.#giveTurns();
		});
		return moved;
	}

	#endWorkThreadsOf(parent: string): void {
		for (const task of this.#all()) {
			if (task.parent === parent && task.workThread && !isFinal(task)) this.#cancelOne(task.id);
		}
	}

	#cancelOne(id: string): void {
		this.move(id, "cancelled");
		this.#due({ id: `stop:${id}`, task: id, kind: "stop" });
	}

	cancel(id: string): string[] {
		const open = this.openIn(id);
		this.#storage.transactionSync(() => {
			for (const task of open) this.#cancelOne(task.id);
		});
		return open.map((task) => task.id);
	}

	isCancelled(bot: string, turn: string): boolean {
		const task = this.#ofTurn(bot, turn);
		if (task) return task.state === "cancelled";
		return [turn, ...this.#joinedIn(turn)].some((delivery) => {
			const id = this.#storage.kv.get<string>(`taskWoke:${delivery}`);
			const woke = id && this.#kept(id);
			return !!woke && woke.requester.id === bot && isOverruled(woke, turn);
		});
	}

	readsTogether(turn: string, joined: string[]): void {
		if (joined.length) this.#storage.kv.put(TURN_JOINED + turn, joined);
		else this.#storage.kv.delete(TURN_JOINED + turn);
	}

	#joinedIn(turn: string): string[] {
		return this.#storage.kv.get<string[]>(TURN_JOINED + turn) ?? [];
	}

	#turnsReading(delivery: string): string[] {
		const joinedBy = [...this.#storage.kv.list<string[]>({ prefix: TURN_JOINED })]
			.filter(([, joined]) => joined.includes(delivery))
			.map(([key]) => key.slice(TURN_JOINED.length));
		return [delivery, ...joinedBy];
	}

	#deliveriesToRequester(task: Kept): string[] {
		if (task.parent) return [];
		return [...this.#storage.kv.list<string>({ prefix: "taskWoke:" })]
			.filter(([, of]) => of === task.id)
			.map(([key]) => key.slice("taskWoke:".length))
			.filter((delivery) => !this.#turnsReading(delivery).some((turn) => turn === task.stoppedIn));
	}

	actionKeys(id: string): string[] {
		const task = this.#kept(id);
		if (!task) return [id];
		const turns = this.#deliveriesToRequester(task).flatMap((each) => this.#turnsReading(each));
		return [id, ...new Set(turns)];
	}

	turnsOf(id: string): Map<string, string[]> {
		const task = this.#kept(id);
		if (!task) return new Map();
		const turns = [...this.#storage.kv.list<string>({ prefix: "taskTurn:" })]
			.filter(([, of]) => of === id)
			.map(([key]) => key.slice("taskTurn:".length));
		return new Map([
			[task.bot.id, turns],
			[task.requester.id, this.#deliveriesToRequester(task)],
		]);
	}

	published(id: string, file: TaskFile): void {
		const task = this.#kept(id);
		if (!task) return;
		const files = [...task.files.filter(({ path }) => path !== file.path), file];
		this.#storage.transactionSync(() => this.#keep({ ...task, files }));
	}

	pullRequestOpened(id: string, pull: OpenedPullRequest): void {
		const task = this.#kept(id);
		if (!task) return;
		const others = (task.pullRequests ?? []).filter(({ url }) => url !== pull.url);
		this.#storage.transactionSync(() => this.#keep({ ...task, pullRequests: [...others, pull] }));
	}

	started(bot: string, turn: string): void {
		if (this.#hasEnded(turn)) return;
		const checked = this.readIn(bot, turn);
		if (checked && isProposed(checked)) {
			this.move(checked.id, "waiting", { waitsFor: { kind: "check", checking: true } });
		}
		const task = this.#ofTurn(bot, turn);
		if (!task) return;
		const begun = [...new Set([...this.#openTurns(task), turn])];
		this.#storage.kv.put<Kept>(`task:${task.id}`, { ...task, turn, begun });
		const handedOn = task.state === "waiting" && task.waitsFor?.kind === "subtasks";
		if (["pending", "assigned"].includes(task.state) || handedOn || isReturned(task)) {
			this.move(task.id, "running");
		}
	}

	waitOnOwner(id: string, turn: string, waitsFor: OwnerWait): DelegatedTask | null {
		const task = this.#kept(id);
		if (!task || isFinal(task)) return null;
		const begun = [...new Set([...this.#openTurns(task), turn])];
		return this.#storage.transactionSync(() => {
			this.#storage.kv.put<Kept>(`task:${id}`, { ...task, begun });
			return this.move(id, "waiting", { waitsFor });
		});
	}

	readIn(bot: string, turn: string): DelegatedTask | undefined {
		return this.#all().find((task) => task.requester.id === bot && task.result?.delivery === turn);
	}

	#checkEnded(bot: string, turn: string): void {
		const task = this.readIn(bot, turn);
		if (!task) return;
		this.#end(turn);
		if (isProposed(task)) this.move(task.id, "waiting", { waitsFor: { kind: "check" } });
	}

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

	giveBack(id: string, delivery: string, missing: string[], read?: AppsRead): CheckOutcome | null {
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
			const given: Kept = { ...task, ...appsReadIn(task, read), verdict, returns };
			if (task.workThread) return this.#standInLine(given, "return");
			const turn = this.#hand(id);
			this.#storage.kv.put<Kept>(`task:${id}`, { ...given, turn });
			this.move(id, "waiting", { waitsFor: { kind: "return" } });
		});
		return outcome;
	}

	#noteAppsRead(bot: string, turn: string, read: AppsRead): void {
		const task = this.#ofTurn(bot, turn);
		if (!task || !read.appsRead) return;
		this.#storage.kv.put<Kept>(`task:${task.id}`, { ...task, ...appsReadIn(task, read) });
	}

	readApp(bot: string, turn: string, app: ShownApp): void {
		const task = this.#ofTurn(bot, turn);
		if (!task?.workThread || task.appsOpened?.some(({ id }) => id === app.id)) return;
		const appsOpened = [...(task.appsOpened ?? []), app];
		this.#storage.kv.put<Kept>(`task:${task.id}`, { ...task, appsOpened });
	}

	proposeResult(bot: string, { operation, turn, text, appsRead, steered }: ProposedResult): void {
		const seen = `taskResult:${operation}`;
		if (this.#storage.kv.get(seen)) return;
		this.#noteAppsRead(bot, turn, { appsRead });
		const task = this.#ofTurn(bot, turn);
		if (!task) return;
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
			if (isFinal(task) || isProposed(task) || this.#returnToOpenTurn(task)) return;
			if (this.#awaits(task)) {
				this.move(task.id, "waiting", { waitsFor: { kind: "subtasks" } });
				return;
			}
			const at = new Date().toISOString();
			const delivery = this.#toRequester(task);
			const heard = steered?.length ? { steered } : {};
			const result = { operation, turn, text: said, files, at, delivery, ...heard };
			this.#storage.kv.put<Kept>(`task:${task.id}`, { ...task, ...heard, result });
			if (!task.workThread) this.#timeline.proposed(task, result);
			this.move(task.id, "waiting", { waitsFor: { kind: "check" } });
		});
	}

	#toRequester(task: Kept): string {
		const delivery = crypto.randomUUID();
		if (task.parent) this.#storage.kv.put(`taskTurn:${delivery}`, task.parent);
		this.#storage.kv.put(`taskWoke:${delivery}`, task.id);
		this.#due({ id: delivery, task: task.id, kind: "result" });
		return delivery;
	}

	#sendResult(id: string): void {
		const task = this.#kept(id);
		if (!task?.result) return;
		const result = { ...task.result, delivery: this.#toRequester(task) };
		this.#storage.kv.put<Kept>(`task:${id}`, { ...task, result });
	}

	endedWithoutResult(bot: string, turn: string, { steered, ...read }: EndedTurn = {}): void {
		if (this.#hasEnded(turn)) return;
		this.#noteAppsRead(bot, turn, read);
		const task = this.#ofTurn(bot, turn);
		if (task?.files.some((file) => file.turn === turn)) {
			return this.proposeResult(bot, { operation: turn, turn, text: "", steered });
		}
		this.#storage.transactionSync(() => {
			this.#checkEnded(bot, turn);
			if (!task) return;
			this.#end(turn);
			if (isFinal(task) || isProposed(task) || this.#returnToOpenTurn(task)) return;
			if (this.#awaits(task)) {
				this.move(task.id, "waiting", { waitsFor: { kind: "subtasks" } });
			} else if (task.turn === undefined || task.turn === turn || this.#hasEnded(task.turn)) {
				this.#stall(steered?.length ? { ...task, steered } : task);
			}
		});
	}

	endedUnread(bot: string, turn: string): void {
		if (this.#hasEnded(turn)) return;
		const id = this.#storage.kv.get<string>(`taskWoke:${turn}`);
		const task = id && this.#kept(id);
		if (!task || task.requester.id !== bot) return;
		this.#storage.transactionSync(() => {
			this.#checkEnded(bot, turn);
			this.#end(turn);
			if (isProposed(task) && task.result?.delivery === turn) this.#sendResult(task.id);
			else if (task.state === "failed" && task.result && task.verdict?.delivery === turn) {
				const delivery = this.#toRequester(task);
				const result = { ...task.result, delivery };
				const verdict = { ...task.verdict, delivery };
				this.#storage.kv.put<Kept>(`task:${task.id}`, { ...task, result, verdict });
			} else if (hasStopped(task) && task.alert === turn) {
				const alert = this.#toRequester(task);
				this.#storage.kv.put<Kept>(`task:${task.id}`, { ...task, alert });
			}
		});
	}

	#stall(task: Kept): void {
		if (task.state === "stalled") return;
		this.#storage.kv.put<Kept>(`task:${task.id}`, { ...task, alert: this.#toRequester(task) });
		this.move(task.id, (task.retries ?? 0) < MAX_RETRIES ? "stalled" : "failed");
	}

	watched(): Watched[] {
		return this.#all().flatMap((task) => {
			const parent = task.parent ? this.#kept(task.parent) : undefined;
			if (parent && isFinal(parent)) return [];
			const works = isWorkedOn(task);
			const { result } = task;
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

	looked({ task: id, of, nudges }: Watched, at: number, nudged: boolean): void {
		const task = this.#kept(id);
		if (!task) return;
		const look = { of, at, nudges: nudges + (nudged ? 1 : 0) };
		this.#storage.kv.put<Kept>(`task:${id}`, { ...task, look });
	}

	checkAgain({ task: id, turn }: Watched): void {
		const task = this.#kept(id);
		if (!task || task.parent || !isProposed(task) || task.result?.delivery !== turn) return;
		this.#storage.transactionSync(() => this.#sendResult(id));
	}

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

	#openTurns({ begun = [] }: Kept): string[] {
		return begun.filter((turn) => !this.#hasEnded(turn));
	}

	#returnToOpenTurn(task: Kept): boolean {
		const turn = this.#openTurns(task).at(-1);
		if (turn === undefined) return false;
		this.#storage.kv.put<Kept>(`task:${task.id}`, { ...task, turn });
		if (!waitsOnOwner(task.waitsFor)) this.move(task.id, "running");
		return true;
	}

	#hasEnded(turn: string): boolean {
		return this.#storage.kv.get(`taskTurnEnded:${turn}`) === true;
	}

	#awaits(task: Kept): boolean {
		return this.#all().some((each) => {
			if (each.parent !== task.id) return false;
			const isWithdrawn = each.state === "cancelled";
			const hasUnread = each.staleAlerts?.some((alert) => !this.#hasEnded(alert));
			if (hasUnread && !isWithdrawn) return true;
			const told = isProposed(each) ? each.result?.delivery : hasStopped(each) && each.alert;
			return told ? !this.#hasEnded(told) : !isFinal(each);
		});
	}

	assignment(id: string, task: string): Assignment | undefined {
		const kept = this.#kept(task);
		if (!kept || kept.turn !== id || !isWorkedOn(kept)) return undefined;
		return assignmentOf(id, kept);
	}

	returned(id: string, task: string): ReturnedResult | undefined {
		const kept = this.#kept(task);
		const parent = kept?.parent ? this.#kept(kept.parent) : undefined;
		if (!kept || (parent && isFinal(parent))) return undefined;
		const stalled = hasStopped(kept) && kept.alert === id;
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
			...(stalled ? { stalled: standingOnceStopped(kept) } : {}),
			...(kept.workThread ? { workThread: true } : {}),
			brief: briefOf(kept),
			...(kept.instructions ? { instructions: kept.instructions } : {}),
			...(kept.steered ? { steered: kept.steered } : {}),
			requires,
			...appsReadIn(kept, parent),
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

	#keep(task: Kept): void {
		const leavesLine = !task.line && this.#kept(task.id)?.line !== undefined;
		this.#storage.kv.put(`task:${task.id}`, task);
		this.changed(task.id);
		if (leavesLine) for (const each of this.#inLine()) this.changed(each.id);
		if (!holdsPlace(task) && this.onComputer().includes(task.id)) {
			this.#due({ id: `give-back:${task.id}`, task: task.id, kind: "give-back" });
		}
	}

	changed(id: string): void {
		const task = this.#kept(id);
		if (!task) return;
		for (const told of new Set([task.root, ...(task.workThread ? [id] : [])])) {
			this.#due({ id: `news:${told}`, task: told, kind: "news" });
		}
	}

	workThreadOf(worker: string): DelegatedTask | undefined {
		return this.#all().find(({ workThread, bot }) => workThread && bot.id === worker);
	}

	#inLine(): Kept[] {
		return this.#all()
			.filter(({ line }) => line)
			.sort((a, b) => (a.line?.at ?? 0) - (b.line?.at ?? 0));
	}

	#due(delivery: Omit<Delivery, "token">): void {
		this.#storage.kv.put<Delivery>(`taskDelivery:${delivery.id}`, {
			...delivery,
			token: crypto.randomUUID(),
		});
	}

	deliveries(): Delivery[] {
		return [...this.#storage.kv.list<Delivery>({ prefix: "taskDelivery:" })].map(
			([, delivery]) => delivery,
		);
	}

	delivered({ id, token }: Delivery): void {
		const key = `taskDelivery:${id}`;
		if (this.#storage.kv.get<Delivery>(key)?.token === token) this.#storage.kv.delete(key);
	}

	workThreadViews(
		bot: string,
		standingOf: (thread: DelegatedTask) => WorkThreadStanding,
	): WorkThreadView[] {
		const its = this.#all().filter((task) => task.workThread && task.requester.id === bot);
		const line = this.#inLine().map(({ id }) => id);
		return its.map((thread): WorkThreadView => {
			const { id, title, state, waitsFor, createdAt, updatedAt, retries } = thread;
			const { result, startedIn = thread.authority.turn } = thread;
			const reportedIn = hasStopped(thread) ? (thread.alert ?? result?.delivery) : result?.delivery;
			const missing = state === "failed" ? missingFrom(thread) : undefined;
			const startsAgain = retries && ["pending", "assigned"].includes(state);
			return {
				id,
				bot,
				title,
				state,
				...(waitsFor ? { waitsFor } : {}),
				startedIn,
				createdAt,
				...(isFinal(thread) ? { endedAt: updatedAt } : {}),
				...(isFinal(thread) && reportedIn ? { reportedIn } : {}),
				...(isInLine(thread) ? { placeInLine: line.indexOf(id) + 1 } : {}),
				...(startsAgain ? { startingAgain: true } : {}),
				...(thread.begun?.length ? {} : { brief: thread.brief }),
				...(missing ? { missing } : {}),
				...(result && isFinal(thread) && state !== "cancelled"
					? {
							result: {
								text: result.text,
								files: result.files.map(fileShown),
								appsRead: thread.appsOpened ?? [],
								...(thread.pullRequests && { pullRequests: thread.pullRequests }),
							},
						}
					: {}),
				...standingOf(thread),
			};
		});
	}

	views(
		bot: string,
		approvals: ActionApproval[],
		actionsOf: (task: string) => TaskAction[],
	): TaskView[] {
		const all = this.#all();
		return all
			.filter((task) => task.id === task.root && task.requester.id === bot && !task.workThread)
			.map((root) => {
				const tree = all.filter((task) => task.root === root.id);
				return {
					...shown(root),
					subtasks: tree.filter((task) => task !== root && !task.workThread).map(shown),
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

const isOverruled = ({ state, stoppedIn }: Kept, turn: string) =>
	state === "cancelled" && stoppedIn !== turn;

const standingOnceStopped = ({ state }: DelegatedTask): ReturnedResult["stalled"] =>
	state === "cancelled" ? "stopped" : state === "failed" ? "over" : "open";

const noticed = (task: Kept): TaskUpdate[] => {
	const { parent, notices, state, waitsFor, files, updatedAt } = task;
	if (parent) return notices;
	const notice: TaskUpdate = { id: `notice-${crypto.randomUUID()}`, at: updatedAt, state };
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

const briefOf = (task: DelegatedTask): string => {
	const missing = missingFrom(task);
	if (!missing) return task.brief;
	return `${task.brief}\n\nMissing from the last result:\n${missing.map((each) => `- ${each}`).join("\n")}`;
};

const assignmentOf = (id: string, task: DelegatedTask & Pick<Kept, "retries">): Assignment => ({
	id,
	task: task.id,
	title: task.title,
	brief: briefOf(task),
	from: task.requester,
	...appsReadIn(task),
	depth: task.depth,
	authority: task.authority,
	...(task.state === "pending" && task.retries ? { again: true as const } : {}),
	requires: task.requires,
	...(missingFrom(task) ? { returned: true as const } : {}),
	...(task.instructions ? { instructions: task.instructions } : {}),
});
