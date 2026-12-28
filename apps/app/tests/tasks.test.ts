import * as fc from "fast-check";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { CommandWaits } from "../src/command-waits.ts";
import { type Delivery, isFinal, Tasks, type Watched } from "../src/tasks.ts";
import { Timeline } from "../src/timeline.ts";
import {
	type DelegatedTask,
	MAX_RETRIES,
	MAX_RETURNS,
	MAX_REVIVALS,
	MAX_TASK_DEPTH,
	MAX_TASKS_PER_MESSAGE,
	type Member,
	type OrderingTurn,
	waitsOnOwner,
} from "../src/workspace-rpc.ts";
import { memoryStorage, replayableIds } from "./memory-storage.ts";

const DITTO = "ditto";
const SPECIALISTS = ["ada", "bo", "cy"];
const member = (id: string): Member => ({ id, name: id });

interface BotTurn {
	bot: string;
	id: string;
	checks?: string;
	stage: "received" | "running" | "paused" | "awaiting";
}

const pick = <T>(from: readonly T[], at: number): T | undefined => from[at % from.length];

class Workspace {
	readonly store = memoryStorage();
	readonly timeline = new Timeline(this.store.storage);
	readonly tasks = new Tasks(this.store.storage, this.timeline);
	readonly commands = new CommandWaits(this.store.storage, this.tasks);
	readonly assigned = new Set<string>();
	readonly #received = new Set<string>();
	readonly #givenUp = new Set<string>();
	readonly #untold: BotTurn[] = [];
	readonly #turns = new Map<string, BotTurn>();
	readonly #endings: (() => void)[] = [];
	readonly #read: { task: string; delivery: string }[] = [];
	#orders = 0;

