import type { BrowserContext } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { Pair } from "../../src/lib/model-access.ts";
import type { TaskView } from "../../src/workspace-rpc.ts";
import {
	clearOpenCodeFault,
	openCodeAsked,
	openCodeRequests,
	releaseOpenCodeTurn,
	replyToNextOpenCodeTurn,
} from "./opencode.ts";
import {
	addSpecialist,
	botPath,
	botStored,
	connectKey,
	openCodePair,
	owner,
	PROBE,
} from "./owner.ts";
import {
	INCLUDED_PAIR,
	failNextWorkersAiRequest,
	retireWorkersAiAccount,
	replyToNextTurnOf,
	replyToNextWorkersAiTurn,
	scopeWorkersAiAccount,
	useIncluded,
	workersAiConversations,
} from "./workers-ai.ts";

async function resume(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	turnId: string,
	pair: Pair,
) {
	const response = await context.request.post(
		`${botPath(workspaceId, botId)}/turns/${turnId}/resume`,
		{ data: { pair } },
	);
	return response.status();
}

async function onlyTurn(context: BrowserContext, workspaceId: string, botId: string) {
	const stored = await botStored(context, workspaceId, botId);
	const turns = Object.entries(stored).flatMap(([name, value]) =>
		name.startsWith("turn:") ? [value as Turn] : [],
	);
	expect(turns).toHaveLength(1);
	return turns[0] as Turn;
}

const turnsAsked = async (key: string) =>
	(await openCodeAsked(key)).filter((asked) => asked !== PROBE);

async function interruptAll(
	context: BrowserContext,
	workspaceId: string,
	key: string,
	bots: string[],
) {
	const streams: Promise<string>[] = [];
	for (const [index, botId] of bots.entries()) {
		await replyToNextOpenCodeTurn({
			deltas: [`Part ${index + 1} so far.`],
			hold: true,
			limited: true,
		});
		streams.push(
			context.request
				.post(`${botPath(workspaceId, botId)}/turns`, { data: { message: `Task ${index + 1}` } })
				.then((response) => response.text()),
		);
		await expect
			.poll(async () => (await onlyTurn(context, workspaceId, botId).catch(() => null))?.reply, {
				timeout: 10_000,
			})
			.toBe(`Part ${index + 1} so far.`);
	}
	await releaseOpenCodeTurn(key);
	for (const body of await Promise.all(streams)) expect(body).toContain('"status":"interrupted"');
}

describe("three bots interrupted at a limit", () => {
	it("moves only the resumed turn to the new pair, with its progress, and the rest recover on theirs", async () => {
		const { context, workspaceId, botId, accountId } = await owner();
		onTestFinished(() => retireWorkersAiAccount(accountId));
		await scopeWorkersAiAccount(accountId);
		const key = await connectKey(context);
		const bots = [
			botId,
			await addSpecialist(context, workspaceId),
			await addSpecialist(context, workspaceId),
		];
		await interruptAll(context, workspaceId, key, bots);
		const [moved, ...waiting] = bots as [string, string, string];

		await useIncluded(context);
		await new Promise((resolve) => setTimeout(resolve, 2000));
		await expect(workersAiConversations(accountId)).resolves.toEqual([]);
		for (const each of bots) {
			await expect(onlyTurn(context, workspaceId, each)).resolves.toMatchObject({
				pair: await openCodePair(context),
				status: "interrupted",
			});
		}

		const { id: turnId } = await onlyTurn(context, workspaceId, moved);
		await replyToNextWorkersAiTurn({ deltas: ["pong"], account: accountId });
		const answers = await Promise.all([
			resume(context, workspaceId, moved, turnId, INCLUDED_PAIR),
			resume(context, workspaceId, moved, turnId, INCLUDED_PAIR),
		]);
		expect(answers).toEqual([204, 204]);
		await expect
			.poll(async () => (await onlyTurn(context, workspaceId, moved)).status, { timeout: 15_000 })
			.toBe("completed");
		await expect(onlyTurn(context, workspaceId, moved)).resolves.toMatchObject({
			id: turnId,
			pair: INCLUDED_PAIR,
			message: "Task 1",
			reply: "Part 1 so far.pong",
		});
		expect(await resume(context, workspaceId, moved, turnId, INCLUDED_PAIR)).toBe(204);
		const sent = await workersAiConversations(accountId);
		expect(sent).toHaveLength(1);
		expect(sent[0]).toContainEqual({ role: "assistant", text: "Part 1 so far." });

		for (const each of waiting) {
			await expect(onlyTurn(context, workspaceId, each)).resolves.toMatchObject({
				pair: await openCodePair(context),
				status: "interrupted",
			});
		}
		await replyToNextOpenCodeTurn({ deltas: [" Done."] });
		await replyToNextOpenCodeTurn({ deltas: [" Done."] });
		await clearOpenCodeFault(key);
		for (const [index, each] of waiting.entries()) {
			await expect
				.poll(async () => (await onlyTurn(context, workspaceId, each)).status, { timeout: 20_000 })
				.toBe("completed");
			await expect(onlyTurn(context, workspaceId, each)).resolves.toMatchObject({
				pair: await openCodePair(context),
				reply: `Part ${index + 2} so far. Done.`,
			});
		}
		const asked = await turnsAsked(key);
		expect(asked.slice(0, 3)).toEqual(["Task 1", "Task 2", "Task 3"]);
		expect(asked).toHaveLength(5);
		expect(asked.slice(3)).toEqual(expect.arrayContaining(["Task 2", "Task 3"]));
		for (const request of await openCodeRequests(key))
			expect(request.model).toBe("deepseek-v4.1-flash");
		await expect(workersAiConversations(accountId)).resolves.toHaveLength(1);
	}, 90_000);
});

describe("a specialist's turn its connection interrupts (#100)", () => {
	it("proposes its result once, after it resumes", async () => {
		const { context, workspaceId, botId, accountId } = await owner();
		onTestFinished(() => retireWorkersAiAccount(accountId));
		await scopeWorkersAiAccount(accountId);
		await useIncluded(context);
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const path = `/api/workspaces/${workspaceId}`;
		const task = async () => {
			const response = await context.request.get(`${path}/tasks`);
			return ((await response.json()) as { tasks: TaskView[] }).tasks[0];
		};
		await failNextWorkersAiRequest({ status: 429, account: accountId });
		await replyToNextTurnOf("Writer", { deltas: ["Acme is the cheapest."] }, accountId);
		await replyToNextTurnOf("Ditto", { deltas: ["Not checked yet."] }, accountId);
		const order = { operation: "o-1", bot: "Writer", title: "Compare vendors", brief: "Three." };
		await context.request.post(`${path}/__test/orders/assign`, {
			data: { requester: botId, order, turn: { id: "t-1", message: "Compare vendors" } },
		});

		await expect
			.poll(async () => (await onlyTurn(context, workspaceId, writer)).status)
			.toBe("interrupted");
		expect(await task()).toMatchObject({ state: "running", notices: [{ state: "assigned" }] });

		await expect.poll(task, { timeout: 15_000 }).toMatchObject({
			state: "waiting",
			waitsFor: { kind: "check" },
			notices: [{ state: "assigned" }, { state: "waiting" }],
		});
		await expect
			.poll(
				async () => {
					const stored = await botStored(context, workspaceId, botId);
					return Object.entries(stored).flatMap(([name, value]) =>
						name.startsWith("turn:") ? [value as Turn] : [],
					);
				},
				{ timeout: 15_000 },
			)
			.toMatchObject([
				{ message: "Acme is the cheapest.", status: "completed", reply: "Not checked yet." },
			]);
	}, 60_000);
});
