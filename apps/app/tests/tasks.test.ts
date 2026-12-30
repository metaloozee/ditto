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
	MAX_WORK_THREADS,
	MAX_WORK_THREADS_ON_COMPUTER,
	type Member,
	type OrderingTurn,
	RECENT_WORK_THREADS,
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
	stage: "received" | "running" | "paused" | "awaiting" | "answered";
	asks?: string[];
	runs?: true;
}

interface OwedAnswer {
	id: string;
	bot: string;
	turn: string;
	missed: boolean;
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
	readonly #owedAnswers = new Map<string, OwedAnswer>();
	readonly #wokenBy: string[] = [];
	readonly #computerWaits = new Set<string>();
	readonly #watchedUntilTheirCommandEnds = new Set<string>();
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

	startThread(requester: string, turn: OrderingTurn) {
		const operation = `thread-${this.#orders++}`;
		const draft = {
			order: { operation, bot: "a work thread", title: "Compare", brief: "Compare the plans" },
			requester: member(requester),
			bot: member(`work-${operation}`),
			workThread: true as const,
			chiefOfStaff: DITTO,
			turn,
		};
		const answer = this.tasks.assign(draft);
		if ("assigned" in answer) {
			this.assigned.add(answer.assigned.id);
			this.expectNoChange(() => void this.tasks.assign(draft));
		}
		return answer;
	}

	workThreads(): DelegatedTask[] {
		return this.all().filter(({ workThread }) => workThread);
	}

	write(task: DelegatedTask): void {
		const order = { operation: `words-${this.#orders++}`, task: task.id, text: "Add prices" };
		const answer = this.tasks.instruct(task.requester.id, order);
		if ("instructed" in answer) {
			this.expectNoChange(() => void this.tasks.instruct(task.requester.id, order));
		}
	}