	turns(stage: BotTurn["stage"]): BotTurn[] {
		return [...this.#turns.values()].filter((turn) => turn.stage === stage);
	}

	all(): DelegatedTask[] {
		return [...this.assigned].flatMap((id) => this.tasks.get(id) ?? []);
	}

	order(requester: string, bot: string, turn: OrderingTurn) {
		const operation = `order-${this.#orders++}`;
		const draft = {
			order: { operation, bot, title: "Compare", brief: "Compare the plans" },
			requester: member(requester),
			bot: member(bot),
			chiefOfStaff: DITTO,
			turn,
		};
		const answer = this.tasks.assign(draft);
		if ("assigned" in answer) {
			this.assigned.add(answer.assigned.id);
			this.expectNoChange(() => {
				expect(this.tasks.assign(draft)).toMatchObject({ assigned: { id: answer.assigned.id } });
			});
		}
		return answer;
	}

	deliver(delivery: Delivery, acknowledged = true): void {
		const { id, task: taskId, kind } = delivery;
		const task = this.tasks.get(taskId);
		if (!task) throw new Error(`Nothing was kept of ${taskId}`);
		if (kind === "assignment" && !isFinal(task) && this.tasks.assignment(id, taskId)) {
			this.#receive({ bot: task.bot.id, id, stage: "received" });
			this.tasks.move(taskId, "assigned");
		}
		if (kind === "result" && this.tasks.returned(id, taskId)) {
			this.#receive({ bot: task.requester.id, id, checks: taskId, stage: "received" });
			this.#read.push({ task: taskId, delivery: id });
		}
		if (kind === "stop") {
			for (const [, turns] of this.tasks.turnsOf(taskId)) {
				for (const turn of turns) this.#turns.delete(turn);
			}
		}
		if (acknowledged) this.tasks.delivered(delivery);
	}

	#receive(turn: BotTurn): void {
		if (this.#received.has(turn.id)) return;
		this.#received.add(turn.id);
		this.#turns.set(turn.id, turn);
	}

	isFree(bot: string): boolean {
		return !this.turns("running").some((turn) => turn.bot === bot);
	}

	begin(turn: BotTurn, told = true): void {
		turn.stage = "running";
		this.#untold.push(turn);
		if (told) this.tellStart(this.#untold.length - 1);
	}

	tellStart(at: number): void {
		const turn = pick(this.#untold, at);
		if (!turn) return;
		this.#untold.splice(this.#untold.indexOf(turn), 1);
		this.tasks.started(turn.bot, turn.id);
	}

	hasUntoldStart(): boolean {
		return this.#untold.length > 0;
	}

	handOn({ bot, id, checks }: BotTurn, to: string): void {
		const task = this.tasks.ofTurn(bot, id);
		if (task) this.order(bot, to, { id, task: task.id });
		else if (checks) this.order(bot, to, { id, result: true });
	}

	publish({ bot, id }: BotTurn): void {
		const task = this.tasks.ofTurn(bot, id);
		const file = { name: "plans.csv", bytes: 1, link: "/plans.csv", path: "plans.csv", turn: id };
		if (task) this.tasks.published(task.id, file);
	}

	ask(turn: BotTurn): void {
		turn.stage = "paused";
		const task = this.tasks.ofTurn(turn.bot, turn.id);
		if (task) this.tasks.waitOnOwner(task.id, turn.id, { kind: "approval", id: turn.id });
	}

	answer(turn: BotTurn): void {
		turn.stage = "running";
		const task = this.tasks.ofTurn(turn.bot, turn.id);
		if (task?.waitsFor?.kind === "approval" && task.waitsFor.id === turn.id) {
			this.tasks.move(task.id, "running");
		}
	}

	awaitCommand(turn: BotTurn): void {
		const { bot, id } = turn;
		const wait = { id: `wait-${id}-${this.#orders++}`, bot, turn: id, job: `job-${id}` };
		if (!this.commands.begin(wait)) return;
		turn.stage = "awaiting";
		this.expectNoChange(() => this.commands.begin(wait));
	}

	endCommand(turn: BotTurn): void {
		this.commands.settle(`job-${turn.id}`, { state: "exited", exit: 0 });
		for (const { id } of this.commands.owed()) {
			this.commands.told(id);
			this.expectNoChange(() => this.commands.told(id));
		}
		turn.stage = "running";
	}

	rule({ bot, id }: BotTurn, accepts: boolean): void {
		const task = this.tasks.readIn(bot, id);
		if (!task) return;
		if (accepts) this.tasks.accept(task.id, id, []);
		else this.tasks.giveBack(task.id, id, ["The prices"]);
	}

	end({ bot, id }: BotTurn, text: string): void {
		const tell = () => {
			if (text && this.tasks.ofTurn(bot, id)) {
				this.tasks.proposeResult(bot, { operation: id, turn: id, text });
			} else this.tasks.endedWithoutResult(bot, id);
		};
		tell();
		this.#endings.push(tell);
		this.#turns.delete(id);
	}

	expectNoChange(repeat: () => void): void {
		const rows = this.store.rows();
		repeat();
		expect(this.store.rows()).toEqual(rows);
	}

	retellAnEnding(at: number): void {
		const tell = pick(this.#endings, at);
		if (tell) this.expectNoChange(tell);
	}

	ruleOnAnOldResult(at: number, accepts: boolean): void {
		const old = this.#read.filter(({ task, delivery }) => {
			const kept = this.tasks.get(task);
			return kept?.waitsFor?.kind !== "check" || kept.result?.delivery !== delivery;
		});
		const read = pick(old, at);
		if (!read) return;
		this.expectNoChange(() => {
			if (accepts) expect(this.tasks.accept(read.task, read.delivery, [])).toBe(false);
			else this.tasks.giveBack(read.task, read.delivery, ["The prices"]);
		});
	}

	dueToBots(): Delivery[] {
		return this.tasks.deliveries().filter(({ kind }) => kind !== "news");
	}

	lookAfter(watched: Watched): void {
		if (this.commands.keepsMoving(watched)) {
			return this.tasks.looked(watched, Date.now(), false);
		}
		const turn = watched.turn ? this.#turns.get(watched.turn) : undefined;
		const over = !turn && watched.checks;
		if (watched.nudges >= MAX_REVIVALS) {
			if (turn) this.#turns.delete(turn.id);
			if (watched.turn) this.#givenUp.add(watched.turn);
			return this.tasks.giveUp(watched);
		}
		if (over) this.tasks.checkAgain(watched);
		this.tasks.looked(watched, Date.now(), true);
	}

	#botsAbove(task: DelegatedTask): string[] {
		const parent = task.parent ? this.tasks.get(task.parent) : undefined;
		return [task.requester.id, ...(parent ? this.#botsAbove(parent) : [])];
	}

	#openTurnsOf({ id }: DelegatedTask): BotTurn[] {
		return [...this.#turns.values()].filter(
			({ bot, id: turn, stage }) =>
				stage !== "received" && !this.#givenUp.has(turn) && this.tasks.ofTurn(bot, turn)?.id === id,
		);
	}

	#isBeingRead({ result }: DelegatedTask): boolean {
		const turn = this.#turns.get(result?.delivery ?? "");
		return turn !== undefined && turn.stage !== "received";
	}

	#isUnread({ result, waitsFor }: DelegatedTask): boolean {
		if (waitsFor?.kind !== "check" || !result) return false;
		if (this.#givenUp.has(result.delivery)) return false;
		return !this.#received.has(result.delivery) || this.#turns.has(result.delivery);
	}

	expectRulesHold(before: Map<string, DelegatedTask>): void {
		const all = this.all();
		for (const { bot, turn } of this.commands.running()) {
			expect(this.#turns.get(turn)?.stage).toBe("awaiting");
			expect(this.tasks.isCancelled(bot, turn)).toBe(false);
			expect(this.tasks.ofTurn(bot, turn)?.state).not.toBe("stalled");
		}
		for (const task of all) {
			const was = before.get(task.id);
			if (was && isFinal(was)) expect(task.state).toBe(was.state);
			if (task.state === "completed") {
				expect(task.verdict).toMatchObject({
					outcome: "accepted",
					delivery: task.result?.delivery,
				});
			}
			if (isFinal(task)) expect(this.tasks.move(task.id, "running")).toBeNull();
			if (!isFinal(task) && task.verdict?.outcome !== "accepted") {
				expect(this.tasks.move(task.id, "completed")).toBeNull();
			}
			expect(Boolean(task.waitsFor)).toBe(task.state === "waiting");
			if (task.waitsFor?.kind === "check") {
				if (task.waitsFor.checking) expect(this.#isBeingRead(task)).toBe(true);
				const parts = all.filter(({ parent }) => parent === task.id);
				expect(this.#openTurnsOf(task)).toEqual([]);
				expect(parts.filter((part) => this.#isUnread(part))).toEqual([]);
			}
			expect(task.returns).toBeLessThanOrEqual(MAX_RETURNS);
			expect(task.depth).toBeLessThanOrEqual(MAX_TASK_DEPTH);
			expect(task.bot.id).not.toBe(task.requester.id);
			if (task.parent) expect(task.requester.id).toBe(this.tasks.get(task.parent)?.bot.id);
			else expect(task.requester.id).toBe(DITTO);
			const waiting = this.#botsAbove(task);
			expect(waiting).not.toContain(task.bot.id);
		}
		const started = all.filter((task) => !task.parent).map((task) => task.authority.turn);
		for (const turn of started) {
			const sameMessage = started.filter((each) => each === turn);
			expect(sameMessage.length).toBeLessThanOrEqual(MAX_TASKS_PER_MESSAGE);
		}
		const entries = this.timeline.entries();
		expect(new Set(entries.map(({ id }) => id)).size).toBe(entries.length);
		expect(entries.filter(({ kind }) => kind === "assigned")).toHaveLength(all.length);
	}
}

const at = fc.nat({ max: 50 });
const specialist = fc.constantFrom(...SPECIALISTS);
const anyone = fc.constantFrom(DITTO, ...SPECIALISTS);
const step = fc.oneof(
	{
		weight: 3,
		arbitrary: fc.record({
			do: fc.constant("assign"),
			message: fc.nat({ max: 2 }),
			to: specialist,
		}),
	},
	{
		weight: 24,
		arbitrary: fc.record({
			do: fc.constant("deliver"),
			at,
			acknowledged: fc.constantFrom(true, true, true, false),
		}),
	},
	{
		weight: 24,
		arbitrary: fc.record({
			do: fc.constant("begin"),
			at,
			told: fc.constantFrom(true, true, true, false),
		}),
	},
	{ weight: 4, arbitrary: fc.record({ do: fc.constant("tell a start"), at }) },
	{ weight: 10, arbitrary: fc.record({ do: fc.constant("hand on"), at, to: anyone }) },
	{ weight: 3, arbitrary: fc.record({ do: fc.constant("publish"), at }) },
	{ weight: 3, arbitrary: fc.record({ do: fc.constant("ask"), at }) },
	{ weight: 8, arbitrary: fc.record({ do: fc.constant("answer"), at }) },
	{ weight: 6, arbitrary: fc.record({ do: fc.constant("await a command"), at }) },
	{ weight: 8, arbitrary: fc.record({ do: fc.constant("end a command"), at }) },
	{ weight: 14, arbitrary: fc.record({ do: fc.constant("rule"), at, accepts: fc.boolean() }) },
	{
		weight: 16,
		arbitrary: fc.record({
			do: fc.constant("end"),
			at,
			text: fc.constantFrom("Done", "Done", "Done", ""),
		}),
	},
	{ weight: 3, arbitrary: fc.record({ do: fc.constant("retell"), at }) },
	{
		weight: 3,
		arbitrary: fc.record({ do: fc.constant("rule late"), at, accepts: fc.boolean() }),
	},
	{ weight: 4, arbitrary: fc.record({ do: fc.constant("look after"), at }) },
	{ weight: 4, arbitrary: fc.record({ do: fc.constant("retry"), at }) },
	{ weight: 1, arbitrary: fc.record({ do: fc.constant("cancel"), at }) },
);
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never;

const anyOrder = fc.array(step, { minLength: 20, maxLength: 120, size: "max" });

function take(workspace: Workspace, action: Step): void {
	const { tasks } = workspace;
	if (action.do === "assign") {
		workspace.order(DITTO, action.to, { id: `message-${action.message}`, message: "Compare" });
		return;
	}
	const running = pick(workspace.turns("running"), action.at);
	switch (action.do) {
		case "deliver": {
			const delivery = pick(workspace.dueToBots(), action.at);
			if (delivery) workspace.deliver(delivery, action.acknowledged);
			return;
		}
		case "begin": {
			const waiting = workspace.turns("received").filter(({ bot }) => workspace.isFree(bot));
			const turn = pick(waiting, action.at);
			if (turn) workspace.begin(turn, action.told);
			return;
		}
		case "rule": {
			const checking = workspace.turns("running").filter(({ checks }) => checks);
			const turn = pick(checking, action.at);
			if (turn) workspace.rule(turn, action.accepts);
			return;
		}
		case "answer": {
			const waiting = workspace.turns("paused").filter(({ bot }) => workspace.isFree(bot));
			const turn = pick(waiting, action.at);
			if (turn) workspace.answer(turn);
			return;
		}
		case "end a command": {
			const waiting = workspace.turns("awaiting").filter(({ bot }) => workspace.isFree(bot));
			const turn = pick(waiting, action.at);
			if (turn) workspace.endCommand(turn);
			return;
		}
		case "look after": {
			const watched = pick(tasks.watched(), action.at);
			if (watched) workspace.lookAfter(watched);
			return;
		}
		case "tell a start":
			return workspace.tellStart(action.at);
		case "retell":
			return workspace.retellAnEnding(action.at);
		case "rule late":
			return workspace.ruleOnAnOldResult(action.at, action.accepts);
		case "retry": {
			const task = pick(workspace.all(), action.at);
			if (task) tasks.retry(task.requester.id, task.id, DITTO);
			return;
		}
		case "cancel": {
			const root = pick(
				workspace.all().filter((task) => !task.parent),
				action.at,
			);
			if (!root) return;
			const cancelled = tasks.cancel(root.id);
			workspace.commands.drop(({ bot, turn }) => tasks.isCancelled(bot, turn));
			expect(tasks.openIn(root.id)).toEqual([]);
			const due = tasks.deliveries().map(({ id }) => id);
			for (const id of cancelled) expect(due).toContain(`stop:${id}`);
			return;
		}
	}
	if (!running) return;
	if (action.do === "hand on") workspace.handOn(running, action.to);
	if (action.do === "publish") workspace.publish(running);
	if (action.do === "ask") workspace.ask(running);
	if (action.do === "await a command") workspace.awaitCommand(running);
	if (action.do === "end") workspace.end(running, action.text);
}

function play(steps: Step[]): Workspace {
	replayableIds();
	const workspace = new Workspace();
	for (const action of steps) {
		const before = new Map(workspace.all().map((task) => [task.id, task]));
		vi.advanceTimersByTime(1);
		take(workspace, action);
		workspace.expectRulesHold(before);
	}
	return workspace;
}

function settle(workspace: Workspace): void {
	const { tasks } = workspace;
	for (let round = 0; round < 500; round++) {
		const [delivery] = tasks.deliveries();
		const [received] = workspace.turns("received");
		const [paused] = workspace.turns("paused");
		const [awaiting] = workspace.turns("awaiting");
		const [running] = workspace.turns("running");
		const [watched] = tasks.watched();
		if (workspace.hasUntoldStart()) workspace.tellStart(0);
		else if (delivery) workspace.deliver(delivery);
		else if (running) {
			workspace.rule(running, true);
			workspace.end(running, "Done");
		} else if (paused) workspace.answer(paused);
		else if (awaiting) workspace.endCommand(awaiting);
		else if (received) workspace.begin(received);
		else if (watched) workspace.lookAfter(watched);
		else return;
	}
	throw new Error("The tasks never settled");
}

describe("delegated tasks, whatever order things happen in", { timeout: 30_000 }, () => {
	beforeEach(() => void vi.useFakeTimers({ now: Date.parse("2026-12-01T09:00:00Z") }));
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("keeps every task's rules after each step, and counts a repeated word once", async () => {
		await fc.assert(
			fc.property(anyOrder, (steps) => {
				play(steps);
			}),
			{ numRuns: 100 },
		);
	});

	it("leaves no task waiting on nobody once every bot has answered", async () => {
		await fc.assert(
			fc.property(anyOrder, (steps) => {
				const workspace = play(steps);
				settle(workspace);
				for (const task of workspace.all()) {
					const { state, waitsFor, parent } = task;
					const requesterDecides =
						state === "stalled" || (waitsFor?.kind === "check" && (waitsFor.overdue || parent));
					const parentIsOver = parent !== undefined && isFinal(workspace.tasks.get(parent) ?? task);
					expect(
						isFinal(task) || requesterDecides || parentIsOver,
						`${state} for ${JSON.stringify(waitsFor)}`,
					).toBeTruthy();
					expect(waitsOnOwner(waitsFor) && !parentIsOver).toBe(false);
				}
			}),
			{ numRuns: 100 },
		);
	});

	it("never stalls a task for being quiet while its turn waits for a command", () => {
		const workspace = new Workspace();
		workspace.order(DITTO, "bo", { id: "message", message: "Compare" });
		for (const due of workspace.dueToBots()) workspace.deliver(due);
		const [turn] = workspace.turns("received");
		if (!turn) throw new Error("bo has nothing to do");
		workspace.begin(turn, false);
		workspace.awaitCommand(turn);
		const lookOften = () => {
			for (let look = 0; look < MAX_REVIVALS + 2; look++) {
				vi.advanceTimersByTime(60 * 60_000);
				for (const watched of workspace.tasks.watched()) workspace.lookAfter(watched);
			}
		};
		lookOften();
		expect(workspace.all()[0]?.state).toBe("running");
		workspace.endCommand(turn);
		lookOften();
		expect(workspace.all()[0]?.state).toBe("stalled");
	});

	describe("while an earlier turn of its bot waits on the owner", () => {
		const nextTurnOf = (workspace: Workspace, bot: string, told = true): BotTurn => {
			for (const due of workspace.dueToBots()) workspace.deliver(due);
			const turn = workspace.turns("received").find((each) => each.bot === bot);
			if (!turn) throw new Error(`${bot} has nothing to do`);
			workspace.begin(turn, told);
			return turn;
		};
		const askedThenHeard = (told = true) => {
			const workspace = new Workspace();
			workspace.order(DITTO, "bo", { id: "message", message: "Compare" });
			const asking = nextTurnOf(workspace, "bo", told);
			workspace.handOn(asking, "ada");
			workspace.ask(asking);
			workspace.end(nextTurnOf(workspace, "ada"), "The part");
			const hearing = nextTurnOf(workspace, "bo");
			return { workspace, asking, hearing, task: () => workspace.tasks.ofTurn("bo", asking.id) };
		};

		it.each(["All of it", ""])("keeps the task open when a later turn ends saying %j", (text) => {
			const { workspace, asking, hearing, task } = askedThenHeard();
			workspace.end(hearing, text);
			expect(task()).toMatchObject({
				state: "waiting",
				waitsFor: { kind: "approval", id: asking.id },
			});
			workspace.answer(asking);
			expect(task()?.state).toBe("running");
			workspace.end(asking, "Paid, and all of it");
			expect(task()).toMatchObject({
				waitsFor: { kind: "check" },
				result: { text: "Paid, and all of it" },
			});
		});

		it("keeps the task open though word of the earlier turn's start comes last", () => {
			const { workspace, asking, hearing, task } = askedThenHeard(false);
			workspace.end(hearing, "All of it");
			const open = { state: "waiting", waitsFor: { kind: "approval", id: asking.id } };
			expect(task()).toMatchObject(open);
			workspace.tellStart(0);
			expect(task()).toMatchObject(open);
		});

		it("looks after the earlier turn again once the later one is over", () => {
			const { workspace, asking, hearing } = askedThenHeard();
			workspace.answer(asking);
			workspace.end(hearing, "All of it");
			expect(workspace.tasks.watched()).toMatchObject([{ bot: "bo", turn: asking.id }]);
		});

		it("still counts the earlier turn as one the task is in", () => {
			const { workspace, asking, task } = askedThenHeard();
			expect(workspace.tasks.stillIn("bo", asking.id)?.id).toBe(task()?.id);
		});
	});

	it("tells every later turn which apps the work so far was read from", () => {
		const { storage } = memoryStorage();
		const tasks = new Tasks(storage, new Timeline(storage));
		const assign = (
			requester: string,
			bot: string,
			turn: OrderingTurn,
			operation = `${requester}-${bot}`,
		) => {
			const made = tasks.assign({
				order: { operation, bot, title: "Compare", brief: "Compare the plans" },
				requester: member(requester),
				bot: member(bot),
				chiefOfStaff: DITTO,
				turn,
			});
			if ("refused" in made) throw new Error(made.refused);
			return made.assigned.id;
		};
		const delivered = (kind: Delivery["kind"], task: string) => {
			const due = tasks.deliveries().find((each) => each.kind === kind && each.task === task);
			if (!due) throw new Error(`No ${kind} is due`);
			tasks.delivered(due);
			return due.id;
		};
		const root = assign(DITTO, "bo", { id: "message", message: "Go", appsRead: ["Gmail"] });
		const first = delivered("assignment", root);
		expect(tasks.assignment(first, root)?.appsRead).toEqual(["Gmail"]);
		const part = assign("bo", "ada", { id: first, task: root, appsRead: ["Gmail"] });
		const second = delivered("assignment", part);
		expect(tasks.assignment(second, part)?.appsRead).toEqual(["Gmail"]);
		tasks.endedWithoutResult("bo", first, { appsRead: ["Gmail", "Notion"] });
		tasks.proposeResult("ada", {
			operation: second,
			turn: second,
			text: "The part",
			appsRead: ["Gmail", "GitHub"],
		});
		const heard = delivered("result", part);
		expect(tasks.returned(heard, part)?.appsRead).toEqual(["Gmail", "GitHub", "Notion"]);
		tasks.giveBack(part, heard, ["The prices"], { appsRead: ["Linear"] });
		expect(tasks.assignment(delivered("assignment", part), part)?.appsRead).toEqual([
			"Gmail",
			"GitHub",
			"Linear",
		]);
	});

	it("returns a result at most as often as it may, then fails its task", () => {
		const workspace = new Workspace();
		const answer = workspace.order(DITTO, "ada", { id: "message", message: "Compare" });
		if (!("assigned" in answer)) throw new Error(answer.refused);
		const { id } = answer.assigned;
		const outcomes = [];
		for (let tries = 0; tries <= MAX_RETURNS; tries++) {
			for (const due of workspace.dueToBots()) workspace.deliver(due);
			for (const turn of workspace.turns("received")) {
				workspace.begin(turn);
				workspace.end(turn, "Done");
			}
			const delivery = workspace.tasks.get(id)?.result?.delivery ?? "";
			outcomes.push(workspace.tasks.giveBack(id, delivery, ["The prices"]));
		}
		expect(outcomes).toEqual([...Array(MAX_RETURNS).fill("returned"), "failed"]);
		expect(workspace.tasks.get(id)?.state).toBe("failed");
	});

	it("gives a stalled task back at most as often as it may", () => {
		const workspace = new Workspace();
		const answer = workspace.order(DITTO, "ada", { id: "message", message: "Compare" });
		if (!("assigned" in answer)) throw new Error(answer.refused);
		const { id } = answer.assigned;
		for (let tries = 0; tries <= MAX_RETRIES; tries++) {
			for (const delivery of workspace.tasks.deliveries()) workspace.deliver(delivery);
			for (const turn of workspace.turns("received").filter(({ checks }) => !checks)) {
				workspace.begin(turn);
				workspace.end(turn, "");
			}
			const state = tries < MAX_RETRIES ? "stalled" : "failed";
			expect(workspace.tasks.get(id)?.state).toBe(state);
			workspace.tasks.retry(DITTO, id, DITTO);
		}
		expect(workspace.tasks.get(id)?.state).toBe("failed");
	});
});
