// A long conversation stays usable on its pair: near the selected model's context limit, the
// turn compacts the model's working context before it asks, and the original exchanges stay
// in the bot's history. Reported usage stands in for a context that really is that long.
import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { History } from "../../src/bot-rpc.ts";
import type { KeptConversation } from "../../src/lib/test-stage.ts";
import type { ModelReply, Said } from "../auth/fake-model.ts";
import {
	chatgptConversations,
	chatgptCredential,
	chatgptRequests,
	replyToNextChatGPTTurn,
} from "./chatgpt.ts";
import { openCodeConversations, replyToNextOpenCodeTurn } from "./opencode.ts";
import { botPath, chooseDefault, connectKey, owner, post, streamedReply } from "./owner.ts";
import { replyToNextWorkersAiTurn, useIncluded, workersAiConversations } from "./workers-ai.ts";

/**
 * An owner's message long enough that a few of them fill what a summary keeps verbatim, about
 * 20,000 tokens, and short enough for one turn.
 */
const longNotes = (part: number) =>
	`Notes, part ${part}: ${"the invoices reconcile ".repeat(1_250).trim()}.`;

/** The task the first turn names, and where it is tracked. */
const TASK = "PLAT-482";
const LINK = "https://tracker.example/tasks/PLAT-482?view=board";
const FIRST = `The task is ${TASK}, tracked at ${LINK}. Start with the March invoices.`;

/** A summary that keeps neither the task ID nor the link, as a model's might. */
const SUMMARY = "Reconciling the March invoices.";

/** Everything a request carried, as one text. */
const carried = (said: Said[] = []) => said.map((message) => message.text).join("\n");

/** A route's controls: script its next reply, and read the requests it got in this test. */
type Route = { reply(reply: ModelReply): Promise<void>; sent(): Promise<Said[][]> };

type SignedIn = Awaited<ReturnType<typeof owner>>;

async function openCode(signedIn: SignedIn, model: string): Promise<Route> {
	const key = await connectKey(signedIn.context, model);
	const before = (await openCodeConversations(key)).length;
	return {
		reply: replyToNextOpenCodeTurn,
		sent: async () => (await openCodeConversations(key)).slice(before),
	};
}

async function included(signedIn: SignedIn): Promise<Route> {
	await useIncluded(signedIn.context);
	return {
		reply: replyToNextWorkersAiTurn,
		sent: () => workersAiConversations(signedIn.accountId),
	};
}