	stopThread(task: DelegatedTask, turn: string): void {
		const answer = this.tasks.stopWorkThread(task.requester.id, task.id, turn);
		if ("refused" in answer) return;
		this.commands.drop((wait) => this.tasks.isCancelled(wait.bot, wait.turn));
		expect(this.tasks.get(task.id)?.state).toBe("cancelled");
		expect(this.tasks.isCancelled(task.requester.id, turn)).toBe(false);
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
		if (kind === "instruction") {
			const instruction = this.tasks.instruction(id, taskId);
			if (instruction) expect(instruction.turn).toBeTruthy();
		}
		if (kind === "place") this.tellAnswers(({ bot }) => bot === task.bot.id);
		if (kind === "computer" && delivery.turn) this.#hear(id, delivery.turn);
		if (kind === "give-back") this.giveBackComputer(task);
		if (kind === "stop") {
			for (const [, turns] of this.tasks.turnsOf(taskId)) {
				for (const turn of turns) this.#turns.delete(turn);
				for (const { id, turn } of this.#owedAnswers.values()) {
					if (turns.includes(turn)) this.#owedAnswers.delete(id);
				}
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

	startThreadFrom({ bot, id, checks }: BotTurn): void {
		const task = this.tasks.ofTurn(bot, id);
		const answer = task
			? this.startThread(bot, { id, task: task.id })
			: checks && this.startThread(bot, { id, result: true });
		if (task?.workThread) expect(answer).toMatchObject({ refused: expect.any(String) });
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

	ask(turn: BotTurn, questions = 1, thenRuns = false): void {
		turn.stage = "paused";
		turn.asks = Array.from({ length: questions }, () => `request-${this.#orders++}`);
		this.#waitOnOwner(turn);
		if (thenRuns) this.runCommand(turn);
	}

	#waitOnOwner({ bot, id, asks = [] }: BotTurn): void {
		const task = this.tasks.ofTurn(bot, id);
		const next = this.#openQuestion(asks);
		if (task && next) this.tasks.waitOnOwner(task.id, id, { kind: "approval", id: next });
	}

	#openQuestion(asks: string[]): string | undefined {
		return asks.find((each) => !this.#owedAnswers.has(each) && !this.#computerWaits.has(each));
	}

	isUnanswered({ asks = [] }: BotTurn): boolean {
		return this.#openQuestion(asks) !== undefined;
	}

	answer(turn: BotTurn, heard = true): void {
		const { bot, id: turnId, asks = [] } = turn;
		const id = this.#openQuestion(asks);
		if (!id) return;
		this.#owedAnswers.set(id, { id, bot, turn: turnId, missed: false });
		const task = this.tasks.ofTurn(bot, turnId);
		if (task?.waitsFor?.kind === "approval" && task.waitsFor.id === id) {
			this.tasks.move(task.id, "running");
			this.#waitOnOwner(turn);
		}
		this.tellAnswers((each) => each.id === id, heard);
	}

	tellAnswers(isMeant: (owed: OwedAnswer) => boolean, heard = true): void {
		for (const owed of [...this.#owedAnswers.values()].filter(isMeant)) {
			if (this.tasks.waitsToGoOn(owed.bot, owed.turn)) {
				owed.missed = false;
				continue;
			}
			this.#hearAnswer(owed);
			if (heard) this.#owedAnswers.delete(owed.id);
			else owed.missed = true;
		}
	}

	#hearAnswer({ id, turn }: OwedAnswer): void {
		this.#hear(id, turn);
	}

	#hear(id: string, turnId: string): void {
		const turn = this.#turns.get(turnId);
		if (turn?.stage !== "paused" || !turn.asks?.includes(id)) return;
		turn.asks = turn.asks.filter((each) => each !== id);
		if (turn.asks.length > 0) return;
		turn.stage = "answered";
		this.#wokenBy.push(id);
	}

	tellMissedAnswers(): boolean {
		const missed = ({ missed }: OwedAnswer) => missed;
		if (![...this.#owedAnswers.values()].some(missed)) return false;
		this.tellAnswers(missed);
		return true;
	}

	untoldAnswers(): string[] {
		const owed = [...this.#owedAnswers.values()];
		return owed.flatMap(({ id, bot, turn }) => (this.tasks.waitsToGoOn(bot, turn) ? [] : [id]));
	}

	untoldComputerTurns(): string[] {
		return this.turns("paused").flatMap(({ bot, id, asks = [] }) =>
			this.tasks.ofTurn(bot, id)?.state === "running"
				? asks.filter((each) => this.#computerWaits.has(each))
				: [],
		);
	}

	goOn(turn: BotTurn): void {
		if (this.isFree(turn.bot)) turn.stage = "running";
	}

	useComputer(turn: BotTurn): boolean {
		const { bot, id } = turn;
		if (!this.tasks.ofTurn(bot, id)?.workThread) return true;
		const answer = this.tasks.takeComputer(bot, id);
		this.expectNoChange(() => expect(this.tasks.takeComputer(bot, id)).toEqual(answer));
		if (answer === "taken") return true;
		if (answer === "over") return false;
		this.#computerWaits.add(answer.wait);
		turn.stage = "paused";
		turn.asks = [...new Set([...(turn.asks ?? []), answer.wait])];
		return false;
	}

	runCommand(turn: BotTurn): void {
		if (this.useComputer(turn)) turn.runs = true;
	}

	#runsCommand(bot: string): boolean {
		return [...this.#turns.values()].some(
			(turn) => turn.bot === bot && (turn.runs || turn.stage === "awaiting"),
		);
	}

	giveBackComputer({ id, bot }: DelegatedTask): void {
		const idle = this.tasks.idleOnComputer().find((each) => each.task === id);
		if (!idle) return;
		if (idle.isOver) {
			for (const turn of this.#turns.values()) if (turn.bot === bot.id) delete turn.runs;
		} else if (this.#runsCommand(bot.id)) {
			this.#watchedUntilTheirCommandEnds.add(id);
			return;
		}
		this.tasks.giveBackComputer(bot.id);
		this.expectNoChange(() => this.tasks.giveBackComputer(bot.id));
	}

	lookAtComputer(): boolean {
		const before = this.tasks.idleOnComputer().length;
		for (const { task } of this.tasks.idleOnComputer()) {
			const kept = this.tasks.get(task);
			if (kept) this.giveBackComputer(kept);
		}
		return this.tasks.idleOnComputer().length < before;
	}

	endRunningCommand(at: number): boolean {
		const turn = pick(
			[...this.#turns.values()].filter(({ runs }) => runs),
			at,
		);
		if (turn) delete turn.runs;
		return turn !== undefined;
	}

	awaitCommand(turn: BotTurn): void {
		const { bot, id } = turn;
		if (!this.useComputer(turn)) return;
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
		this.tellAnswers(({ turn }) => turn === watched.turn);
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

	#expectComputerRulesHold(threads: DelegatedTask[]): void {
		const onIt = this.tasks.onComputer();
		expect(onIt.length).toBeLessThanOrEqual(MAX_WORK_THREADS_ON_COMPUTER);
		const waiting = threads.filter(({ waitsFor }) => waitsFor?.kind === "computer");
		if (waiting.length) expect(onIt).toHaveLength(MAX_WORK_THREADS_ON_COMPUTER);
		for (const { id } of waiting) expect(onIt).not.toContain(id);
		for (const { id, bot, state, waitsFor } of threads) {
			const goesOn = state === "running" || waitsOnOwner(waitsFor) || waitsFor?.kind === "place";
			if (goesOn && this.#runsCommand(bot.id)) expect(onIt).toContain(id);
		}
		const due = this.tasks.deliveries().filter(({ kind }) => kind === "give-back");
		for (const { task } of this.tasks.idleOnComputer()) {
			const isLookedAt = this.#watchedUntilTheirCommandEnds.has(task);
			expect(isLookedAt || due.some((each) => each.task === task)).toBe(true);
		}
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
			expect(task.depth).toBeLessThanOrEqual(MAX_TASK_DEPTH + (task.workThread ? 1 : 0));
			expect(task.requester.id).not.toMatch(/^work-/);
			expect(task.bot.id).not.toBe(task.requester.id);
			if (task.parent) expect(task.requester.id).toBe(this.tasks.get(task.parent)?.bot.id);
			else if (!task.workThread) expect(task.requester.id).toBe(DITTO);
			const waiting = this.#botsAbove(task);
			expect(waiting).not.toContain(task.bot.id);
		}
		expect(new Set(this.#wokenBy).size).toBe(this.#wokenBy.length);
		for (const { bot, id } of [...this.turns("answered"), ...this.turns("running")]) {
			expect(["place", "computer"]).not.toContain(this.tasks.ofTurn(bot, id)?.waitsFor?.kind);
		}
		const threads = all.filter(({ workThread }) => workThread);
		const holding = threads.filter(
			({ state, waitsFor }) =>
				["pending", "assigned", "running"].includes(state) ||
				["return", "computer"].includes(waitsFor?.kind ?? ""),
		);
		expect(holding.length).toBeLessThanOrEqual(MAX_WORK_THREADS);
		const inLine = threads.filter(({ waitsFor }) => waitsFor?.kind === "place");
		if (inLine.length) expect(holding).toHaveLength(MAX_WORK_THREADS);
		this.#expectComputerRulesHold(threads);
		for (const { parent } of threads.filter((task) => !isFinal(task))) {
			expect(parent && isFinal(this.tasks.get(parent) ?? { state: "failed" })).toBeFalsy();
		}
		const started = all.filter((task) => !task.parent).map((task) => task.authority.turn);
		for (const turn of started) {
			const sameMessage = started.filter((each) => each === turn);
			expect(sameMessage.length).toBeLessThanOrEqual(MAX_TASKS_PER_MESSAGE);
		}
		const entries = this.timeline.entries();
		expect(new Set(entries.map(({ id }) => id)).size).toBe(entries.length);
		const assigned = entries.filter(({ kind }) => kind === "assigned");
		expect(assigned).toHaveLength(all.length - threads.length);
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
	{
		weight: 6,
		arbitrary: fc.record({
			do: fc.constant("ask"),
			at,
			questions: fc.constantFrom(1, 1, 2),
			thenRuns: fc.constantFrom(false, false, true),
		}),
	},
	{
		weight: 8,
		arbitrary: fc.record({
			do: fc.constant("answer"),
			at,
			heard: fc.constantFrom(true, true, false),
		}),
	},
	{ weight: 3, arbitrary: fc.record({ do: fc.constant("tell missed answers") }) },
	{ weight: 8, arbitrary: fc.record({ do: fc.constant("go on"), at }) },
	{ weight: 6, arbitrary: fc.record({ do: fc.constant("await a command"), at }) },
	{ weight: 8, arbitrary: fc.record({ do: fc.constant("run a command"), at }) },
	{ weight: 6, arbitrary: fc.record({ do: fc.constant("end a running command"), at }) },
	{ weight: 4, arbitrary: fc.record({ do: fc.constant("look at the computer") }) },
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
	{
		weight: 6,
		arbitrary: fc.record({
			do: fc.constant("start a thread"),
			at,
			by: fc.option(anyone, { nil: undefined }),
		}),
	},
	{ weight: 4, arbitrary: fc.record({ do: fc.constant("write to a thread"), at }) },
	{ weight: 2, arbitrary: fc.record({ do: fc.constant("stop a thread"), at }) },
	{ weight: 1, arbitrary: fc.record({ do: fc.constant("cancel"), at }) },
);
type Step = typeof step extends fc.Arbitrary<infer T> ? T : never;

const anyOrder = fc.array(step, { minLength: 20, maxLength: 120, size: "max" });

function take(workspace: Workspace, action: Step): void {
	const { tasks } = workspace;
	if (action.do === "tell missed answers") {
		workspace.tellMissedAnswers();
		return;
	}
	if (action.do === "look at the computer") {
		workspace.lookAtComputer();
		return;
	}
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
			const waiting = workspace.turns("paused").filter((turn) => workspace.isUnanswered(turn));
			const turn = pick(waiting, action.at);
			if (turn) workspace.answer(turn, action.heard);
			return;
		}
		case "go on": {
			const answered = workspace.turns("answered").filter(({ bot }) => workspace.isFree(bot));
			const turn = pick(answered, action.at);
			if (turn) workspace.goOn(turn);
			return;
		}
		case "end a command": {
			const waiting = workspace.turns("awaiting").filter(({ bot }) => workspace.isFree(bot));
			const turn = pick(waiting, action.at);
			if (turn) workspace.endCommand(turn);
			return;
		}
		case "end a running command":
			return void workspace.endRunningCommand(action.at);
		case "look after": {
			const watched = pick(tasks.watched(), action.at);
			if (watched) workspace.lookAfter(watched);
			return;
		}
		case "start a thread": {
			if (!action.by) {
				if (running) workspace.startThreadFrom(running);
				return;
			}
			workspace.startThread(action.by, { id: `asked-${action.at}`, message: "In a thread" });
			return;
		}
		case "write to a thread": {
			const task = pick(workspace.workThreads(), action.at);
			if (task) workspace.write(task);
			return;
		}
		case "stop a thread": {
			const task = pick(workspace.workThreads(), action.at);
			if (task) workspace.stopThread(task, "turn-that-stops-it");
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
	if (action.do === "ask") {
		workspace.ask(running, action.questions, action.thenRuns);
	}
	if (action.do === "run a command") workspace.runCommand(running);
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
		const paused = workspace.turns("paused").find((turn) => workspace.isUnanswered(turn));
		const [answered] = workspace.turns("answered");
		const [awaiting] = workspace.turns("awaiting");
		const [running] = workspace.turns("running");
		const [watched] = tasks.watched();
		if (workspace.hasUntoldStart()) workspace.tellStart(0);
		else if (delivery) workspace.deliver(delivery);
		else if (running) {
			workspace.rule(running, true);
			workspace.end(running, "Done");
		} else if (answered) workspace.goOn(answered);
		else if (paused) workspace.answer(paused);
		else if (workspace.tellMissedAnswers()) continue;
		else if (workspace.lookAtComputer()) continue;
		else if (awaiting) workspace.endCommand(awaiting);
		else if (workspace.endRunningCommand(0)) continue;
		else if (received) workspace.begin(received);
		else if (watched) {
			expect(workspace.untoldAnswers()).toEqual([]);
			expect(workspace.untoldComputerTurns()).toEqual([]);
			workspace.lookAfter(watched);
		} else return;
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
				waitsFor: { kind: "approval", id: asking.asks?.[0] },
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
			const open = { state: "waiting", waitsFor: { kind: "approval", id: asking.asks?.[0] } };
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

	describe("work threads", () => {
		const asked = { id: "message", message: "Compare" };
		const start = (workspace: Workspace, by = "ada", turn: OrderingTurn = asked) => {
			const answer = workspace.startThread(by, turn);
			if (!("assigned" in answer)) throw new Error(answer.refused);
			return answer.assigned.id;
		};
		const standing = (workspace: Workspace, ids: string[]) =>
			ids.map((id) => {
				const task = workspace.tasks.get(id);
				return task?.waitsFor?.kind ?? task?.state;
			});
		const deliverAll = (workspace: Workspace) => {
			for (const due of workspace.dueToBots()) workspace.deliver(due);
		};
		const beginIn = (workspace: Workspace, id: string) => {
			deliverAll(workspace);
			const bot = workspace.tasks.get(id)?.bot.id;
			const turn = workspace.turns("received").find((each) => each.bot === bot);
			if (!turn) throw new Error(`${id} has nothing to do`);
			workspace.begin(turn);
			return turn;
		};

		it("run three at a time, and the rest wait in order", () => {
			const workspace = new Workspace();
			const ids = [start(workspace, DITTO), start(workspace), start(workspace, "bo")];
			const [first = ""] = ids;
			const [fourth, fifth] = [start(workspace), start(workspace, "bo")];
			expect(standing(workspace, [...ids, fourth, fifth])).toEqual([
				"pending",
				"pending",
				"pending",
				"place",
				"place",
			]);
			expect(workspace.dueToBots()).toHaveLength(3);
			workspace.end(beginIn(workspace, first), "Done");
			expect(standing(workspace, [first, fourth, fifth])).toEqual(["check", "pending", "place"]);
		});

		it("can be stopped while they wait, and take no place", () => {
			const workspace = new Workspace();
			const ids = [start(workspace), start(workspace), start(workspace)];
			const [fourth, fifth] = [start(workspace), start(workspace)];
			workspace.tasks.stopWorkThread("ada", fourth, "a-turn");
			workspace.tasks.stopWorkThread("ada", ids[0] ?? "", "a-turn");
			expect(standing(workspace, [fourth, fifth])).toEqual(["cancelled", "pending"]);
		});

		it("give up their place while they wait on the owner, and wait for one again after", () => {
			const workspace = new Workspace();
			const first = start(workspace);
			const others = [start(workspace), start(workspace), start(workspace)];
			const asking = beginIn(workspace, first);
			workspace.ask(asking);
			expect(standing(workspace, [first, ...others])).toEqual([
				"approval",
				"assigned",
				"assigned",
				"pending",
			]);
			workspace.answer(asking);
			expect(standing(workspace, [first])).toEqual(["place"]);
			expect(asking.stage).toBe("paused");
			workspace.end(beginIn(workspace, others[0] ?? ""), "Done");
			expect(standing(workspace, [first])).toEqual(["running"]);
			expect(asking.stage).toBe("paused");
			const [place] = workspace.dueToBots().filter(({ kind }) => kind === "place");
			if (!place) throw new Error("Nothing tells the thread it may go on");
			workspace.deliver(place, false);
			expect(asking.stage).toBe("answered");
			workspace.goOn(asking);
			workspace.ask(asking);
			workspace.deliver(place);
			expect(asking.stage).toBe("paused");
		});

		it("wait on the owner again, and not for a place, while another question is open", () => {
			const workspace = new Workspace();
			const first = start(workspace);
			for (let others = 0; others < 3; others++) start(workspace);
			const asking = beginIn(workspace, first);
			workspace.ask(asking, 2);
			workspace.answer(asking);
			expect(standing(workspace, [first])).toEqual(["approval"]);
			workspace.answer(asking);
			expect(standing(workspace, [first])).toEqual(["place"]);
			expect(asking.stage).toBe("paused");
		});

		it("use the computer one at a time, in order, and one that needs none goes on", () => {
			const workspace = new Workspace();
			const [first, second, third] = [start(workspace), start(workspace), start(workspace)];
			const turns = [first, second, third].map((id) => beginIn(workspace, id));
			const [building, waiting, researching] = turns;
			if (!building || !waiting || !researching) throw new Error("A thread has no turn");
			expect(workspace.useComputer(building)).toBe(true);
			expect(workspace.useComputer(waiting)).toBe(false);
			expect(standing(workspace, [first, second, third])).toEqual([
				"running",
				"computer",
				"running",
			]);
			workspace.end(researching, "Found it");
			workspace.ask(building);
			deliverAll(workspace);
			expect(standing(workspace, [first, second])).toEqual(["approval", "running"]);
			deliverAll(workspace);
			expect(waiting.stage).toBe("answered");
			workspace.goOn(waiting);
			expect(workspace.useComputer(waiting)).toBe(true);
			workspace.answer(building);
			workspace.goOn(building);
			expect(workspace.useComputer(building)).toBe(false);
			workspace.end(waiting, "Fixed");
			deliverAll(workspace);
			expect(standing(workspace, [first])).toEqual(["running"]);
		});

		it("keep the computer while they wait on the owner with a command running", () => {
			const workspace = new Workspace();
			const [first, second] = [start(workspace), start(workspace)];
			const [asking, waiting] = [beginIn(workspace, first), beginIn(workspace, second)];
			workspace.runCommand(asking);
			workspace.useComputer(waiting);
			workspace.ask(asking);
			deliverAll(workspace);
			workspace.lookAtComputer();
			expect(standing(workspace, [second])).toEqual(["computer"]);
			workspace.endRunningCommand(0);
			workspace.lookAtComputer();
			expect(standing(workspace, [second])).toEqual(["running"]);
		});

		it("pass the computer on when the one using it is stopped, and skip one stopped in line", () => {
			const workspace = new Workspace();
			const ids = [start(workspace), start(workspace), start(workspace)];
			const turns = ids.map((id) => beginIn(workspace, id));
			for (const turn of turns) workspace.runCommand(turn);
			const [first = "", second = "", third = ""] = ids;
			workspace.tasks.stopWorkThread("ada", second, "a-turn");
			workspace.tasks.stopWorkThread("ada", first, "a-turn");
			deliverAll(workspace);
			expect(standing(workspace, [third])).toEqual(["running"]);
			expect(workspace.tasks.onComputer()).toEqual([third]);
		});

		it("are given back to by the bot that started them, and by no other", () => {
			const workspace = new Workspace();
			const id = start(workspace);
			workspace.end(beginIn(workspace, id), "");
			expect(standing(workspace, [id])).toEqual(["stalled"]);
			expect(workspace.tasks.retry(DITTO, id, DITTO)).toHaveProperty("refused");
			expect(workspace.tasks.retry("ada", id, DITTO)).toHaveProperty("retried");
			expect(standing(workspace, [id])).toEqual(["pending"]);
		});

		it("read what is written to them once: with the brief, or in the turn at work", () => {
			const workspace = new Workspace();
			const { tasks } = workspace;
			const running = start(workspace);
			const turn = beginIn(workspace, running);
			const write = (task: string) =>
				tasks.instruct("ada", { operation: `to-${task}`, task, text: "Add prices" });
			start(workspace);
			start(workspace);
			const waiting = start(workspace);
			write(running);
			write(waiting);
			const due = workspace.dueToBots().filter(({ kind }) => kind === "instruction");
			expect(due.map(({ task }) => task)).toEqual([running]);
			expect(tasks.instruction(due[0]?.id ?? "", running)).toMatchObject({
				turn: turn.id,
				text: "Add prices",
			});
			workspace.end(turn, "Done");
			expect(write(running)).toHaveProperty("instructed");
			expect(tasks.instruction(due[0]?.id ?? "", running)).toBeUndefined();
			const given = workspace
				.dueToBots()
				.find(({ kind, task }) => kind === "assignment" && task === waiting);
			expect(tasks.assignment(given?.id ?? "", waiting)?.instructions).toMatchObject([
				{ text: "Add prices" },
			]);
			expect(
				tasks.instruct("bo", { operation: "another", task: running, text: "Stop" }),
			).toHaveProperty("refused");
		});

		const shownTo = (workspace: Workspace, bot: string) =>
			workspace.tasks.workThreadViews(bot, () => ({}));
		const newsOf = (workspace: Workspace) =>
			workspace.tasks
				.deliveries()
				.flatMap(({ kind, task }) => (kind === "news" ? [task] : []))
				.sort();

		it("show their bot where they stand, and tell those behind when the line moves", () => {
			const workspace = new Workspace();
			for (let place = 0; place < MAX_WORK_THREADS; place++) start(workspace, "bo");
			const [fourth, fifth] = [start(workspace), start(workspace)];
			expect(shownTo(workspace, "ada")).toMatchObject([
				{ id: fourth, waitsFor: { kind: "place" }, placeInLine: 1, brief: "Compare the plans" },
				{ id: fifth, waitsFor: { kind: "place" }, placeInLine: 2, startedIn: "message" },
			]);
			expect(shownTo(workspace, DITTO)).toEqual([]);
			for (const due of workspace.tasks.deliveries()) {
				if (due.kind === "news") workspace.tasks.delivered(due);
			}
			workspace.tasks.stopWorkThread("ada", fourth, "a-turn");
			expect(newsOf(workspace)).toEqual([fourth, fifth].sort());
			const [stopped, next] = shownTo(workspace, "ada");
			expect(stopped).toMatchObject({ state: "cancelled", endedAt: expect.any(String) });
			expect(next).toMatchObject({ placeInLine: 1 });
		});

		it("show their result and the turn that reports it once accepted, not before", () => {
			const workspace = new Workspace();
			const id = start(workspace);
			const turn = beginIn(workspace, id);
			workspace.tasks.readApp(turn.bot, turn.id, { id: "notion", name: "Notion", logo: "n" });
			workspace.tasks.readApp(turn.bot, turn.id, { id: "notion", name: "Notion", logo: "n" });
			workspace.end(turn, "Acme is the cheapest");
			const [checking] = shownTo(workspace, "ada");
			expect(checking).toMatchObject({ waitsFor: { kind: "check" } });
			expect(checking).not.toHaveProperty("result");
			const [delivered] = workspace.tasks.deliveries().filter(({ kind }) => kind === "result");
			workspace.tasks.accept(id, delivered?.id ?? "", []);
			expect(shownTo(workspace, "ada")).toMatchObject([
				{
					state: "completed",
					reportedIn: delivered?.id,
					result: { text: "Acme is the cheapest", files: [], appsRead: [{ id: "notion" }] },
				},
			]);
		});

		it("keep their result to show however many ended after them", () => {
			const workspace = new Workspace();
			const ids = Array.from({ length: RECENT_WORK_THREADS + 1 }, (_, at) => {
				const id = start(workspace, "ada", { id: `message-${at}`, message: "Compare" });
				workspace.end(beginIn(workspace, id), `Result ${at}`);
				workspace.tasks.accept(id, workspace.tasks.get(id)?.result?.delivery ?? "", []);
				return id;
			});
			expect(shownTo(workspace, "ada").map(({ id, result }) => [id, result?.text])).toEqual(
				ids.map((id, at) => [id, `Result ${at}`]),
			);
		});

		it("tell their bot again what a turn that ended unread held", () => {
			const workspace = new Workspace();
			const { tasks } = workspace;
			const [stalled, finished] = [start(workspace), start(workspace)];
			workspace.end(beginIn(workspace, stalled), "");
			workspace.end(beginIn(workspace, finished), "Acme");
			const told = (id: string) =>
				workspace.dueToBots().filter(({ kind, task }) => kind === "result" && task === id);
			for (const id of [stalled, finished]) {
				deliverAll(workspace);
				const first = workspace.turns("received").find(({ checks }) => checks === id);
				if (!first) throw new Error(`Nothing told of ${id}`);
				tasks.endedUnread("ada", first.id);
				workspace.expectNoChange(() => tasks.endedUnread("ada", first.id));
				const [again] = told(id);
				expect(again?.id).not.toBe(first.id);
				expect(tasks.returned(first.id, id)).toBeUndefined();
				expect(tasks.returned(again?.id ?? "", id)).toBeDefined();
			}
			expect(tasks.get(stalled)?.state).toBe("stalled");
			expect(tasks.get(finished)?.waitsFor).toEqual({ kind: "check" });
		});

		it("say they start again until they work, and which turn told of a failure", () => {
			const workspace = new Workspace();
			const id = start(workspace);
			for (let tries = 0; tries < MAX_RETRIES; tries++) {
				workspace.end(beginIn(workspace, id), "");
				expect(shownTo(workspace, "ada")[0]).toMatchObject({ state: "stalled" });
				workspace.tasks.retry("ada", id, DITTO);
				expect(shownTo(workspace, "ada")[0]).toMatchObject({ startingAgain: true });
			}
			const last = beginIn(workspace, id);
			expect(shownTo(workspace, "ada")[0]).not.toHaveProperty("startingAgain");
			workspace.end(last, "");
			const [failed] = shownTo(workspace, "ada");
			const told = workspace.tasks.deliveries().find(({ kind }) => kind === "result");
			expect(failed).toMatchObject({ state: "failed", reportedIn: told?.id });
			expect(failed).not.toHaveProperty("result");
		});

		it("carry their specialist's task on when the last one is stopped from outside it", () => {
			const workspace = new Workspace();
			workspace.order(DITTO, "ada", asked);
			deliverAll(workspace);
			const [turn] = workspace.turns("received");
			if (!turn) throw new Error("Ada has nothing to do");
			workspace.begin(turn);
			const task = workspace.tasks.ofTurn("ada", turn.id)?.id ?? "";
			const thread = start(workspace, "ada", { id: turn.id, task });
			workspace.end(turn, "A thread is on it");
			expect(standing(workspace, [task])).toEqual(["subtasks"]);
			workspace.tasks.stopWorkThread("ada", thread, "another-turn");
			const told = workspace.dueToBots().filter(({ kind }) => kind === "result");
			expect(told).toHaveLength(1);
			expect(workspace.tasks.returned(told[0]?.id ?? "", thread)).toMatchObject({
				stalled: "stopped",
				within: { task },
			});
		});

		it("keep their specialist's task open for a stall it hasn't read, though the thread began again", () => {
			const workspace = new Workspace();
			const { tasks } = workspace;
			workspace.order(DITTO, "ada", asked);
			deliverAll(workspace);
			const [turn] = workspace.turns("received");
			if (!turn) throw new Error("Ada has nothing to do");
			workspace.begin(turn);
			const task = tasks.ofTurn("ada", turn.id)?.id ?? "";
			const thread = start(workspace, "ada", { id: turn.id, task });
			workspace.end(beginIn(workspace, thread), "");
			deliverAll(workspace);
			const stall = workspace.turns("received").find(({ bot }) => bot === "ada");
			if (!stall) throw new Error("Ada wasn't told of the stall");
			expect(tasks.retry("ada", thread, DITTO)).toHaveProperty("retried");
			workspace.end(turn, "A thread is on it");
			workspace.end(beginIn(workspace, thread), "Done");
			deliverAll(workspace);
			const result = workspace
				.turns("received")
				.find((each) => each.checks === thread && each !== stall);
			if (!result) throw new Error("Ada wasn't told of the result");
			workspace.begin(result);
			workspace.rule(result, true);
			workspace.end(result, "Read it");
			expect(standing(workspace, [task])).toEqual(["subtasks"]);
			workspace.begin(stall);
			expect(standing(workspace, [task])).toEqual(["running"]);
			workspace.end(stall, "Done without it");
			expect(standing(workspace, [task])).toEqual(["check"]);
		});

		it("follow up on every message their results answer, in a turn that reads several", () => {
			const workspace = new Workspace();
			const first = start(workspace, "ada", { id: "one", message: "Compare vendors" });
			const second = start(workspace, "ada", { id: "two", message: "Find a venue" });
			for (const id of [first, second]) workspace.end(beginIn(workspace, id), "Done");
			const [turn = "", joined = ""] = [first, second].map(
				(id) => workspace.tasks.get(id)?.result?.delivery,
			);
			const next = start(workspace, "ada", { id: turn, result: true, joined: [joined] });
			const { message } = workspace.tasks.get(next)?.authority ?? { message: "" };
			expect(message).toContain("Compare vendors");
			expect(message).toContain("Find a venue");
		});

		describe("read together in one turn", () => {
			function twoRead() {
				const workspace = new Workspace();
				const { tasks } = workspace;
				const threads = ["one", "two"].map((id) => {
					const thread = start(workspace, "ada", { id, message: `Compare ${id}` });
					workspace.end(beginIn(workspace, thread), "Done");
					return { thread, delivery: tasks.get(thread)?.result?.delivery ?? "" };
				});
				const [first, second] = threads;
				if (!first || !second) throw new Error("Two threads weren't started");
				tasks.readsTogether(first.delivery, [second.delivery]);
				return { tasks, first, second };
			}

			it("are all barred once the owner cancels one, and the others are sent again", () => {
				const { tasks, first, second } = twoRead();
				expect(tasks.isCancelled("ada", first.delivery)).toBe(false);
				tasks.cancel(second.thread);
				expect(tasks.isCancelled("ada", first.delivery)).toBe(true);
				expect(tasks.actionKeys(second.thread)).toContain(first.delivery);
				expect(tasks.turnsOf(second.thread).get("ada")).toEqual([second.delivery]);

				tasks.endedUnread("ada", second.delivery);
				tasks.endedUnread("ada", first.delivery);
				const again = tasks.get(first.thread)?.result?.delivery ?? "";
				expect(again).not.toBe(first.delivery);
				expect(tasks.returned(again, first.thread)).toMatchObject({ text: "Done" });
				expect(tasks.isCancelled("ada", again)).toBe(false);
			});

			it("tell of a failed one again when the turn that heard of it was stopped", () => {
				const { tasks, first, second } = twoRead();
				let { delivery } = first;
				for (let tries = 0; tries <= MAX_RETURNS; tries++) {
					tasks.giveBack(first.thread, delivery, ["The prices"]);
					if (tasks.get(first.thread)?.state === "failed") break;
					const turn = `again-${tries}`;
					const due = tasks
						.deliveries()
						.find(({ task, kind }) => task === first.thread && kind === "assignment");
					tasks.proposeResult(tasks.get(first.thread)?.bot.id ?? "", {
						operation: turn,
						turn: due?.id ?? "",
						text: "Done",
					});
					delivery = tasks.get(first.thread)?.result?.delivery ?? "";
				}
				tasks.readsTogether(delivery, [second.delivery]);
				tasks.cancel(second.thread);
				tasks.endedUnread("ada", delivery);
				const again = tasks.get(first.thread)?.result?.delivery ?? "";
				expect(again).not.toBe(delivery);
				expect(tasks.returned(again, first.thread)).toMatchObject({ failed: ["The prices"] });
			});

			it("go on in the turn that itself stopped one of them", () => {
				const { tasks, first, second } = twoRead();
				tasks.stopWorkThread("ada", second.thread, first.delivery);
				expect(tasks.isCancelled("ada", first.delivery)).toBe(false);
				expect(tasks.turnsOf(second.thread).get("ada")).toEqual([]);
				expect(tasks.actionKeys(second.thread)).toEqual([second.thread]);
			});
		});

		it.each(["Done", ""])(
			"pass what the owner wrote to a thread on to what follows from it, when it ends with %j",
			(text) => {
				const workspace = new Workspace();
				const { tasks } = workspace;
				const thread = start(workspace, "ada", { id: "one", message: "Email the vendors" });
				const { bot, id } = beginIn(workspace, thread);
				const steered = [{ id: "later", message: "Send no email", at: 0 }];
				if (text) tasks.proposeResult(bot, { operation: id, turn: id, text, steered });
				else tasks.endedWithoutResult(bot, id, { steered });
				const due = tasks.deliveries().find((each) => each.kind === "result");
				expect(tasks.returned(due?.id ?? "", thread)?.steered).toEqual(steered);
				const next = start(workspace, "ada", { id: due?.id ?? "", result: true });
				expect(tasks.get(next)?.authority.message).toBe(
					"Email the vendors\n\nThe owner then said:\nSend no email",
				);
			},
		);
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

	it("says whether work a scheduled run handed on still goes on, and whether it came to nothing", () => {
		const workspace = new Workspace();
		const answer = workspace.order(DITTO, "ada", { id: "run", message: "Compare" });
		if (!("assigned" in answer)) throw new Error(answer.refused);
		const work = () => workspace.tasks.handedOnIn(DITTO, "run");
		const deliverAll = () => {
			for (const delivery of workspace.tasks.deliveries()) workspace.deliver(delivery);
		};
		const stops = () => {
			for (const turn of workspace.turns("received").filter(({ checks }) => !checks)) {
				workspace.begin(turn);
				workspace.end(turn, "");
			}
		};
		expect(work()).toEqual({ going: "handed-on", reports: [] });
		expect(workspace.tasks.handedOnIn(DITTO, "another run")).toEqual({ reports: [] });
		deliverAll();
		stops();
		expect(work()).toMatchObject({ going: "handed-on", failed: "Compare" });
		deliverAll();
		expect(work()).toEqual({ failed: "Compare", reports: [expect.any(String)] });
		workspace.tasks.retry(DITTO, answer.assigned.id, DITTO);
		expect(work()).toMatchObject({ going: "handed-on" });
		expect(work()).not.toHaveProperty("failed");
		workspace.tasks.cancel(answer.assigned.id);
		expect(work()).not.toHaveProperty("going");
		expect(work()).not.toHaveProperty("failed");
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
