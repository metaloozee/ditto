// A corrected fact and the original exchange (#77): the owner gives Ditto a deadline, corrects
// it, and the conversation is compacted and moves to another pair. The current deadline is the
// corrected one; what the owner first said is still found, as first written, with the exchange
// it came from. Saving and searching are tool calls, so those turns run on the included model;
// the turn after the switch runs on OpenCode, which is offered no tools.
import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Fact, History } from "../../src/bot-rpc.ts";
import type { ModelReply, Said } from "../auth/fake-model.ts";
import { openCodeConversations, replyToNextOpenCodeTurn } from "./opencode.ts";
import {
	addSpecialist,
	botPath,
	connectKey,
	evictBot,
	owner,
	post,
	streamedReply,
} from "./owner.ts";
import { replyToNextWorkersAiTurn, useIncluded, workersAiConversations } from "./workers-ai.ts";

const ORIGINAL = "Our launch deadline is May 5. Please remember it.";
const CORRECTION = "Correction: the launch deadline is May 12, not May 5.";
const SAVED = "The launch deadline is May 5.";
const CORRECTED = "The launch deadline is May 12.";

/** A summary that names no date, as a model's might. */
const SUMMARY = "Planning the launch and reconciling invoices.";

/**
 * An owner's message long enough that a few of them fill what a summary keeps verbatim, about
 * 20,000 tokens, and short enough for one turn.
 */
const longNotes = (part: number) =>
	`Notes, part ${part}: ${"the invoices reconcile ".repeat(1_250).trim()}.`;

/** Everything a request carried, as one text. */
const carried = (said: Said[] = []) => said.map((message) => message.text).join("\n");

/** What a request carried in its system prompt. */
const system = (said: Said[] = []) => carried(said.filter((message) => message.role === "system"));

/** The turn ID a turn's SSE stream started with. */
const turnIdOf = (body: string) => /"turnId":"([^"]+)"/.exec(body)?.[1] ?? "";

type SignedIn = Awaited<ReturnType<typeof owner>>;

/**
 * Sends `message` to `botId` through the owner's turn route, the included model answering each
 * request with `replies` in order, and expects the turn to complete with the last one's words.
 */
async function included(
	{ context, workspaceId }: SignedIn,
	botId: string,
	message: string,
	replies: ModelReply[],
) {
	for (const reply of replies) await replyToNextWorkersAiTurn(reply);
	const turn = await post(context, workspaceId, botId, message);
	expect(turn.body).toContain('"status":"completed"');
	expect(streamedReply(turn.body)).toBe(replies.at(-1)?.deltas?.join("") ?? "");
	return turn;
}

async function memory(context: BrowserContext, workspaceId: string, botId: string) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/memory`);
	expect(response.status()).toBe(200);
	return ((await response.json()) as { facts: Fact[] }).facts;
}

async function profile(context: BrowserContext, workspaceId: string) {
	const response = await context.request.get(`/api/workspaces/${workspaceId}/profile`);
	expect(response.status()).toBe(200);
	return ((await response.json()) as { facts: Fact[] }).facts;
}

async function history(context: BrowserContext, workspaceId: string, botId: string) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/history`);
	expect(response.status()).toBe(200);
	return (await response.json()) as History;
}

async function switchPair(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	override: { connectionId: string; model: string } | null,
) {
	const switched = await context.request.put(`${botPath(workspaceId, botId)}/model`, {
		data: { override },
	});
	expect(switched.status()).toBe(204);
}

