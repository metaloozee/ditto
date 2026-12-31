import type { Locator, Page } from "playwright";
import { afterEach, describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Queued, Turn } from "../../src/bot-rpc.ts";
import type {
	ActionApproval,
	DelegatedTask,
	InstructionOrder,
	GatedOutcome,
	OrderingTurn,
	ShellJob,
	TaskView,
	WorkThreadOrder,
} from "../../src/workspace-rpc.ts";
import { WORK_THREAD_NAME } from "../../src/workspace-rpc.ts";
import type { ComposioPlan, ComposioRequest } from "../auth/fake-composio.ts";
import type { ModelReply } from "../auth/fake-model.ts";
import { newVisitorContext, open } from "../auth/visitor.ts";
import {
	appAccess,
	composio,
	connected,
	expireAccess,
	plan,
	reconnect,
	reconnectRequests,
} from "../workspace/connect-app.ts";
import { fenced } from "../workspace/fence.ts";
import { at, computer, computerStatus, reachDeadline, start, stop } from "./computer.ts";
import {
	addSpecialist,
	botPath,
	botStored,
	connectKey,
	deleteBot,
	evictBot,
	openCodePair,
	owner,
	post,
} from "./owner.ts";
import {
	releaseWorkersAiTurn,
	replyToNextTurnOf as replyToBot,
	replyToNextWorkersAiTurn,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
	workersAiConversations,
	workersAiRequests,
} from "./workers-ai.ts";

type Owner = Awaited<ReturnType<typeof owner>>;

const poll = <T>(read: () => Promise<T>) => expect.poll(read, { timeout: 20_000 });

async function setUp() {
	const signedIn = await owner();
	onTestFinished(() => retireWorkersAiAccount(signedIn.accountId));
	await scopeWorkersAiAccount(signedIn.accountId);
	await useIncluded(signedIn.context);
	return signedIn;
}

const replies = ({ accountId }: Owner, bot: string, reply: ModelReply) =>
	replyToBot(bot, reply, accountId);

const says = (signedIn: Owner, bot: string, text: string, hold = false) =>
	replies(signedIn, bot, { deltas: [text], hold });

const calls = (signedIn: Owner, bot: string, name: string, sent: Record<string, unknown>) =>
	replies(signedIn, bot, { calls: [{ name, arguments: sent }] });

const works = (signedIn: Owner, text: string, hold = false) =>
	says(signedIn, WORK_THREAD_NAME, text, hold);

const reviewerIsUnsure = ({ accountId }: Owner) =>
	replyToNextWorkersAiTurn({
		deltas: ["I'm not sure."],
		match: "You review one action",
		account: accountId,
	});

const finding = (quote: string) => ({ findings: [{ criterion: 1, met: true, quote }] });

async function call<T>({ context, workspaceId }: Owner, name: string, args: unknown[]): Promise<T> {
	const response = await context.request.post(at(workspaceId, "/__test/call"), {
		data: { call: name, args },
	});
	expect(response.status(), await response.text()).toBe(200);
	return ((await response.json()) as { answer: T }).answer;
}

const OWNER_TURN: OrderingTurn = {
	id: "turn-of-the-owner",
	message: "Compare vendors in a thread",
};

const starts = (signedIn: Owner, bot: string, title: string, turn: OrderingTurn = OWNER_TURN) => {
	const order: WorkThreadOrder = { operation: title, title, brief: `Please: ${title}` };
	return call<{ assigned?: DelegatedTask; refused?: string }>(signedIn, "startWorkThread", [
		bot,
		order,
		turn,
	]);
};

async function started(...sent: Parameters<typeof starts>) {
	const { assigned, refused } = await starts(...sent);
	if (!assigned) throw new Error(refused);
	return assigned;
}

