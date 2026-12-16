import { randomUUID } from "node:crypto";

import type { BrowserContext } from "playwright";
import { describe, expect, inject, it, onTestFinished } from "vite-plus/test";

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
	chooseDefault,
	connectKey,
	owner,
	PROBE,
} from "./owner.ts";
import {
	failNextWorkersAiRequest,
	retireWorkersAiAccount,
	replyToNextTurnOf,
	scopeWorkersAiAccount,
	useIncluded,
} from "./workers-ai.ts";

const OPENCODE: Pair = { connectionId: "opencode", model: "deepseek-v4.1-flash" };
const CHATGPT: Pair = { connectionId: "chatgpt", model: "gpt-5.5" };

/**
 * Imports a ChatGPT plan sign-in whose access token simulated OpenAI accepts, as a second
 * connection beside OpenCode, and answers the token.
 */
async function connectChatGPT(context: BrowserContext) {
	const access = `at-MARKER-${randomUUID()}`;
	const refresh = `rt-MARKER-${randomUUID()}`;
	const issued = await fetch(`${inject("upstreamUrl")}/__chatgpt/tokens`, {
		method: "POST",
		body: JSON.stringify({ access, refresh }),
	});
	expect(issued.ok).toBe(true);
	const credential = {
		type: "oauth",
		access,
		refresh,
		expires: Date.now() + 3_600_000,
		clientId: "oaiapp_TEST_client",
		scopes: ["openid", "offline_access", "chatgpt.tokens.use.direct"],
	};
	const imported = await context.request.post("/api/models/chatgpt", { data: { credential } });
	expect(imported.status()).toBe(204);
	return access;
}

/** Every request simulated api.openai.com received with `token`. */
async function chatgptRequests(token: string) {
	const response = await fetch(`${inject("upstreamUrl")}/__chatgpt/requests`);
	const all = (await response.json()) as {
		token: string | null;
		model: unknown;
		roles: string[];
	}[];
	return all.filter((request) => request.token === token);
}

/** Asks the bot to resume `turnId` on `pair`, as the card's Resume does, and answers the status. */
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

/** The bot's only turn, as it stored it. */
async function onlyTurn(context: BrowserContext, workspaceId: string, botId: string) {
	const stored = await botStored(context, workspaceId, botId);
	const turns = Object.entries(stored).flatMap(([name, value]) =>
		name.startsWith("turn:") ? [value as Turn] : [],
	);
	expect(turns).toHaveLength(1);
	return turns[0] as Turn;
}

/** What each turn request on `key` asked, leaving out probes and the key check. */
const turnsAsked = async (key: string) =>
	(await openCodeAsked(key)).filter((asked) => asked !== PROBE);

/**
 * Interrupts one turn on each of `bots` at OpenCode's limit, each after it said
 * "Part <n> so far.". All three are mid-reply when the limit hits.
 */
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
		// One at a time, so each bot gets its own scripted reply.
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
		const { context, workspaceId, botId } = await owner();
		const key = await connectKey(context);
		const token = await connectChatGPT(context);
		const bots = [
			botId,
			await addSpecialist(context, workspaceId),
			await addSpecialist(context, workspaceId),
		];
		await interruptAll(context, workspaceId, key, bots);
		const [moved, ...waiting] = bots as [string, string, string];

		// A new default moves nothing by itself.
		await chooseDefault(context, CHATGPT);
		await new Promise((resolve) => setTimeout(resolve, 2000));
		await expect(chatgptRequests(token)).resolves.toEqual([]);
		for (const each of bots) {
			await expect(onlyTurn(context, workspaceId, each)).resolves.toMatchObject({
				pair: OPENCODE,
				status: "interrupted",
			});
		}

		// The owner resumes one turn, twice in a row: it starts once.
		const { id: turnId } = await onlyTurn(context, workspaceId, moved);
		const answers = await Promise.all([
			resume(context, workspaceId, moved, turnId, CHATGPT),
			resume(context, workspaceId, moved, turnId, CHATGPT),
		]);
		expect(answers).toEqual([204, 204]);
		await expect
			.poll(async () => (await onlyTurn(context, workspaceId, moved)).status, { timeout: 15_000 })
			.toBe("completed");
		await expect(onlyTurn(context, workspaceId, moved)).resolves.toMatchObject({
			id: turnId,
			pair: CHATGPT,
			message: "Task 1",
			reply: "Part 1 so far.pong",
		});
		expect(await resume(context, workspaceId, moved, turnId, CHATGPT)).toBe(204);
		const sent = await chatgptRequests(token);
		expect(sent).toHaveLength(1);
		// It carried on from its earlier progress, sent back as the assistant's reply so far.
		expect(sent[0]).toMatchObject({ model: CHATGPT.model });
		expect(sent[0]?.roles).toContain("assistant");

		// The other two stayed where they were, on their own pair.
		for (const each of waiting) {
			await expect(onlyTurn(context, workspaceId, each)).resolves.toMatchObject({
				pair: OPENCODE,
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
				pair: OPENCODE,
				reply: `Part ${index + 2} so far. Done.`,
			});
		}
		// OpenCode saw each task once before the limit, and only the two others after it.
		const asked = await turnsAsked(key);
		expect(asked.slice(0, 3)).toEqual(["Task 1", "Task 2", "Task 3"]);
		expect(asked).toHaveLength(5);
		expect(asked.slice(3)).toEqual(expect.arrayContaining(["Task 2", "Task 3"]));
		for (const request of await openCodeRequests(key)) expect(request.model).toBe(OPENCODE.model);
		await expect(chatgptRequests(token)).resolves.toHaveLength(1);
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

		// Waiting on its connection is neither a result nor the end of the work.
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
