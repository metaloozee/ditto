// A long conversation stays usable on its pair: near the selected model's context limit, the
// turn compacts the model's working context before it asks, and the original exchanges stay
// in the bot's history. Reported usage stands in for a context that really is that long.
import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { History } from "../../src/bot-rpc.ts";
import type { KeptConversation } from "../../src/lib/test-stage.ts";
import type { ModelReply, Said } from "../auth/fake-model.ts";
import { openCodeConversations, replyToNextOpenCodeTurn } from "./opencode.ts";
import { botPath, connectKey, owner, post, streamedReply } from "./owner.ts";

/**
 * An owner's message long enough that a few of them fill what a summary keeps verbatim, about
 * 20,000 tokens, and short enough for one turn.
 */
const longNotes = (part: number) =>
	`Notes, part ${part}: ${"the invoices reconcile ".repeat(1_250).trim()}.`;

/** The first turn, which names the task and where it is tracked. */
const FIRST =
	"The task is PLAT-482, tracked at https://tracker.example/tasks/PLAT-482. Start with the March invoices.";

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
});