async function threads({ context, workspaceId }: Owner) {
	const response = await context.request.get(
		at(workspaceId, "/__test/computer/stored?prefix=task:"),
	);
	return Object.values((await response.json()) as Record<string, DelegatedTask>)
		.filter(({ workThread }) => workThread)
		.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

const standing = async (signedIn: Owner) =>
	(await threads(signedIn)).map(({ state, waitsFor }) => waitsFor?.kind ?? state);

async function late({ context, workspaceId }: Owner, thread: string) {
	const response = await context.request.get(at(workspaceId, `/__test/late/${thread}`));
	return (await response.json()) as Record<string, unknown>;
}

const byStart = (stored: Record<string, unknown>) =>
	Object.entries(stored)
		.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
		.sort((a, b) => a.startedAt.localeCompare(b.startedAt));

const threadTurns = async (signedIn: Owner, thread: string) =>
	byStart(await late(signedIn, thread));

const turns = async (signedIn: Owner, bot: string) =>
	byStart(await botStored(signedIn.context, signedIn.workspaceId, bot));

const replied = async (signedIn: Owner, bot: string) =>
	(await turns(signedIn, bot)).map(({ status, reply }) => [status, reply]);

const running = (signedIn: Owner, thread: DelegatedTask) =>
	poll(async () => (await threadTurns(signedIn, thread.bot.id)).at(-1)?.status).toBe("running");

async function askedOf({ accountId }: Owner, bot: string) {
	const said = await workersAiConversations(accountId);
	const requests = await workersAiRequests(accountId);
	return requests.flatMap((request, index) => {
		const isBots = said[index]?.some(
			({ role, text }) => role === "system" && text.startsWith(`You are ${bot},`),
		);
		return isBots ? [{ ...request, said: said[index] ?? [] }] : [];
	});
}

async function taskViews({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/tasks"));
	return ((await response.json()) as { tasks: TaskView[] }).tasks;
}

async function team({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/bots"));
	return ((await response.json()) as { bots: { name: string }[] }).bots.map(({ name }) => name);
}

async function approvals({ context, workspaceId }: Owner) {
	const read = await context.request.get(at(workspaceId, "/approvals"));
	return ((await read.json()) as { approvals: ActionApproval[] }).approvals;
}

async function decide(
	{ context, workspaceId }: Owner,
	asked: ActionApproval,
	decision = "approve",
) {
	const answer = await context.request.post(at(workspaceId, `/approvals/${asked.id}`), {
		data: { decision, digest: asked.digest },
	});
	expect(answer.status()).toBe(200);
}

const comesTo = (signedIn: Owner, { bot }: DelegatedTask, status: Turn["status"]) =>
	poll(async () => (await threadTurns(signedIn, bot.id)).map((turn) => turn.status)).toEqual([
		status,
	]);

async function held(signedIn: Owner, title: string, bot = signedIn.botId) {
	await works(signedIn, `${title}.`, true);
	const thread = await started(signedIn, bot, title);
	await running(signedIn, thread);
	const [turn] = await threadTurns(signedIn, thread.bot.id);
	return { thread, turn: turn?.id ?? "" };
}

const stops = ({ botId, ...signedIn }: Owner, { id }: DelegatedTask) =>
	call(signedIn as Owner, "stopWorkThread", [botId, id, "turn-that-stops"]);

describe("a work thread (#193)", () => {
	it("works while its bot goes on answering, which then checks and reports the result", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId, accountId } = signedIn;
		await calls(signedIn, "Ditto", "start_work_thread", {
			title: "Compare vendors",
			brief: "Compare Acme and Bolt.",
			criteria: ["Names the cheapest"],
		});
		await says(signedIn, "Ditto", "It's under way.");
		await works(signedIn, "Acme is the cheapest.", true);
		expect((await post(context, workspaceId, botId, "Compare vendors in a thread")).status).toBe(
			200,
		);
		await poll(() => standing(signedIn)).toEqual(["running"]);

		await says(signedIn, "Ditto", "It's Monday.");
		expect((await post(context, workspaceId, botId, "What day is it?")).status).toBe(200);
		expect(await replied(signedIn, botId)).toEqual([
			["completed", "It's under way."],
			["completed", "It's Monday."],
		]);

		const [thread] = await threads(signedIn);
		expect(await team(signedIn)).toEqual(["Ditto"]);
		expect(await taskViews(signedIn)).toEqual([]);
		const [asked] = await askedOf(signedIn, WORK_THREAD_NAME);
		expect([...(asked?.tools ?? [])].sort()).toEqual([
			"current_time",
			"history_search",
			"missing_app",
			"open_page",
			"open_pull_request",
			"propose_result",
			"publish_file",
			"shell",
			"use_screen",
		]);
		const read = asked?.said.map(({ text }) => text).join("\n");
		expect(read).toContain("Compare Acme and Bolt.");
		expect(read).not.toContain("What day is it?");

		await calls(signedIn, "Ditto", "check_result", {
			accept: true,
			...finding("Acme is the cheapest"),
		});
		await says(signedIn, "Ditto", "Acme is cheapest.");
		await releaseWorkersAiTurn(accountId);
		await poll(() => standing(signedIn)).toEqual(["completed"]);
		await poll(async () => (await replied(signedIn, botId)).slice(2)).toEqual([
			["completed", "Acme is cheapest."],
		]);
		expect((await threadTurns(signedIn, thread?.bot.id ?? "")).map(({ status }) => status)).toEqual(
			["completed"],
		);
	}, 60_000);

	it.each(["Ditto", "Writer"])(
		"is %s's when the owner asks that bot for longer work",
		async (name) => {
			const signedIn = await setUp();
			const { context, workspaceId, botId } = signedIn;
			const writer = await addSpecialist(context, workspaceId, "Writer");
			const asked = name === "Writer" ? writer : botId;
			await says(signedIn, name, "It's Monday.");
			await post(context, workspaceId, asked, "What day is it?");
			expect(await threads(signedIn)).toEqual([]);

			await calls(signedIn, name, "start_work_thread", { title: "Prices", brief: "Find prices." });
			await says(signedIn, name, "It's under way.");
			await works(signedIn, "Acme asks 40 USD.", true);
			await post(context, workspaceId, asked, "Compare what ten vendors ask");
			expect((await threads(signedIn)).map(({ requester }) => requester.id)).toEqual([asked]);
			expect((await team(signedIn)).sort()).toEqual(["Ditto", "Writer"]);
			const [told] = await askedOf(signedIn, name);
			expect(told?.said.find(({ role }) => role === "system")?.text).toContain("start_work_thread");
			expect(told?.tools).toContain("start_work_thread");
		},
	);

	it("can be a specialist's, within its own task, and starts no work thread itself", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId, accountId } = signedIn;
		const writer = await addSpecialist(context, workspaceId, "Writer");
		await calls(signedIn, "Writer", "start_work_thread", {
			title: "Find prices",
			brief: "Prices.",
		});
		await says(signedIn, "Writer", "A thread is on it.");
		await works(signedIn, "Acme asks 40 USD.", true);
		await call(signedIn, "assign", [
			botId,
			{ operation: "note", bot: "Writer", title: "Write a note", brief: "Write it." },
			OWNER_TURN,
		]);
		await poll(() => standing(signedIn)).toEqual(["running"]);
		const [thread] = await threads(signedIn);
		expect(thread?.requester).toMatchObject({ id: writer });
		const [turn] = await threadTurns(signedIn, thread?.bot.id ?? "");
		const own = { id: turn?.id ?? "", task: thread?.id ?? "" };
		expect(await starts(signedIn, thread?.bot.id ?? "", "Another", own)).toHaveProperty("refused");
		expect(await taskViews(signedIn)).toMatchObject([{ title: "Write a note", subtasks: [] }]);

		await calls(signedIn, "Writer", "check_result", { accept: true, ...finding("40 USD") });
		await says(signedIn, "Writer", "The note: Acme asks 40 USD.");
		await says(signedIn, "Ditto", "Here is the note.");
		await releaseWorkersAiTurn(accountId);
		await poll(async () => (await replied(signedIn, botId)).at(-1)).toEqual([
			"completed",
			"Here is the note.",
		]);
		expect((await turns(signedIn, botId)).at(-1)?.message).toBe("The note: Acme asks 40 USD.");
	}, 60_000);

	it("answers on its bot's own model", async () => {
		const signedIn = await owner();
		const { context, workspaceId } = signedIn;
		await connectKey(context, "deepseek-v4.1-flash");
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const override = await openCodePair(context, "glm-5.3-flash");
		const pinned = await context.request.put(`${botPath(workspaceId, writer)}/model`, {
			data: { override },
		});
		expect(pinned.status()).toBe(204);
		const thread = await started(signedIn, writer, "Find prices");
		await poll(async () => (await threadTurns(signedIn, thread.bot.id))[0]?.pair).toMatchObject({
			model: "glm-5.3-flash",
		});
	});

	it("waits as the fourth, and starts when a place is free or is stopped before", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId, accountId } = signedIn;
		const writer = await addSpecialist(context, workspaceId, "Writer");
		for (const text of ["One.", "Two.", "Three."]) await works(signedIn, text, true);
		await works(signedIn, "Five.", true);
		const ids: DelegatedTask[] = [];
		for (const [bot, title] of [
			[botId, "One"],
			[botId, "Two"],
			[writer, "Three"],
			[writer, "Four"],
			[botId, "Five"],
		] as const) {
			ids.push(await started(signedIn, bot, title));
		}
		await poll(() => standing(signedIn)).toEqual([
			"running",
			"running",
			"running",
			"place",
			"place",
		]);
		const [first, , , fourth, fifth] = ids;
		expect(await threadTurns(signedIn, fourth?.bot.id ?? "")).toEqual([]);

		await calls(signedIn, "Writer", "stop_work_thread", { task: fourth?.id });
		await calls(signedIn, "Writer", "stop_work_thread", { task: first?.id });
		await says(signedIn, "Writer", "Stopped.");
		await post(context, workspaceId, writer, "Stop the fourth one");
		expect(await standing(signedIn)).toEqual([
			"running",
			"running",
			"running",
			"cancelled",
			"place",
		]);
		await calls(signedIn, "Ditto", "stop_work_thread", { task: first?.id });
		await says(signedIn, "Ditto", "Stopped the first.");
		await post(context, workspaceId, botId, "Stop the first one");
		if (!first || !fifth) throw new Error("No threads");
		await poll(async () =>
			(await threadTurns(signedIn, first.bot.id)).map(({ status }) => status),
		).toEqual(["stopped"]);
		await running(signedIn, fifth);
		expect((await askedOf(signedIn, WORK_THREAD_NAME)).length).toBe(4);
		await releaseWorkersAiTurn(accountId);
	}, 60_000);

	it("reads what its bot adds at its next step, once", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId, accountId } = signedIn;
		await replies(signedIn, WORK_THREAD_NAME, {
			deltas: ["Looking."],
			calls: [{ name: "current_time" }],
			hold: true,
		});
		await works(signedIn, " With prices.");
		await works(signedIn, " In euros.");
		const thread = await started(signedIn, botId, "Compare vendors");
		await running(signedIn, thread);
		await calls(signedIn, "Ditto", "message_work_thread", { task: thread.id, text: "Add prices." });
		await says(signedIn, "Ditto", "Told it.");
		await post(context, workspaceId, botId, "Tell it to add prices");
		const order: InstructionOrder = { operation: "again", task: thread.id, text: "In euros." };
		for (let sent = 0; sent < 2; sent++) await call(signedIn, "messageWorkThread", [botId, order]);
		await poll(async () =>
			Object.keys(await late(signedIn, thread.bot.id)).filter((key) =>
				key.startsWith("instruction:"),
			),
		).toHaveLength(2);

		await says(signedIn, "Ditto", "Prices are in.");
		await releaseWorkersAiTurn(accountId);
		await poll(async () => (await threadTurns(signedIn, thread.bot.id))[0]?.status).toBe(
			"completed",
		);
		const asked = await askedOf(signedIn, WORK_THREAD_NAME);
		expect(asked).toHaveLength(3);
		const count = (index: number, words: string) =>
			asked[index]?.said.filter(({ text }) => text.includes(words)).length;
		expect([0, 1, 2].map((index) => count(index, "Add prices."))).toEqual([0, 1, 1]);
		expect(count(2, "In euros.")).toBe(1);
		const [turn] = await threadTurns(signedIn, thread.bot.id);
		expect(turn).toMatchObject({ reply: " With prices. In euros." });
		expect(turn).not.toHaveProperty("steered");
		expect(turn?.instructed?.map(({ message }) => message)).toEqual(["Add prices.", "In euros."]);
	}, 60_000);

	it("ends when the owner cancels its task", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId, accountId } = signedIn;
		await works(signedIn, "Working.", true);
		const thread = await started(signedIn, botId, "Compare vendors");
		await running(signedIn, thread);
		const cancelled = await context.request.post(at(workspaceId, `/tasks/${thread.id}/cancel`));
		expect(cancelled.status()).toBe(200);
		await poll(async () => (await threadTurns(signedIn, thread.bot.id))[0]?.status).toBe("stopped");
		await releaseWorkersAiTurn(accountId);
		expect(await turns(signedIn, botId)).toEqual([]);
	});

	it("is known to its bot as stopped once the owner stops it, which starts no turn", async () => {
		const signedIn = await setUp();
		const { context, botId, accountId } = signedIn;
		const said = "This work was stopped before it was done:";
		const turnOf = (id: string, message: string) => ({ id, message });
		await works(signedIn, "Working.", true);
		const byOwner = await started(signedIn, botId, "One", turnOf("turn-1", "Look into whales."));
		await running(signedIn, byOwner);
		const byBot = await started(signedIn, botId, "Two", turnOf("turn-2", "Look into tea."));
		await call(signedIn, "stopWorkThread", [botId, byBot.id, "a-turn"]);
		const stopped = await context.request.post(
			at(signedIn.workspaceId, `/work-threads/${byOwner.id}/stop`),
		);
		expect(stopped.status()).toBe(200);
		await poll(async () => (await threadTurns(signedIn, byOwner.bot.id))[0]?.status).toBe(
			"stopped",
		);
		await releaseWorkersAiTurn(accountId);
		expect(await turns(signedIn, botId)).toEqual([]);

		const notesAfter = async (message: string) => {
			await says(signedIn, "Ditto", "Noted.");
			await post(context, signedIn.workspaceId, botId, message);
			const asked = (await askedOf(signedIn, "Ditto")).at(-1)?.said ?? [];
			return asked.flatMap(({ text }) => (text.includes(said) ? [text] : []));
		};
		const notes = await notesAfter("Good morning.");
		expect(notes).toHaveLength(1);
		expect(notes[0]).toContain(byOwner.id);
		expect(notes[0]).toContain("Look into whales.");
		expect(notes[0]).not.toContain(byBot.id);
		expect(await notesAfter("Good evening.")).toEqual(notes);
	}, 60_000);

	it("carries on after evictions, and its result is told once", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		await works(signedIn, "Half of it.", true);
		const thread = await started(signedIn, botId, "Compare vendors");
		await running(signedIn, thread);
		await works(signedIn, "All of it.");
		await says(signedIn, "Ditto", "It's done.");
		const evicted = await context.request.post(at(workspaceId, `/__test/late/${thread.bot.id}`), {
			data: { evict: true },
		});
		expect(evicted.status()).toBe(204);
		await context.request.post(at(workspaceId, "/__test/evict"));
		await evictBot(context, workspaceId, botId);
		await poll(async () => (await replied(signedIn, botId)).at(-1)).toEqual([
			"completed",
			"It's done.",
		]);
		expect(await turns(signedIn, botId)).toHaveLength(1);
		expect(await threadTurns(signedIn, thread.bot.id)).toHaveLength(1);
	}, 60_000);

	it("is reported once when it ends with nothing, and its bot can start it again", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const writer = await addSpecialist(context, workspaceId, "Writer");
		await works(signedIn, "");
		const thread = await started(signedIn, writer, "Compare vendors");
		await calls(signedIn, "Writer", "retry_task", { task: thread.id });
		await says(signedIn, "Writer", "Trying again.");
		await works(signedIn, "Acme.", true);
		await poll(() => replied(signedIn, writer)).toEqual([["completed", "Trying again."]]);
		await poll(() => standing(signedIn)).toEqual(["running"]);
		await says(signedIn, "Writer", "It's Acme.");
		await releaseWorkersAiTurn(accountId);
		await poll(() => replied(signedIn, writer)).toEqual([
			["completed", "Trying again."],
			["completed", "It's Acme."],
		]);
	}, 60_000);

	it("shares one turn with the others that finished while their bot was busy", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId, accountId } = signedIn;
		await says(signedIn, "Ditto", "Busy.", true);
		const busy = post(context, workspaceId, botId, "Plan my day");
		await poll(async () => (await turns(signedIn, botId)).length).toBe(1);
		for (let thread = 0; thread < 2; thread++) await works(signedIn, "They answer mail.");
		const [acme, bolt] = [
			await started(signedIn, botId, "Look at Acme"),
			await started(signedIn, botId, "Look at Bolt"),
		];
		await poll(() => standing(signedIn)).toEqual(["check", "check"]);
		await poll(async () => {
			const { inbox } = await botStored(context, workspaceId, botId);
			return (inbox as unknown[] | undefined)?.length;
		}).toBe(2);
		await replies(signedIn, "Ditto", {
			calls: [acme, bolt].map(({ id }) => ({
				name: "check_result",
				id: `check-${id}`,
				arguments: { task: id, accept: true, ...finding("They answer mail") },
			})),
		});
		await says(signedIn, "Ditto", "Both are done.");
		await releaseWorkersAiTurn(accountId);
		await busy;
		await poll(() => standing(signedIn)).toEqual(["completed", "completed"]);
		await poll(() => replied(signedIn, botId)).toEqual([
			["completed", "Busy."],
			["completed", "Both are done."],
		]);
	}, 60_000);

	it("is told again when the turn that heard of it was stopped for another thread", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId, accountId } = signedIn;
		await says(signedIn, "Ditto", "Busy.", true);
		const busy = post(context, workspaceId, botId, "Plan my day");
		await poll(async () => (await turns(signedIn, botId)).length).toBe(1);
		const inbox = async () => (await botStored(context, workspaceId, botId)).inbox;
		await works(signedIn, "They answer mail.");
		const finished = await started(signedIn, botId, "Look at Acme");
		await poll(inbox).toHaveLength(1);
		await works(signedIn, "");
		const quiet = await started(signedIn, botId, "Look at Bolt");
		await poll(inbox).toHaveLength(2);

		await says(signedIn, "Ditto", "Reading both.", true);
		await releaseWorkersAiTurn(accountId);
		await busy;
		await poll(async () => (await turns(signedIn, botId)).at(-1)).toMatchObject({
			status: "running",
			joined: [{ task: quiet.id }],
		});
		await says(signedIn, "Ditto", "Bolt's thread stopped.");
		const cancelled = await context.request.post(at(workspaceId, `/tasks/${finished.id}/cancel`));
		expect(cancelled.status()).toBe(200);
		await poll(async () => (await replied(signedIn, botId)).at(-1)).toEqual([
			"completed",
			"Bolt's thread stopped.",
		]);
		expect((await turns(signedIn, botId)).at(-1)?.result).toMatchObject({ task: quiet.id });
		expect(await standing(signedIn)).toEqual(["cancelled", "stalled"]);
	}, 60_000);

	it("stops the turn that reads its result with another's once the owner cancels it", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId, accountId } = signedIn;
		await says(signedIn, "Ditto", "Busy.", true);
		const busy = post(context, workspaceId, botId, "Plan my day");
		await poll(async () => (await turns(signedIn, botId)).length).toBe(1);
		const inbox = async () => (await botStored(context, workspaceId, botId)).inbox;
		await works(signedIn, "They answer mail.");
		const kept = await started(signedIn, botId, "Look at Acme");
		await poll(inbox).toHaveLength(1);
		await works(signedIn, "They sell shoes.");
		const dropped = await started(signedIn, botId, "Look at Bolt");
		await poll(inbox).toHaveLength(2);

		await says(signedIn, "Ditto", "Reading both.", true);
		await releaseWorkersAiTurn(accountId);
		await busy;
		await poll(async () => (await turns(signedIn, botId)).at(-1)).toMatchObject({
			status: "running",
			joined: [{ task: dropped.id }],
		});
		const { id: both } = (await turns(signedIn, botId)).at(-1) ?? {};
		await says(signedIn, "Ditto", "Only Acme, then.");
		const cancelled = await context.request.post(at(workspaceId, `/tasks/${dropped.id}/cancel`));
		expect(cancelled.status()).toBe(200);
		await poll(async () => (await replied(signedIn, botId)).at(-1)).toEqual([
			"completed",
			"Only Acme, then.",
		]);
		const all = await turns(signedIn, botId);
		expect(all.find(({ id }) => id === both)?.status).toBe("stopped");
		expect(all.at(-1)?.result).toMatchObject({ task: kept.id });
		expect(all.at(-1)).not.toHaveProperty("joined");
	}, 60_000);

	it("ends with its bot, and leaves nothing of what it said", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const writer = await addSpecialist(context, workspaceId, "Writer");
		await works(signedIn, "Working.", true);
		const thread = await started(signedIn, writer, "Compare vendors");
		await running(signedIn, thread);
		expect((await deleteBot(context, workspaceId, writer, [thread.id])).status).toBe(200);
		await poll(() => late(signedIn, thread.bot.id)).toEqual({
			error: "This bot was deleted. Its storage holds: erased",
		});
		await releaseWorkersAiTurn(accountId);
		await poll(() => threads(signedIn)).toEqual([]);
		expect(await starts(signedIn, writer, "Another")).toHaveProperty("refused");
	}, 60_000);
});

