import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type {
	DelegatedTask,
	InstructionOrder,
	OrderingTurn,
	TaskView,
	WorkThreadOrder,
} from "../../src/workspace-rpc.ts";
import { WORK_THREAD_NAME } from "../../src/workspace-rpc.ts";
import type { ModelReply } from "../auth/fake-model.ts";
import { at } from "./computer.ts";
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
			"propose_result",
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
