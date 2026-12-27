import type { BrowserContext } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { History } from "../../src/bot-rpc.ts";
import type { KeptConversation } from "../../src/lib/test-stage.ts";
import type { ModelReply, Said } from "../auth/fake-model.ts";
import { openCodeConversations, replyToNextOpenCodeTurn } from "./opencode.ts";
import { botPath, connectKey, owner, post, streamedReply } from "./owner.ts";
import {
	includedMonth,
	replyToNextWorkersAiTurn,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
	workersAiConversations,
} from "./workers-ai.ts";

const longNotes = (part: number) =>
	`Notes, part ${part}: ${"the invoices reconcile ".repeat(1_250).trim()}.`;

const FIRST =
	"The task is PLAT-482, tracked at https://tracker.example/tasks/PLAT-482. Start with the March invoices.";

const SUMMARY = "Reconciling the March invoices.";

const carried = (said: Said[] = []) => said.map((message) => message.text).join("\n");

type Route = { reply(reply: ModelReply): Promise<void>; sent(): Promise<Said[][]> };

type SignedIn = Awaited<ReturnType<typeof owner>>;

async function openCode(signedIn: SignedIn, model: string, contextWindow: number): Promise<Route> {
	const key = await connectKey(signedIn.context, model, contextWindow);
	const before = (await openCodeConversations(key)).length;
	return {
		reply: replyToNextOpenCodeTurn,
		sent: async () => (await openCodeConversations(key)).slice(before),
	};
}

async function history(context: BrowserContext, workspaceId: string, botId: string) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/history`);
	expect(response.status()).toBe(200);
	return (await response.json()) as History;
}

async function kept(context: BrowserContext, workspaceId: string, botId: string) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/__test/conversation`);
	expect(response.status()).toBe(200);
	return (await response.json()) as KeptConversation;
}

async function exchange({ context, workspaceId, botId }: SignedIn, message: string, reply: string) {
	const turn = await post(context, workspaceId, botId, message);
	expect(turn.body).toContain('"status":"completed"');
	expect(streamedReply(turn.body)).toBe(reply);
}

async function longConversation(signedIn: SignedIn, route: Route, reported?: number) {
	for (const [index, message] of [FIRST, longNotes(1), longNotes(2), longNotes(3)].entries()) {
		const last = index === 3 && reported !== undefined;
		await route.reply({ deltas: ["Noted."], ...(last ? { usage: { input: reported } } : {}) });
		await exchange(signedIn, message, "Noted.");
	}
}

describe("a turn near the model's context limit", () => {
	it("counts the summary towards the account's month on an included model", async () => {
		const signedIn = await owner();
		const { context, accountId } = signedIn;
		onTestFinished(() => retireWorkersAiAccount(accountId));
		await scopeWorkersAiAccount(accountId);
		await useIncluded(context);
		const route: Route = {
			reply: (reply) => replyToNextWorkersAiTurn({ ...reply, account: accountId }),
			sent: () => workersAiConversations(accountId),
		};
		await longConversation(signedIn, route, 1_040_000);
		const { used } = await includedMonth(context);
		await route.reply({ deltas: [SUMMARY] });
		await route.reply({ deltas: ["Next: the April invoices."] });
		await exchange(signedIn, "What's next?", "Next: the April invoices.");
		expect(await route.sent()).toHaveLength(6);
		await expect.poll(async () => (await includedMonth(context)).used).toBe(used + 2 * 20);
	});

	it("compacts the model's context within the turn, and keeps the original exchange", async () => {
		const signedIn = await owner();
		const { context, workspaceId, botId } = signedIn;
		const route = await openCode(signedIn, "deepseek-v4.1-flash", 1_000_000);
		await longConversation(signedIn, route, 990_000);
		expect(await route.sent()).toHaveLength(4);

		await route.reply({ deltas: [SUMMARY] });
		await route.reply({ deltas: ["Next: the April invoices."] });
		await exchange(signedIn, "What's next?", "Next: the April invoices.");

		const [summarized, asked] = (await route.sent()).slice(4);
		expect(carried(summarized)).toContain(FIRST);
		expect(carried(asked)).toContain(SUMMARY);
		expect(carried(asked)).not.toContain(FIRST);
		expect(carried(asked)).toContain(longNotes(3));

		const { turns } = await history(context, workspaceId, botId);
		expect(turns[0]).toMatchObject({ message: FIRST, reply: "Noted.", status: "completed" });
		const { log } = await kept(context, workspaceId, botId);
		expect(log.filter((message) => message.text === FIRST)).toHaveLength(1);

		const workspace = await context.request.get(`/api/workspaces/${workspaceId}`);
		await expect(workspace.json()).resolves.toMatchObject({ running: false });
		expect(await route.sent()).toHaveLength(6);
	});
});