describe("a work thread that uses its bot's apps (#210)", () => {
	const READ = "GITHUB_GET_AN_ISSUE";
	const COMMENT = "GITHUB_CREATE_AN_ISSUE_COMMENT";
	const WEB = { owner: "acme", repo: "web" };
	const FIXED = { ...WEB, issue_number: 482, body: "This is fixed in #491." };
	const SENT_ONCE = [{ tool_slug: COMMENT, arguments: FIXED }];
	const TITLE = "Tell people";

	type Connected = Awaited<ReturnType<typeof withGitHub>>;

	afterEach(() => plan({}));

	const answering = (answers: ComposioPlan["answers"]) =>
		plan({ repositories: { "acme/web": 1 }, answers });

	async function withGitHub() {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		const connection = await connected(context, { who: "ada" });
		const access = appAccess(context, workspaceId);
		const allow = async (bot: string) => {
			expect(await access.turn(connection, bot, true)).toBe(204);
			expect(await access.choose(connection, bot, "acme/web")).toBe(204);
		};
		await answering({});
		await allow(botId);
		return { ...signedIn, connection, access, allow };
	}

	const uses = (signedIn: Owner, bot: string, action: string, args: Record<string, unknown>) =>
		calls(signedIn, bot, "run_app_action", { app: "github", action, arguments: args });

	const reads = (signedIn: Owner) =>
		uses(signedIn, WORK_THREAD_NAME, READ, { ...WEB, issue_number: 482 });

	const changes = (signedIn: Owner, bot = WORK_THREAD_NAME) => uses(signedIn, bot, COMMENT, FIXED);

	async function comments() {
		const all = (await (await composio("requests")).json()) as ComposioRequest[];
		const executed = all.filter(({ path }) => path.endsWith("/execute")).map(({ body }) => body);
		return executed.filter((body) => JSON.stringify(body).includes(COMMENT));
	}

	async function counting() {
		const before = (await comments()).length;
		return async () => (await comments()).slice(before);
	}

	const tries = (signedIn: Owner, bot: string, turn: string, action = READ, args = {}) =>
		call<Record<string, unknown>>(signedIn, "runAppAction", [
			bot,
			turn,
			{ app: "github", action, args: { ...WEB, issue_number: 482, ...args } },
			crypto.randomUUID(),
			{ hasReadApp: false },
		]);

	const statuses = async (signedIn: Owner) =>
		(await approvals(signedIn)).map(({ status }) => status);

	async function asks(signedIn: Owner, bot = signedIn.botId) {
		await changes(signedIn);
		const thread = await started(signedIn, bot, TITLE);
		await comesTo(signedIn, thread, "paused");
		const asked = (await approvals(signedIn)).find((each) => each.bot === thread.bot.id);
		if (asked?.status !== "pending") throw new Error("The thread asked for nothing");
		return { thread, asked };
	}

	async function allowedInLine() {
		const signedIn = await withGitHub();
		const { thread, asked } = await asks(signedIn);
		const { thread: other } = await held(signedIn, "One");
		for (const title of ["Two", "Three"]) await held(signedIn, title);
		await decide(signedIn, asked);
		expect(await standing(signedIn)).toEqual(["place", "running", "running", "running"]);
		return { signedIn, thread, other };
	}

	async function alwaysAllowed(signedIn: Connected) {
		await tries(signedIn, signedIn.botId, "an-earlier-turn", COMMENT, FIXED);
		const [asked] = await approvals(signedIn);
		if (!asked) throw new Error("Nothing asks to be always allowed");
		await decide(signedIn, asked, "always");
	}

	const askers = async (signedIn: Owner) =>
		(await approvals(signedIn)).flatMap(({ bot, status }) => (status === "pending" ? [bot] : []));

	it("reads what its bot may read, and its bot's turn then counts as having read it", async () => {
		const signedIn = await withGitHub();
		const { botId } = signedIn;
		await alwaysAllowed(signedIn);
		const requests = await counting();
		await answering({ [READ]: [{ data: { number: 482, title: "ISSUEMARKER" } }] });
		await reads(signedIn);
		await works(signedIn, "It's a login bug.");
		await changes(signedIn, "Ditto");
		await reviewerIsUnsure(signedIn);
		const thread = await started(signedIn, botId, TITLE);
		await poll(() => askers(signedIn)).toEqual([botId]);
		const [turn] = await threadTurns(signedIn, thread.bot.id);
		expect(turn).toMatchObject({ status: "completed", appsRead: ["GitHub (ada)"] });
		const said = (await askedOf(signedIn, WORK_THREAD_NAME)).at(-1)?.said;
		expect(JSON.stringify(said)).toContain("ISSUEMARKER");
		expect((await turns(signedIn, botId))[0]?.appsRead).toEqual(["GitHub (ada)"]);
		expect(await requests()).toEqual([]);
	}, 60_000);

	it("has no app its bot doesn't have, and loses one with its bot", async () => {
		const signedIn = await withGitHub();
		const { context, workspaceId, access, connection, botId } = signedIn;
		const writer = await addSpecialist(context, workspaceId, "Writer");
		await works(signedIn, "Writing.", true);
		const without = await started(signedIn, writer, "Write");
		await running(signedIn, without);
		expect(await tries(signedIn, without.bot.id, "any")).toEqual({ refused: "no-such-app" });

		const { thread, turn } = await held(signedIn, "Read");
		await answering({ [READ]: [{ data: { number: 482 } }] });
		expect(await tries(signedIn, thread.bot.id, turn)).toHaveProperty("part");
		expect(await access.choose(connection, botId, "acme/web", false)).toBe(204);
		expect(await tries(signedIn, thread.bot.id, turn)).toEqual({ refused: "not-chosen" });
		expect(await access.turn(connection, botId, false)).toBe(204);
		expect(await tries(signedIn, thread.bot.id, turn)).toEqual({ refused: "no-such-app" });
	}, 60_000);

	it("asks for a change on the Desk under its bot's name, and makes it once", async () => {
		const signedIn = await withGitHub();
		const requests = await counting();
		const { thread } = await asks(signedIn);
		expect(await requests()).toEqual([]);
		await changes(signedIn);
		await works(signedIn, "I told them.");
		await says(signedIn, "Ditto", "They know.");
		const page = await signedIn.context.newPage();
		await open(page, "/");
		await page.getByRole("button", { name: "Desk, 1 request waiting" }).click();
		const entry = page.getByRole("listitem", { name: `Ditto, for “${TITLE}”` });
		await entry.getByText(FIXED.body).waitFor();
		await entry.getByRole("button", { name: "Allow once" }).click();
		await comesTo(signedIn, thread, "completed");
		expect(await requests()).toEqual(SENT_ONCE);
	}, 60_000);

	it("shares its approval with no other thread, nor with its bot", async () => {
		const signedIn = await withGitHub();
		const requests = await counting();
		const other = await held(signedIn, "Another");
		const { asked, thread } = await asks(signedIn);
		await works(signedIn, "Thinking.", true);
		await decide(signedIn, asked);
		await comesTo(signedIn, thread, "running");
		for (const [bot, turn] of [
			[other.thread.bot.id, other.turn],
			[signedIn.botId, "turn-of-ditto"],
		] as const) {
			expect(await tries(signedIn, bot, turn, COMMENT, FIXED)).toMatchObject({
				gated: { refused: "needs-approval" },
			});
		}
		expect(await requests()).toEqual([]);
	}, 60_000);

	it("counts as having read what its bot read before it wrote to the thread", async () => {
		const signedIn = await withGitHub();
		await alwaysAllowed(signedIn);
		const requests = await counting();
		await replies(signedIn, WORK_THREAD_NAME, { calls: [{ name: "current_time" }], hold: true });
		await changes(signedIn);
		await reviewerIsUnsure(signedIn);
		const thread = await started(signedIn, signedIn.botId, TITLE);
		await running(signedIn, thread);
		const order: InstructionOrder = {
			operation: "tell",
			task: thread.id,
			text: "Tell them on 482.",
			appsRead: ["Gmail (ada)"],
		};
		await call(signedIn, "messageWorkThread", [signedIn.botId, order]);
		await releaseWorkersAiTurn(signedIn.accountId);
		await poll(() => askers(signedIn)).toEqual([thread.bot.id]);
		expect((await threadTurns(signedIn, thread.bot.id))[0]?.appsRead).toEqual(["Gmail (ada)"]);
		expect(await requests()).toEqual([]);
	}, 60_000);

	it("waits for the owner when a change's answer was lost, and tries again once", async () => {
		const signedIn = await withGitHub();
		const { context } = signedIn;
		const requests = await counting();
		await answering({ [COMMENT]: [{ drops: true }] });
		const { thread, asked } = await asks(signedIn);
		await changes(signedIn);
		await decide(signedIn, asked);
		await poll(() => standing(signedIn)).toEqual(["uncertain"]);
		await comesTo(signedIn, thread, "paused");
		const page = await context.newPage();
		await open(page, "/");
		await page.getByRole("button", { name: "Desk, 1 request waiting" }).click();
		await page.getByRole("listitem", { name: `Ditto, for “${TITLE}”` }).waitFor();

		await changes(signedIn);
		await works(signedIn, "I told them.");
		await says(signedIn, "Ditto", "They know.");
		await page
			.getByRole("list", { name: "Requests" })
			.getByRole("button", { name: `Open thread “${TITLE}”` })
			.click();
		await page
			.getByRole("region", { name: `Thread: ${TITLE}` })
			.getByRole("button", { name: "Try once more" })
			.click();
		await comesTo(signedIn, thread, "completed");
		expect(await requests()).toEqual([...SENT_ONCE, ...SENT_ONCE]);
	}, 60_000);

	it("keeps a change whose answer was lost on its page once it is stopped", async () => {
		const signedIn = await withGitHub();
		await answering({ [COMMENT]: [{ drops: true }] });
		const { thread, asked } = await asks(signedIn);
		await changes(signedIn);
		await decide(signedIn, asked);
		await poll(() => standing(signedIn)).toEqual(["uncertain"]);
		await comesTo(signedIn, thread, "paused");
		await stops(signedIn, thread);
		await poll(() => standing(signedIn)).toEqual(["cancelled"]);
		const page = await signedIn.context.newPage();
		await open(page, `/?workThread=${thread.id}`);
		const opened = page.getByRole("region", { name: `Thread: ${TITLE}` });
		await opened.getByText("Nobody answered in time, so it wasn’t tried again").waitFor();
		expect(await opened.getByRole("button", { name: "Try once more" }).count()).toBe(0);
		await page.getByRole("button", { name: "Desk, Nothing waiting" }).waitFor();
	}, 60_000);

	it("goes on after the owner signs in to the app again", async () => {
		const signedIn = await withGitHub();
		const { context, workspaceId, accountId } = signedIn;
		await expireAccess(accountId);
		await reads(signedIn);
		const thread = await started(signedIn, signedIn.botId, TITLE);
		await poll(() => standing(signedIn)).toEqual(["reconnect"]);
		await comesTo(signedIn, thread, "paused");
		await works(signedIn, "It's a login bug.");
		await says(signedIn, "Ditto", "A login bug.");
		const [request] = await reconnectRequests(context, workspaceId);
		const landed = await reconnect(context, request?.id ?? "", { cancel: true });
		const page = await context.newPage();
		await open(page, `${landed.pathname}${landed.search}`);
		await page.getByText("You aren’t signed in again yet").waitFor();
		const opened = page.getByRole("region", { name: `Thread: ${TITLE}` });
		await opened.getByRole("button", { name: "Reconnect" }).waitFor();
		expect(new URL(page.url()).search).toBe(`?workThread=${thread.id}`);
		await reconnect(context, request?.id ?? "", { who: "ada" });
		await opened.getByText("GitHub is reconnected").waitFor();
		await comesTo(signedIn, thread, "completed");
	}, 60_000);

	it("goes on once when its place comes back, after a lost answer and evictions", async () => {
		const { signedIn, thread, other } = await allowedInLine();
		const { context, workspaceId } = signedIn;
		const requests = await counting();
		await changes(signedIn);
		await works(signedIn, "I told them.");
		await says(signedIn, "Ditto", "They know.");
		const lateThread = at(workspaceId, `/__test/late/${thread.bot.id}`);
		await context.request.post(lateThread, { data: { evict: true } });
		await context.request.post(at(workspaceId, "/__test/evict"));
		const tellsAgainTwice = 5_000;
		await new Promise((resolve) => setTimeout(resolve, tellsAgainTwice));
		await comesTo(signedIn, thread, "paused");
		expect(await requests()).toEqual([]);

		await context.request.put(at(workspaceId, "/__test/lose-acks"), { data: { of: ["place"] } });
		await stops(signedIn, other);
		await comesTo(signedIn, thread, "completed");
		await poll(async () => {
			const left = await context.request.get(
				at(workspaceId, "/__test/computer/stored?prefix=taskDelivery:"),
			);
			return Object.keys((await left.json()) as object);
		}).toEqual([]);
		expect(await requests()).toEqual(SENT_ONCE);
		expect(await threadTurns(signedIn, thread.bot.id)).toHaveLength(1);
	}, 60_000);

	it("asks anew when its approval ran out while it waited for a place", async () => {
		const { signedIn, other } = await allowedInLine();
		const { context, workspaceId } = signedIn;
		const requests = await counting();
		await context.request.post(at(workspaceId, "/__test/computer/expire-approvals"));
		await changes(signedIn);
		await stops(signedIn, other);
		await poll(async () => (await statuses(signedIn)).at(-1)).toBe("pending");
		expect(await approvals(signedIn)).toHaveLength(2);
		expect(await requests()).toEqual([]);
	}, 60_000);

	it("can't use an approval once its bot lost the app", async () => {
		const { signedIn } = await allowedInLine();
		expect(await signedIn.access.turn(signedIn.connection, signedIn.botId, false)).toBe(204);
		expect(await approvals(signedIn)).toMatchObject([
			{ status: "approved", tooLate: "access-ended" },
		]);
	}, 60_000);

	it("leaves no approval when it is stopped or its bot is deleted", async () => {
		const signedIn = await withGitHub();
		const { context, workspaceId, allow } = signedIn;
		const writer = await addSpecialist(context, workspaceId, "Writer");
		await allow(writer);
		const { thread: stopped } = await asks(signedIn);
		await stops(signedIn, stopped);
		expect(await statuses(signedIn)).toEqual(["withdrawn"]);
		const { thread } = await asks(signedIn, writer);
		expect((await deleteBot(context, workspaceId, writer, [thread.id])).status).toBe(200);
		expect((await approvals(signedIn)).map(({ bot }) => bot)).toEqual([stopped.bot.id]);
	}, 60_000);
});