describe("a corrected fact and the original exchange", () => {
	it("answers the corrected deadline after compaction and a switch, and finds the original as first said", async () => {
		const signedIn = await owner();
		const { context, accountId, workspaceId, botId } = signedIn;
		const key = await connectKey(context);
		await useIncluded(context);
		const researcher = await addSpecialist(context, workspaceId);

		// May 5, then the correction: the model replaces what it saved.
		const told = await included(signedIn, botId, ORIGINAL, [
			{ calls: [{ name: "remember", arguments: { text: SAVED } }] },
			{ deltas: ["Noted: May 5."] },
		]);
		const original = turnIdOf(told.body);
		await included(signedIn, botId, CORRECTION, [
			{ calls: [{ name: "remember", arguments: { text: CORRECTED, replaces: SAVED } }] },
			{ deltas: ["Updated: May 12."] },
		]);
		const corrected = [
			{
				id: expect.any(String),
				scope: "bot",
				source: { kind: "message", turnId: original, at: expect.any(String) },
				unverified: false,
				forgotten: false,
				versions: [
					{ text: SAVED, how: "saved", at: expect.any(String) },
					{ text: CORRECTED, how: "saved", at: expect.any(String) },
				],
			},
		];
		expect(await memory(context, workspaceId, botId)).toEqual(corrected);

		// The conversation grows past what the included model leaves for an answer, so the next
		// turn compacts the exchanges away.
		for (const part of [1, 2, 3]) {
			await included(signedIn, botId, longNotes(part), [
				{ deltas: ["Noted."], ...(part === 3 ? { usage: { input: 1_040_000 } } : {}) },
			]);
		}
		const beforeCompaction = (await workersAiConversations(accountId)).length;
		await included(signedIn, botId, "Where are we?", [
			{ deltas: [SUMMARY] },
			{ deltas: ["On the launch plan."] },
		]);
		const [summarized, compacted] = (await workersAiConversations(accountId)).slice(
			beforeCompaction,
		);
		expect(carried(summarized)).toContain(ORIGINAL);
		expect(carried(compacted)).toContain(SUMMARY);
		expect(carried(compacted)).not.toContain("May 5");
		expect(system(compacted)).toContain(CORRECTED);

		// The next turn runs on another pair, after the conversation is reopened.
		await switchPair(context, workspaceId, botId, {
			connectionId: "opencode",
			model: "deepseek-v4.1-flash",
		});
		await evictBot(context, workspaceId, botId);
		const reopened = await history(context, workspaceId, botId);
		expect(reopened.turns.slice(0, 2)).toMatchObject([
			{ id: original, message: ORIGINAL, reply: "Noted: May 5." },
			{ message: CORRECTION, reply: "Updated: May 12." },
		]);
		const [told5, told12] = reopened.turns;

		const beforeSwitch = (await openCodeConversations(key)).length;
		await replyToNextOpenCodeTurn({ deltas: ["May 12."] });
		const current = await post(context, workspaceId, botId, "What's the launch deadline now?");
		expect(current.body).toContain('"connectionId":"opencode"');
		expect(streamedReply(current.body)).toBe("May 12.");
		const [asked, ...more] = (await openCodeConversations(key)).slice(beforeSwitch);
		expect(more).toEqual([]);
		expect(system(asked)).toContain(CORRECTED);
		expect(carried(asked)).toContain(SUMMARY);
		expect(carried(asked)).not.toContain("May 5");

		// What the owner first said comes from the log, as first written, with its exchange.
		await switchPair(context, workspaceId, botId, null);
		const beforeRecall = (await workersAiConversations(accountId)).length;
		await included(signedIn, botId, "What did I originally say the deadline was?", [
			{ calls: [{ name: "history_search", arguments: { query: "launch deadline" }, id: "find" }] },
			{ deltas: ["You first said May 5, then corrected it to May 12."] },
		]);
		const [, answered] = (await workersAiConversations(accountId)).slice(beforeRecall);
		const [found] = (answered ?? []).filter((said) => said.role === "tool");
		expect(found?.answers).toBe("find");
		const first = [told5?.startedAt, `Owner: ${ORIGINAL}`, "You: Noted: May 5."].join("\n");
		const then = [told12?.startedAt, `Owner: ${CORRECTION}`, "You: Updated: May 12."].join("\n");
		expect(found?.text).toContain(first);
		expect(found?.text.indexOf(then)).toBeLessThan(found?.text.indexOf(first) ?? -1);

		// Finding the original changed nothing the bot uses: the correction stands.
		expect(system(answered)).toContain(CORRECTED);
		expect(system(answered)).not.toContain("May 5");
		expect(await memory(context, workspaceId, botId)).toEqual(corrected);

		// The fact stays Ditto's own: not in the team's profile, not known to Researcher.
		expect(await profile(context, workspaceId)).toEqual([]);
		expect(await memory(context, workspaceId, researcher)).toEqual([]);
		const beforeResearcher = (await workersAiConversations(accountId)).length;
		await included(signedIn, researcher, "When is the launch deadline?", [
			{ calls: [{ name: "history_search", arguments: { query: "launch deadline" }, id: "find" }] },
			{ deltas: ["I don't know it."] },
		]);
		const researched = (await workersAiConversations(accountId)).slice(beforeResearcher);
		expect(researched.map(carried).join("\n")).not.toMatch(/May (5|12)/);
		expect(researched.at(-1)?.filter((said) => said.role === "tool")).toEqual([
			{
				role: "tool",
				answers: "find",
				text: 'Nothing earlier in this conversation mentions "launch deadline".',
			},
		]);
	}, 120_000);
});