/** The owner's ChatGPT plan on `model`, and the token its requests carry. */
async function chatgpt(signedIn: SignedIn, model: string) {
	const credential = await chatgptCredential();
	const imported = await signedIn.context.request.post("/api/models/chatgpt", {
		data: { credential },
	});
	expect(imported.status()).toBe(204);
	await chooseDefault(signedIn.context, { connectionId: "chatgpt", model });
	const route: Route = {
		reply: replyToNextChatGPTTurn,
		sent: () => chatgptConversations(credential.access),
	};
	return { route, token: credential.access };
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

/** Sends `message` and expects the turn to complete with `reply`. */
async function exchange({ context, workspaceId, botId }: SignedIn, message: string, reply: string) {
	const turn = await post(context, workspaceId, botId, message);
	expect(turn.body).toContain('"status":"completed"');
	expect(streamedReply(turn.body)).toBe(reply);
}

/**
 * Names the task, then sends long notes, each answered "Noted.". The last answer reports
 * `reported` input tokens, if given, as a provider would for a context that long.
 */
async function longConversation(signedIn: SignedIn, route: Route, reported?: number) {
	for (const [index, message] of [FIRST, longNotes(1), longNotes(2), longNotes(3)].entries()) {
		const last = index === 3 && reported !== undefined;
		await route.reply({ deltas: ["Noted."], ...(last ? { usage: { input: reported } } : {}) });
		await exchange(signedIn, message, "Noted.");
	}
}

/** The IDs of the tool calls a request carried, and of the calls its tool results answer. */
function toolPairs(said: Said[] = []) {
	return {
		calls: said.flatMap((message) => message.calls ?? []).map((call) => call.id),
		answers: said.flatMap((message) => (message.answers ? [message.answers] : [])),
	};
}

const images = (said: Said[] = []) => said.reduce((sum, message) => sum + (message.images ?? 0), 0);

describe("a turn near the model's context limit", () => {
	it("compacts the model's context within the turn, and keeps the original exchange", async () => {
		const signedIn = await owner();
		const { context, workspaceId, botId } = signedIn;
		const route = await openCode(signedIn, "deepseek-v4.1-flash");
		// 990,000 tokens is past what deepseek-v4.1-flash's 1,000,000 leave for an answer.
		await longConversation(signedIn, route, 990_000);
		expect(await route.sent()).toHaveLength(4);

		await route.reply({ deltas: [SUMMARY] });
		await route.reply({ deltas: ["Next: the April invoices."] });
		await exchange(signedIn, "What's next?", "Next: the April invoices.");

		// One request summarized the start of the conversation; the next asked from the summary.
		const [summarized, asked] = (await route.sent()).slice(4);
		expect(carried(summarized)).toContain(FIRST);
		expect(carried(asked)).toContain(SUMMARY);
		expect(carried(asked)).not.toContain(FIRST);
		expect(carried(asked)).toContain(longNotes(3));

		// The owner still finds the original exchange word for word.
		const { turns } = await history(context, workspaceId, botId);
		expect(turns[0]).toMatchObject({ message: FIRST, reply: "Noted.", status: "completed" });
		const { log } = await kept(context, workspaceId, botId);
		expect(log.filter((message) => message.text === FIRST)).toHaveLength(1);

		// Compaction was the turn's own work: the computer stayed stopped, and nothing ran after.
		const workspace = await context.request.get(`/api/workspaces/${workspaceId}`);
		await expect(workspace.json()).resolves.toMatchObject({ running: false });
		expect(await route.sent()).toHaveLength(6);
	});

	it("compacts on the ChatGPT plan with requests its plan-usage flow admits", async () => {
		const signedIn = await owner();
		const { route, token } = await chatgpt(signedIn, "gpt-5.5");
		// 265,000 tokens is past what gpt-5.5's 272,000 leave for an answer.
		await longConversation(signedIn, route, 265_000);

		await route.reply({ deltas: [SUMMARY] });
		await route.reply({ deltas: ["Next: the April invoices."] });
		await exchange(signedIn, "What's next?", "Next: the April invoices.");

		const [summarized, asked] = (await chatgptRequests(token)).slice(4);
		expect(carried(summarized?.said)).toContain(FIRST);
		expect(carried(asked?.said)).toContain(SUMMARY);
		expect(carried(asked?.said)).not.toContain(FIRST);
		for (const request of [summarized, asked]) {
			expect(request?.roles).not.toContain("system");
		}
	});

	it("continues with the exact task ID and link the summary left out", async () => {
		const signedIn = await owner();
		const route = await openCode(signedIn, "deepseek-v4.1-flash");
		await longConversation(signedIn, route, 990_000);

		await route.reply({ deltas: [SUMMARY] });
		await route.reply({ deltas: [`Still on ${TASK}.`] });
		await exchange(signedIn, "Which task are we on, and where is it tracked?", `Still on ${TASK}.`);

		const asked = (await route.sent()).at(-1);
		expect(carried(asked)).not.toContain(FIRST);
		expect(carried(asked)).toContain(TASK);
		expect(carried(asked)).toContain(LINK);
	});

	it("uses the budget of the model the bot switched to", async () => {
		const signedIn = await owner();
		const { context, workspaceId, botId } = signedIn;
		const route = await openCode(signedIn, "gpt-6-luna");
		// 990,000 tokens leave room for an answer in gpt-6-luna's 1,050,000.
		await longConversation(signedIn, route, 990_000);
		await route.reply({ deltas: ["The April invoices."], usage: { input: 990_000 } });
		await exchange(signedIn, "What's next?", "The April invoices.");
		expect(await route.sent()).toHaveLength(5);

		// deepseek-v4.1-flash's 1,000,000 don't.
		const switched = await context.request.put(`${botPath(workspaceId, botId)}/model`, {
			data: { override: { connectionId: "opencode", model: "deepseek-v4.1-flash" } },
		});
		expect(switched.status()).toBe(204);
		await route.reply({ deltas: [SUMMARY] });
		await route.reply({ deltas: ["Then May."] });
		await exchange(signedIn, "And after that?", "Then May.");
		const [summarized, asked] = (await route.sent()).slice(5);
		expect(carried(summarized)).toContain(FIRST);
		expect(carried(asked)).not.toContain(FIRST);
		expect(carried(asked)).toContain(TASK);
	});

	it("keeps tool calls with their results, and leaves earlier screenshots out", async () => {
		const signedIn = await owner();
		const { context, workspaceId, botId } = signedIn;
		const route = await included(signedIn);
		await longConversation(signedIn, route);

		// The turn that takes a screenshot sees it.
		await route.reply({ calls: [{ name: "test_screenshot", id: "call_shot" }] });
		await route.reply({ calls: [{ name: "current_time", id: "call_time" }] });
		// 1,040,000 tokens is past what the included model's 1,048,576 leave for an answer.
		await route.reply({ deltas: ["Captured."], usage: { input: 1_040_000 } });
		await exchange(signedIn, "Screenshot the billing page and note the time.", "Captured.");
		const shooting = (await route.sent()).slice(-2);
		expect(shooting.map(images)).toEqual([1, 1]);

		// A later turn compacts. Its request keeps that turn's calls with their results, but not
		// the screenshot.
		const before = (await route.sent()).length;
		await route.reply({ deltas: [SUMMARY] });
		await route.reply({ deltas: ["The billing page is captured."] });
		await exchange(signedIn, "Where are we?", "The billing page is captured.");
		const [summarized, asked] = (await route.sent()).slice(before);
		expect(carried(summarized)).toContain(FIRST);
		expect(carried(asked)).not.toContain(FIRST);
		expect(toolPairs(asked)).toEqual({
			calls: ["call_shot", "call_time"],
			answers: ["call_shot", "call_time"],
		});
		expect(images(asked)).toBe(0);
		expect(carried(asked)).toContain(TASK);
		expect(carried(asked)).toContain("left out");

		// The screenshot itself is still kept.
		expect((await kept(context, workspaceId, botId)).images).toBe(1);
	});
});