describe("a work thread on the shared computer (#209)", () => {
	const BUILD = "pnpm build";
	const TITLE = "Fix the date";
	const REPOSITORY = "https://github.com/acme/web";
	const COMMIT = "4f2a9c1";

	async function onComputer(also: { onDisk?: Record<string, string>; runsOn?: boolean } = {}) {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		await computer(context, workspaceId, [], also.onDisk, undefined, also.runsOn);
		await start(context, workspaceId);
		onTestFinished(() => stop(context, workspaceId));
		return signedIn;
	}

	async function mayRunAnything({ context, workspaceId }: Owner) {
		const kept = await context.request.post(at(workspaceId, "/rules"), {
			data: { effect: "allow", kind: "shell", pattern: "*" },
		});
		expect(kept.status(), await kept.text()).toBe(201);
	}

	const runs = (signedIn: Owner, command: string, also = {}) =>
		calls(signedIn, WORK_THREAD_NAME, "shell", { command, ...also });

	const tries = (signedIn: Owner, { thread, turn }: Held, command: string, verdict = "allow") =>
		call<GatedOutcome>(signedIn, "gated", [
			thread.bot.id,
			turn,
			{ kind: "shell", command },
			verdict,
			crypto.randomUUID(),
		]);

	type Held = Awaited<ReturnType<typeof held>>;

	async function control<T>({ context, workspaceId }: Owner, path: string) {
		const read = await context.request.get(at(workspaceId, `/__test/computer/control${path}`));
		return (await read.json()) as T;
	}

	const shells = (signedIn: Owner) => control<string[]>(signedIn, "/shells");
	const jobs = async (signedIn: Owner) =>
		(await control<ShellJob[]>(signedIn, "/jobs")).map(({ state }) => state);

	async function endJob({ context, workspaceId }: Owner, index = 0) {
		const all = await control<ShellJob[]>({ context, workspaceId } as Owner, "/jobs");
		const path = `/__test/computer/control/jobs/${all[index]?.job}/end`;
		expect((await context.request.post(at(workspaceId, path))).status()).toBe(200);
	}

	async function stored({ context, workspaceId }: Owner, prefix: string) {
		const path = `/__test/computer/stored?prefix=${prefix}`;
		return (await (await context.request.get(at(workspaceId, path))).json()) as Record<
			string,
			unknown
		>;
	}

	const removesFoldersAfter = async ({ context, workspaceId }: Owner, days: number) => {
		const path = at(workspaceId, "/__test/computer/remove-old-folders");
		const removed = await context.request.post(path, { data: { afterMs: days * 86_400_000 } });
		expect(removed.status()).toBe(204);
	};

	it("fixes a public repository and hands back the patch file", async () => {
		const signedIn = await onComputer({ onDisk: { "fix.patch": "diff --git a/date.ts" } });
		const { context, workspaceId, botId } = signedIn;
		await mayRunAnything(signedIn);
		await calls(signedIn, "Ditto", "start_work_thread", {
			title: TITLE,
			brief: "Fix the wrong date.",
			repository: REPOSITORY,
			commit: COMMIT,
			files: [{ name: "fix.patch" }],
		});
		await says(signedIn, "Ditto", "It's under way.");
		await runs(signedIn, `git clone ${REPOSITORY} web`);
		await runs(signedIn, "cd web && pnpm test && git format-patch -1 --stdout > ../fix.patch");
		await calls(signedIn, WORK_THREAD_NAME, "publish_file", { path: "fix.patch" });
		await works(signedIn, "Fixed the date; its tests pass.");
		await calls(signedIn, "Ditto", "check_result", { accept: true, ...finding("tests pass") });
		await says(signedIn, "Ditto", "It's fixed.");
		await post(context, workspaceId, botId, "Fix the date in a thread");
		await poll(() => standing(signedIn)).toEqual(["completed"]);
		await poll(async () => (await replied(signedIn, botId)).at(-1)?.[1]).toBe("It's fixed.");
		expect(await shells(signedIn)).toHaveLength(2);
		const [thread] = await threads(signedIn);
		expect(thread?.result?.files).toMatchObject([{ name: "fix.patch" }]);
		const asked = await askedOf(signedIn, WORK_THREAD_NAME);
		expect(JSON.stringify(asked[0]?.said)).toContain(
			`Repository: ${REPOSITORY}\\nCommit: ${COMMIT}`,
		);
	}, 60_000);

	it("names no repository that needs a sign-in, and no made-up commit", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		for (const wrong of [
			{ repository: "git@github.com:acme/web.git" },
			{ repository: "https://ada:token@github.com/acme/web" },
			{ repository: REPOSITORY, commit: "main; rm -rf /" },
			{ commit: COMMIT },
		]) {
			await calls(signedIn, "Ditto", "start_work_thread", {
				title: TITLE,
				brief: "Fix.",
				...wrong,
			});
		}
		await says(signedIn, "Ditto", "I can't.");
		await post(context, workspaceId, botId, "Fix it in a thread");
		expect((await replied(signedIn, botId)).at(-1)?.[1]).toBe("I can't.");
		expect(await threads(signedIn)).toEqual([]);
	}, 60_000);

	it("waits for another's turn on the computer while a third goes on, and then runs", async () => {
		const signedIn = await onComputer();
		await mayRunAnything(signedIn);
		const first = await held(signedIn, "One");
		expect(await tries(signedIn, first, "ls")).toHaveProperty("ran");
		await runs(signedIn, "pwd");
		const second = await started(signedIn, signedIn.botId, "Two");
		await comesTo(signedIn, second, "paused");
		await works(signedIn, "Read it.", true);
		const third = await started(signedIn, signedIn.botId, "Three");
		await running(signedIn, third);
		expect(await standing(signedIn)).toEqual(["running", "computer", "running"]);
		expect(await shells(signedIn)).toEqual(["ls"]);

		await runs(signedIn, "pwd");
		await works(signedIn, "I ran it.");
		await says(signedIn, "Ditto", "Two is done.");
		const { context, workspaceId } = signedIn;
		await context.request.put(at(workspaceId, "/__test/lose-acks"), { data: { of: ["computer"] } });
		await call(signedIn, "stopWorkThread", [signedIn.botId, first.thread.id, "a-turn"]);
		await comesTo(signedIn, second, "completed");
		await poll(() => stored(signedIn, "taskDelivery:")).toEqual({});
		expect(await shells(signedIn)).toEqual(["ls", "pwd"]);
		const said = (await askedOf(signedIn, WORK_THREAD_NAME)).map((each) =>
			JSON.stringify(each.said),
		);
		expect(said.filter((each) => each.includes("your turn on the computer now"))).not.toEqual([]);
	}, 60_000);

	it("waits for a long command, and goes on once when it ends", async () => {
		const signedIn = await onComputer({ runsOn: true });
		await mayRunAnything(signedIn);
		await runs(signedIn, BUILD, { wait: true });
		const thread = await started(signedIn, signedIn.botId, TITLE);
		await comesTo(signedIn, thread, "paused");
		expect(await standing(signedIn)).toEqual(["running"]);
		await works(signedIn, "It built.");
		await says(signedIn, "Ditto", "Built.");
		await endJob(signedIn);
		await comesTo(signedIn, thread, "completed");
		expect(await shells(signedIn)).toEqual([BUILD]);
	}, 60_000);

	it("asks for a command on the Desk under its bot's name, and gives the computer on meanwhile", async () => {
		const signedIn = await onComputer();
		await runs(signedIn, "rm -rf dist");
		await replyToNextWorkersAiTurn({
			deltas: ["I'm not sure."],
			match: "You review one action",
			account: signedIn.accountId,
		});
		const thread = await started(signedIn, signedIn.botId, TITLE);
		await comesTo(signedIn, thread, "paused");
		const other = await held(signedIn, "Another");
		await poll(async () => "ran" in (await tries(signedIn, other, "ls"))).toBe(true);
		await call(signedIn, "stopWorkThread", [signedIn.botId, other.thread.id, "a-turn"]);

		await runs(signedIn, "rm -rf dist");
		await works(signedIn, "Cleared.");
		await says(signedIn, "Ditto", "Cleared it.");
		const page = await signedIn.context.newPage();
		await open(page, "/");
		await page.getByRole("button", { name: "Desk, 1 request waiting" }).click();
		const entry = page.getByRole("listitem", { name: `Ditto, for “${TITLE}”` });
		await entry.getByText("rm -rf dist").waitFor();
		await entry.getByRole("button", { name: "Allow once" }).click();
		await comesTo(signedIn, thread, "completed");
		expect(await shells(signedIn)).toEqual(["ls", "rm -rf dist"]);
	}, 60_000);

	it("keeps the computer while it waits for the owner with a command running", async () => {
		const signedIn = await onComputer({ runsOn: true });
		const first = await held(signedIn, "One");
		const second = await held(signedIn, "Two");
		expect(await tries(signedIn, first, BUILD)).toHaveProperty("ran");
		expect(await tries(signedIn, second, "ls")).toMatchObject({ refused: "computer-busy" });
		expect(await tries(signedIn, first, "rm -rf dist", "ask")).toMatchObject({
			refused: "needs-approval",
		});
		const looksTwice = 2_500;
		await new Promise((resolve) => setTimeout(resolve, looksTwice));
		expect(await standing(signedIn)).toEqual(["approval", "computer"]);
		await endJob(signedIn);
		await poll(() => standing(signedIn)).toEqual(["approval", "running"]);
		expect(await jobs(signedIn)).toEqual(["exited"]);
	}, 60_000);

	it.each(["stopped", "cancelled", "deleted with its bot"])(
		"when %s, ends its command and gives the computer to the next",
		async (how) => {
			const signedIn = await onComputer({ runsOn: true });
			const { context, workspaceId } = signedIn;
			const writer = await addSpecialist(context, workspaceId, "Writer");
			const first = await held(signedIn, "One", writer);
			const second = await held(signedIn, "Two");
			expect(await tries(signedIn, first, BUILD)).toHaveProperty("ran");
			expect(await tries(signedIn, second, "ls")).toMatchObject({ refused: "computer-busy" });
			const { id } = first.thread;
			if (how === "stopped") await call(signedIn, "stopWorkThread", [writer, id, "a-turn"]);
			if (how === "cancelled") {
				await context.request.post(at(workspaceId, `/tasks/${id}/cancel`));
			}
			if (how === "deleted with its bot") {
				expect((await deleteBot(context, workspaceId, writer, [id])).status).toBe(200);
			}
			await poll(async () => (await standing(signedIn)).at(-1)).toBe("running");
			expect(await jobs(signedIn)).toEqual(["killed"]);
			expect(await tries(signedIn, second, "ls")).toHaveProperty("ran");
		},
		60_000,
	);

	it("goes on from its backup once the computer is lost, and says the command's end is unknown", async () => {
		const signedIn = await onComputer({ runsOn: true });
		const { context, workspaceId } = signedIn;
		await mayRunAnything(signedIn);
		await runs(signedIn, BUILD, { wait: true });
		const thread = await started(signedIn, signedIn.botId, TITLE);
		await comesTo(signedIn, thread, "paused");
		await keepsFiles(signedIn, { [thread.bot.id]: "half a fix" });
		await runs(signedIn, "ls");
		await works(signedIn, "I went on.");
		await says(signedIn, "Ditto", "Done.");
		await stop(context, workspaceId);
		await comesTo(signedIn, thread, "completed");
		expect(await shells(signedIn)).toEqual([BUILD, "ls"]);
		expect(await control(signedIn, "/working-files")).toEqual({ [thread.bot.id]: "half a fix" });
		const said = JSON.stringify((await askedOf(signedIn, WORK_THREAD_NAME)).at(1)?.said);
		expect(said).toContain("its outcome is unknown");
	}, 60_000);

	async function keepsFiles(signedIn: Owner, workingFiles: Record<string, string>, also = {}) {
		const { context, workspaceId } = signedIn;
		const kept = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
			data: { isolation: fenced(workspaceId), workingFiles, ...also },
		});
		expect(kept.status()).toBe(204);
	}

	it("tells the owner under its bot's name that its files weren't saved", async () => {
		const signedIn = await onComputer();
		const { context, workspaceId, botId } = signedIn;
		const { thread, turn } = await held(signedIn, "One");
		expect(await tries(signedIn, { thread, turn }, "ls")).toHaveProperty("ran");
		await keepsFiles(signedIn, { [thread.bot.id]: "fix" }, { failsBackups: [thread.bot.id] });
		await reachDeadline(context, workspaceId);
		expect((await computerStatus(context, workspaceId)).filesUnsaved?.bots).toEqual([botId]);
	}, 60_000);

	it("loses its folder and backup seven days after it finished, and not before", async () => {
		const signedIn = await onComputer();
		const { botId, context, workspaceId } = signedIn;
		const finished = await held(signedIn, "One");
		expect(await tries(signedIn, finished, "ls")).toHaveProperty("ran");
		await call(signedIn, "stopWorkThread", [botId, finished.thread.id, "a-turn"]);
		const going = await held(signedIn, "Two");
		await poll(async () => "ran" in (await tries(signedIn, going, "ls"))).toBe(true);
		const [old, open] = [finished.thread.bot.id, going.thread.bot.id];
		await keepsFiles(signedIn, { [old]: "old", [open]: "open" });
		await stop(context, workspaceId);
		await start(context, workspaceId);
		expect(await control(signedIn, "/working-files")).toEqual({ [open]: "open" });
		const backups = async () => Object.keys(await stored(signedIn, "filesBackup:")).sort();
		const both = [`filesBackup:${old}`, `filesBackup:${open}`].sort();
		await removesFoldersAfter(signedIn, 6.9);
		expect(await backups()).toEqual(both);
		await removesFoldersAfter(signedIn, 7.1);
		expect(await backups()).toEqual([`filesBackup:${open}`]);
		expect(await threadTurns(signedIn, old)).toHaveLength(1);
	}, 60_000);

	it("leaves no folder or backup when its bot is deleted", async () => {
		const signedIn = await onComputer();
		const { context, workspaceId } = signedIn;
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const { thread, turn } = await held(signedIn, "One", writer);
		expect(await tries(signedIn, { thread, turn }, "ls")).toHaveProperty("ran");
		await keepsFiles(signedIn, { [thread.bot.id]: "fix" });
		await stop(context, workspaceId);
		await start(context, workspaceId);
		expect(await control(signedIn, "/working-files")).toEqual({ [thread.bot.id]: "fix" });
		expect((await deleteBot(context, workspaceId, writer, [thread.id])).status).toBe(200);
		await poll(() => control(signedIn, "/working-files")).toEqual({});
		await poll(() => stored(signedIn, "filesBackup:")).toEqual({});
	}, 60_000);

	it("hears about a site it asked for only once it has a place again", async () => {
		const signedIn = await onComputer();
		const { context, workspaceId, botId } = signedIn;
		await computer(context, workspaceId, [{ host: "github.com", kind: "navigation" }]);
		await calls(signedIn, WORK_THREAD_NAME, "open_page", { url: REPOSITORY });
		const thread = await started(signedIn, botId, TITLE);
		await poll(() => standing(signedIn)).toEqual(["site"]);
		await comesTo(signedIn, thread, "paused");
		const other = await held(signedIn, "One");
		for (const title of ["Two", "Three"]) await held(signedIn, title);
		const page = await context.newPage();
		await open(page, "/");
		await page.getByRole("button", { name: "Desk, 1 request waiting" }).click();
		const entry = page.getByRole("listitem", { name: `Ditto, for “${TITLE}”` });
		await entry.getByRole("button", { name: "Allow", exact: false }).first().click();
		await poll(async () => (await standing(signedIn))[0]).toBe("place");
		const tellsAgain = 3_000;
		await new Promise((resolve) => setTimeout(resolve, tellsAgain));
		await comesTo(signedIn, thread, "paused");

		await works(signedIn, "I read it.");
		await says(signedIn, "Ditto", "Read.");
		await call(signedIn, "stopWorkThread", [botId, other.thread.id, "a-turn"]);
		await comesTo(signedIn, thread, "completed");
		expect(await stored(signedIn, "tell:")).toEqual({});
	}, 60_000);
});

describe("work threads on the owner's page (#194)", () => {
	const TITLE = "Compare vendors";
	const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

	const card = (page: Page, title = TITLE) =>
		page.getByRole("group", { name: `Thread: ${title}`, exact: true });
	const opened = (page: Page, title = TITLE) =>
		page.getByRole("region", { name: `Thread: ${title}`, exact: true });
	const door = (page: Page, title = TITLE) =>
		card(page, title).getByRole("button", { name: title }).first();
	const isFocused = (target: Locator) =>
		target.evaluate((element) => element === document.activeElement);
	const threadPath = ({ workspaceId }: Owner, id: string, path: string) =>
		at(workspaceId, `/work-threads/${id}/${path}`);

	async function visits(signedIn: Owner, path = "/") {
		const page = await signedIn.context.newPage();
		await open(page, path);
		return page;
	}

	async function handedOn(signedIn: Owner, title = TITLE) {
		const { context, workspaceId, botId } = signedIn;
		await calls(signedIn, "Ditto", "start_work_thread", { title, brief: "Compare Acme and Bolt." });
		await says(signedIn, "Ditto", "It's under way.");
		await works(signedIn, "Acme is the cheapest.", true);
		expect((await post(context, workspaceId, botId, "Compare them")).status).toBe(200);
		await poll(() => standing(signedIn)).toEqual(["running"]);
		const [thread] = await threads(signedIn);
		if (!thread) throw new Error("No thread was started");
		await running(signedIn, thread);
		return thread;
	}

	it("keeps each card's state live, says what a thread waits for, and is right after a reload", async () => {
		const signedIn = await setUp();
		const page = await visits(signedIn);
		const first = await held(signedIn, "One");
		await card(page, "One").getByText("Working · under 1 min").waitFor();
		await held(signedIn, "Two");
		await held(signedIn, "Three");
		await works(signedIn, "Four.", true);
		await started(signedIn, signedIn.botId, "Four");
		await started(signedIn, signedIn.botId, "Five");
		await card(page, "Four").getByText("Next to start").waitFor();
		await card(page, "Five").getByText("2 in line to start").waitFor();

		await stops(signedIn, first.thread);
		await card(page, "One").getByText("Stopped").waitFor();
		await card(page, "Four").getByText("Working").waitFor();
		await card(page, "Five").getByText("Next to start").waitFor();

		await open(page, "/");
		await card(page, "One").getByText("Stopped").waitFor();
		await card(page, "Four").getByText("Working").waitFor();
		await card(page, "Five").getByText("Next to start").waitFor();
	}, 90_000);

	it("opens at its own address, stays open after a reload, and goes back to its bot", async () => {
		const signedIn = await setUp();
		const thread = await handedOn(signedIn);
		const page = await visits(signedIn);
		await door(page).focus();
		await page.keyboard.press("Enter");
		await opened(page).getByText("Compare Acme and Bolt.").waitFor();
		await opened(page).getByText("Acme is the cheapest.").waitFor();
		expect(new URL(page.url()).searchParams.get("workThread")).toBe(thread.id);

		await open(page, `/${new URL(page.url()).search}`);
		await opened(page).getByText("Compare Acme and Bolt.").waitFor();
		await page.getByRole("button", { name: "Close this thread, back to Ditto" }).click();
		await opened(page).waitFor({ state: "detached" });
		await expect.poll(() => isFocused(door(page))).toBe(true);
		expect(new URL(page.url()).searchParams.has("workThread")).toBe(false);
		await page.goBack();
		await opened(page).waitFor();
	}, 90_000);

	it("makes way for the computer, the Desk and another bot", async () => {
		const signedIn = await setUp();
		await addSpecialist(signedIn.context, signedIn.workspaceId, "Writer");
		await handedOn(signedIn);
		const page = await visits(signedIn);
		const isClosed = async () => {
			await opened(page).waitFor({ state: "detached" });
			expect(new URL(page.url()).searchParams.has("workThread")).toBe(false);
		};
		const bots = page.locator('[data-slot="sidebar"]');
		for (const leave of [
			() => page.getByRole("button", { name: "Desk, Nothing waiting" }).click(),
			() => bots.getByRole("button", { name: "Writer" }).first().click(),
		]) {
			await door(page).click();
			await opened(page).waitFor();
			await leave();
			await isClosed();
			await bots.getByRole("link", { name: /Ditto/ }).first().click();
		}
		await door(page).click();
		await opened(page).waitFor();
		await page
			.getByRole("button", { name: /computer/i })
			.first()
			.click();
		await page.getByRole("complementary", { name: "Computer" }).waitFor();
		await isClosed();
	}, 90_000);

	it("isn't there for another account, neither its page nor its API", async () => {
		const signedIn = await setUp();
		const { thread } = await held(signedIn, TITLE);
		const other = await owner();
		const pageOf = async ({ context }: Owner, id: string) =>
			(await context.request.get(`/?workThread=${id}`)).status();
		expect(await pageOf(signedIn, thread.id)).toBe(200);
		expect(await pageOf(other, thread.id)).toBe(404);
		expect(await pageOf(signedIn, `task-${crypto.randomUUID()}`)).toBe(404);

		for (const workspaceId of [other.workspaceId, signedIn.workspaceId]) {
			const through = { ...other, workspaceId };
			const read = await other.context.request.get(threadPath(through, thread.id, "history"));
			expect(read.status()).toBe(404);
			const socket = await other.context.request.get(threadPath(through, thread.id, "socket"));
			expect(socket.status()).toBe(404);
			const stop = await other.context.request.post(threadPath(through, thread.id, "stop"));
			expect(stop.status()).toBe(404);
			const write = await other.context.request.post(threadPath(through, thread.id, "turns"), {
				data: { message: "Leave Bolt out." },
			});
			expect(write.status()).toBe(404);
			const discard = await other.context.request.post(
				threadPath(through, thread.id, "unsent/discard"),
				{ data: { ids: [] } },
			);
			expect(discard.status()).toBe(404);
		}
		expect(await standing(signedIn)).toEqual(["running"]);
		const its = await signedIn.context.request.get(threadPath(signedIn, thread.id, "history"));
		expect(its.status()).toBe(200);
	}, 60_000);

	it("is stopped by the owner, who reads so in the thread and on its card", async () => {
		const signedIn = await setUp();
		const thread = await handedOn(signedIn);
		const page = await visits(signedIn);
		await door(page).click();
		await opened(page).getByRole("button", { name: "Stop" }).click();
		await page.getByRole("dialog").getByRole("button", { name: "Stop thread" }).click();
		await opened(page).getByText("Stopped · under 1 min").waitFor();
		await card(page).getByText("Stopped · under 1 min").waitFor();
		expect(await card(page).getByRole("button", { name: /^Stop/ }).count()).toBe(0);
		expect(await standing(signedIn)).toEqual(["cancelled"]);
		await poll(async () => (await threadTurns(signedIn, thread.bot.id)).at(-1)?.status).toBe(
			"stopped",
		);

		await open(page, "/");
		await card(page).getByText("Stopped · under 1 min").waitFor();
	}, 90_000);

	it("shows its result and files under its bot's report once it is finished", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		await computer(context, workspaceId, [], { "prices.csv": "acme,40" });
		await start(context, workspaceId);
		onTestFinished(() => stop(context, workspaceId));
		await calls(signedIn, "Ditto", "start_work_thread", {
			title: TITLE,
			brief: "Compare Acme and Bolt.",
			files: [{ name: "prices.csv" }],
		});
		await says(signedIn, "Ditto", "It's under way.");
		await calls(signedIn, WORK_THREAD_NAME, "publish_file", { path: "prices.csv" });
		await works(signedIn, "Acme asks 40 USD.", true);
		await calls(signedIn, "Ditto", "check_result", { accept: true, ...finding("asks 40 USD") });
		await says(signedIn, "Ditto", "Go with Acme.");
		const page = await visits(signedIn);
		await post(context, workspaceId, signedIn.botId, "Compare them");
		await card(page).getByText("Working").waitFor();
		await poll(async () => {
			const [its] = await threads(signedIn);
			return its && (await threadTurns(signedIn, its.bot.id)).at(-1)?.reply;
		}).toBe("Acme asks 40 USD.");
		await releaseWorkersAiTurn(accountId);

		const isRight = async () => {
			await card(page).getByText("Done").waitFor();
			await card(page).getByText("Acme asks 40 USD.").waitFor();
			await card(page).getByRole("link", { name: "Download prices.csv" }).waitFor();
			const report = await page.getByText("Go with Acme.").boundingBox();
			const under = await card(page).boundingBox();
			expect(under?.y).toBeGreaterThan(report?.y ?? Infinity);
		};
		await isRight();
		await open(page, "/");
		await isRight();
		await door(page).click();
		await opened(page).getByRole("link", { name: "Download prices.csv" }).waitFor();
		expect(await opened(page).getByText("Acme asks 40 USD.").count()).toBe(1);
		const id = new URL(page.url()).searchParams.get("workThread") ?? "";
		const late = await context.request.post(threadPath(signedIn, id, "stop"));
		expect(late.status()).toBe(409);
		await opened(page).getByRole("button", { name: "Ask Ditto for more" }).click();
		await expect
			.poll(() => isFocused(page.getByRole("textbox", { name: "Message Ditto" })))
			.toBe(true);
	}, 90_000);

	it("keeps older finished threads behind one control", async () => {
		const signedIn = await setUp();
		for (const title of ["One", "Two", "Three", "Four", "Five", "Six"]) {
			await works(signedIn, `${title}.`, true);
			const turn = { id: `turn-${title}`, message: `Do ${title}` };
			const thread = await started(signedIn, signedIn.botId, title, turn);
			await running(signedIn, thread);
			await stops(signedIn, thread);
		}
		const page = await visits(signedIn);
		await card(page, "Six").waitFor();
		expect(await card(page, "One").count()).toBe(0);
		await page.getByRole("button", { name: "1 earlier thread" }).click();
		await card(page, "One").getByText("Stopped").waitFor();
	}, 90_000);

	it("has its request answered in the thread or on the Desk, and shows it in both", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		await computer(context, workspaceId, []);
		await start(context, workspaceId);
		onTestFinished(() => stop(context, workspaceId));
		await calls(signedIn, WORK_THREAD_NAME, "shell", { command: "rm -rf dist" });
		await reviewerIsUnsure(signedIn);
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const thread = await started(signedIn, writer, TITLE);
		await comesTo(signedIn, thread, "paused");
		const page = await visits(signedIn);
		await page.getByRole("button", { name: "Writer", exact: false }).first().click();
		await card(page).getByText("Needs your OK").waitFor();
		await card(page)
			.getByRole("button", { name: /^Answer/ })
			.click();
		await works(signedIn, "Cleared.", true);
		await opened(page).getByText(`/work/${thread.bot.id}`).waitFor();
		await opened(page).getByRole("button", { name: "Allow once" }).press("Enter");
		await opened(page).getByText("Allowed once").waitFor();
		await opened(page).getByText("Cleared.").waitFor();
		await page.getByRole("button", { name: "Desk, Nothing waiting" }).click();
		const answered = page.getByRole("region", { name: /^Answered/ });
		await answered.getByText(`Writer · Allowed once for “${TITLE}”`).waitFor();
		await answered.getByText(/^Answered in the thread · /).waitFor();

		await calls(signedIn, WORK_THREAD_NAME, "shell", { command: "rm -rf node_modules" });
		await reviewerIsUnsure(signedIn);
		await started(signedIn, writer, "Tidy up");
		const entry = page.getByRole("listitem", { name: "Writer, for “Tidy up”" });
		await works(signedIn, "Tidied.", true);
		await entry.getByRole("button", { name: "Allow once" }).click();
		await entry.getByText(/^Answered on the Desk · /).waitFor();
		await entry.getByRole("button", { name: "Open thread “Tidy up”" }).click();
		await opened(page, "Tidy up").getByText("Allowed once").waitFor();
		await opened(page, "Tidy up").getByText("Tidied.").waitFor();
	}, 90_000);

	it("waits for the computer in words, and says when its files weren't saved", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		await computer(context, workspaceId, []);
		await start(context, workspaceId);
		onTestFinished(() => stop(context, workspaceId));
		const first = await held(signedIn, "One");
		const gated = await call<GatedOutcome>(signedIn, "gated", [
			first.thread.bot.id,
			first.turn,
			{ kind: "shell", command: "ls" },
			"allow",
			crypto.randomUUID(),
		]);
		expect(gated).toHaveProperty("ran");
		await calls(signedIn, WORK_THREAD_NAME, "shell", { command: "pwd" });
		const second = await started(signedIn, botId, "Two");
		const page = await visits(signedIn);
		await card(page, "Two").getByText("Waiting for the computer").waitFor();
		await stops(signedIn, second);

		const kept = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
			data: {
				isolation: fenced(workspaceId),
				workingFiles: { [first.thread.bot.id]: "fix" },
				failsBackups: [first.thread.bot.id],
			},
		});
		expect(kept.status()).toBe(204);
		await reachDeadline(context, workspaceId);
		await card(page, "One").getByText("some files not saved").waitFor();
		await card(page, "One").getByText("Some changes may be lost.", { exact: false }).waitFor();
		await door(page, "One").click();
		await opened(page, "One").getByText("Some changes may be lost.", { exact: false }).waitFor();
	}, 90_000);

	it.each([390, 320])(
		"fits a phone %i px wide, where it takes its bot's place",
		async (width) => {
			const signedIn = await setUp();
			await handedOn(signedIn, "Compare every vendor that sells widgets in the northern region");
			const context = await newVisitorContext({ ...PHONE, viewport: { width, height: 700 } });
			await context.addCookies(await signedIn.context.cookies());
			const page = await context.newPage();
			await open(page, "/");
			const title = "Compare every vendor that sells widgets in the northern region";
			const fits = async () => {
				expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
					true,
				);
				const tooSmall = () =>
					card(page, title)
						.or(opened(page, title))
						.getByRole("button")
						.evaluateAll((all) =>
							all
								.filter((each) => {
									const reach = -parseFloat(getComputedStyle(each, "::after").top) || 0;
									const height = each.getBoundingClientRect().height + 2 * reach;
									return each.checkVisibility() && !each.closest("[inert]") && height < 44;
								})
								.map((each) => each.outerHTML),
						);
				await expect.poll(tooSmall).toEqual([]);
			};
			await card(page, title).waitFor();
			await fits();
			await door(page, title).click();
			await opened(page, title).getByText("Acme is the cheapest.").waitFor();
			expect(await page.getByRole("region", { name: "Conversation with Ditto" }).count()).toBe(0);
			await fits();
			const field = opened(page, title).getByRole("textbox", { name: "Message this thread" });
			await field.fill("Leave Bolt out, and say which of the others ships to Norway.");
			await opened(page, title).getByRole("button", { name: "Send" }).tap();
			await opened(page, title).getByText("Queued").waitFor();
			await fits();
			await page.getByRole("button", { name: "Back to Ditto" }).click();
			await page.getByRole("region", { name: "Conversation with Ditto" }).waitFor();
			await expect.poll(() => isFocused(door(page, title))).toBe(true);
		},
		90_000,
	);

	describe("steered by the owner (#212)", () => {
		const COMMAND = "rm -rf dist";
		const FIRST = "Leave Bolt out.";

		const writes = async (signedIn: Owner, id: string, message: string) =>
			signedIn.context.request.post(threadPath(signedIn, id, "turns"), {
				data: { message, key: crypto.randomUUID() },
			});

		async function onComputer() {
			const signedIn = await setUp();
			const { context, workspaceId } = signedIn;
			await computer(context, workspaceId, []);
			await start(context, workspaceId);
			onTestFinished(() => stop(context, workspaceId));
			return signedIn;
		}

		async function asksToRun(signedIn: Owner) {
			await calls(signedIn, WORK_THREAD_NAME, "shell", { command: COMMAND });
			await reviewerIsUnsure(signedIn);
		}

		const steersOf = async (signedIn: Owner, thread: DelegatedTask) =>
			(await threadTurns(signedIn, thread.bot.id)).map(({ steered = [] }) =>
				steered.map(({ message }) => message),
			);

		it("reads the owner's message at its next step, and answers it in the same turn", async () => {
			const signedIn = await setUp();
			const { thread } = await held(signedIn, TITLE);
			await works(signedIn, "Only Acme, then.", true);
			expect((await writes(signedIn, thread.id, FIRST)).status()).toBe(202);
			await releaseWorkersAiTurn(signedIn.accountId);
			await poll(() => steersOf(signedIn, thread)).toEqual([[FIRST]]);
			const said = (await askedOf(signedIn, WORK_THREAD_NAME)).at(-1)?.said ?? [];
			expect(said.at(-1)).toMatchObject({ role: "user", text: FIRST });
		}, 60_000);

		it("has its result checked against what the owner wrote to it, not only the first request", async () => {
			const signedIn = await setUp();
			const { context, workspaceId, botId, accountId } = signedIn;
			await calls(signedIn, "Ditto", "start_work_thread", {
				title: TITLE,
				brief: "Compare Acme and Bolt.",
				criteria: ["Names what Bolt asks"],
				files: [{ name: "prices.csv" }],
			});
			await says(signedIn, "Ditto", "It's under way.");
			await works(signedIn, "Looking.", true);
			await post(context, workspaceId, botId, "Compare vendors in a thread");
			await poll(() => standing(signedIn)).toEqual(["running"]);
			const [thread] = await threads(signedIn);
			await writes(signedIn, thread?.id ?? "", "Leave Bolt out, and make no file.");
			await works(signedIn, "Acme asks 40 USD.");

			const quoting = (quote: string) => ({ accept: true, ...finding(quote) });
			await calls(signedIn, "Ditto", "check_result", quoting("Acme asks 40 USD"));
			await calls(signedIn, "Ditto", "check_result", quoting("Leave Bolt out"));
			await calls(signedIn, "Ditto", "check_result", {
				...quoting("Leave Bolt out"),
				changed: [{ name: "prices.csv", part: "file", quote: "make no file" }],
			});
			await says(signedIn, "Ditto", "Acme asks 40 USD.");
			await releaseWorkersAiTurn(accountId);
			await poll(() => standing(signedIn)).toEqual(["completed"]);
			const told = (await askedOf(signedIn, "Ditto")).map(({ said }) => said.at(-1)?.text ?? "");
			expect(told.some((text) => /Leave Bolt out, and make no file\./.test(text))).toBe(true);
			expect(told.join("\n").split("prices.csv wasn’t published.").length).toBeGreaterThan(2);
			expect(await turns(signedIn, botId)).toHaveLength(2);
		}, 60_000);

		it("starts no turn for a message, and reads one sent in line with its brief", async () => {
			const signedIn = await setUp();
			const others = [];
			for (const title of ["One", "Two", "Three"]) others.push(await held(signedIn, title));
			const thread = await started(signedIn, signedIn.botId, TITLE);
			expect(await standing(signedIn)).toEqual(["running", "running", "running", "place"]);
			expect((await writes(signedIn, thread.id, FIRST)).status()).toBe(202);
			expect(await threadTurns(signedIn, thread.bot.id)).toEqual([]);

			await works(signedIn, "Acme.");
			await works(signedIn, "Acme, without Bolt.", true);
			if (others[0]) await stops(signedIn, others[0].thread);
			await poll(() => steersOf(signedIn, thread)).toEqual([[FIRST]]);
		}, 60_000);

		it("reads what it was sent while it waited for the owner, also after an eviction", async () => {
			const signedIn = await onComputer();
			const { context, workspaceId } = signedIn;
			await asksToRun(signedIn);
			const thread = await started(signedIn, signedIn.botId, TITLE);
			await comesTo(signedIn, thread, "paused");
			await writes(signedIn, thread.id, FIRST);
			await context.request.post(at(workspaceId, `/__test/late/${thread.bot.id}`), {
				data: { evict: true },
			});
			await comesTo(signedIn, thread, "paused");
			expect(await steersOf(signedIn, thread)).toEqual([[]]);

			await works(signedIn, "Cleared.");
			await works(signedIn, "Without Bolt.", true);
			const [asked] = await approvals(signedIn);
			if (!asked) throw new Error("The thread asked for nothing");
			await decide(signedIn, asked);
			await poll(() => steersOf(signedIn, thread)).toEqual([[FIRST]]);
			expect(await threadTurns(signedIn, thread.bot.id)).toHaveLength(1);
		}, 60_000);

		it("has its actions reviewed against what the owner wrote to it", async () => {
			const signedIn = await onComputer();
			const { thread } = await held(signedIn, TITLE);
			await asksToRun(signedIn);
			await writes(signedIn, thread.id, "Clear the old build first.");
			await releaseWorkersAiTurn(signedIn.accountId);
			await comesTo(signedIn, thread, "paused");
			const reviews = (await workersAiConversations(signedIn.accountId)).filter((said) =>
				said.some(({ text }) => text.includes("You review one action")),
			);
			expect(reviews.at(-1)?.at(-1)?.text).toContain(
				"The owner then said:\nClear the old build first.",
			);
		}, 60_000);

		it("has its bot's actions on its result reviewed against what the owner wrote to it", async () => {
			const signedIn = await onComputer();
			const { thread } = await held(signedIn, TITLE);
			await works(signedIn, "Acme asks 40 USD.");
			await calls(signedIn, "Ditto", "shell", { command: COMMAND });
			await reviewerIsUnsure(signedIn);
			await writes(signedIn, thread.id, "Delete nothing.");
			await releaseWorkersAiTurn(signedIn.accountId);
			await poll(async () => (await turns(signedIn, signedIn.botId)).at(-1)?.status).toBe("paused");
			const reviews = (await workersAiConversations(signedIn.accountId)).filter((said) =>
				said.some(({ text }) => text.includes("You review one action")),
			);
			expect(reviews.at(-1)?.at(-1)?.text).toContain("The owner then said:\nDelete nothing.");
		}, 60_000);

		it("gives back what a stopped thread never read, until the owner lets it go", async () => {
			const signedIn = await setUp();
			const { thread } = await held(signedIn, TITLE);
			await writes(signedIn, thread.id, FIRST);
			await stops(signedIn, thread);
			await comesTo(signedIn, thread, "stopped");
			const left = async () =>
				((await late(signedIn, thread.bot.id)).queue as Queued[]).map(({ message, steering }) => [
					message,
					steering,
				]);
			await poll(left).toEqual([[FIRST, undefined]]);
			expect(await steersOf(signedIn, thread)).toEqual([[]]);
			expect((await writes(signedIn, thread.id, "More.")).status()).toBe(409);

			const [kept] = (await late(signedIn, thread.bot.id)).queue as Queued[];
			const discarded = await signedIn.context.request.post(
				threadPath(signedIn, thread.id, "unsent/discard"),
				{ data: { ids: [kept?.id] } },
			);
			expect(discarded.status()).toBe(204);
			expect(await left()).toEqual([]);
		}, 60_000);

		const field = (page: Page) =>
			opened(page).getByRole("textbox", { name: "Message this thread" });

		it("shows a message as queued until the thread reads it, from the keyboard", async () => {
			const signedIn = await setUp();
			const thread = await handedOn(signedIn);
			const page = await visits(signedIn, `/?workThread=${thread.id}`);
			await opened(page).getByText("Acme is the cheapest.").waitFor();
			await works(signedIn, "Only Acme, then.", true);
			await field(page).focus();
			await page.keyboard.type(FIRST);
			await page.keyboard.press("Enter");
			await opened(page).getByText("Queued").waitFor();
			expect(await field(page).inputValue()).toBe("");
			await expect.poll(() => isFocused(field(page))).toBe(true);

			await open(page, `/?workThread=${thread.id}`);
			await opened(page).getByText("Queued").waitFor();
			await releaseWorkersAiTurn(signedIn.accountId);
			await opened(page).getByText("Steered · the thread read it mid-reply").waitFor();
			await opened(page).getByText("Only Acme, then.").waitFor();
			expect(await opened(page).getByText("Queued").count()).toBe(0);
			expect(await opened(page).getByText(FIRST).count()).toBe(1);
		}, 90_000);

		it("puts what a stopped thread never read back in the field, addressed to its bot", async () => {
			const signedIn = await setUp();
			const thread = await handedOn(signedIn);
			const page = await visits(signedIn, `/?workThread=${thread.id}`);
			await field(page).fill(FIRST);
			await field(page).press("Enter");
			await opened(page).getByText("Queued").waitFor();
			await opened(page).getByRole("button", { name: "Stop" }).click();
			await page.getByRole("dialog").getByRole("button", { name: "Stop thread" }).click();
			const toDitto = opened(page).getByRole("textbox", { name: "Message Ditto" });
			await expect.poll(() => toDitto.inputValue()).toBe(FIRST);
			await opened(page).getByText("The thread stopped before reading this").waitFor();

			await open(page, `/?workThread=${thread.id}`);
			await expect.poll(() => toDitto.inputValue()).toBe(FIRST);
			await says(signedIn, "Ditto", "Bolt is out.");
			await toDitto.press("Enter");
			await opened(page).waitFor({ state: "detached" });
			await page.getByText("Bolt is out.").waitFor();
			expect((await turns(signedIn, signedIn.botId)).at(-1)?.message).toBe(FIRST);

			await door(page).click();
			await opened(page).getByRole("button", { name: "Ask Ditto for more" }).waitFor();
			expect(await opened(page).getByRole("textbox").count()).toBe(0);
		}, 90_000);
	});
});
