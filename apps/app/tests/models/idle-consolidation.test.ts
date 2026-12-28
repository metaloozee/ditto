import type { BrowserContext } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Fact } from "../../src/bot-rpc.ts";
import type { Said } from "../auth/fake-model.ts";
import { openCodeConversations, replyToNextOpenCodeTurn } from "./opencode.ts";
import {
	botPath,
	connectKey,
	evictBot,
	openCodePair,
	owner,
	post,
	streamedReply,
} from "./owner.ts";
import {
	expectEveryRequestCounted,
	replyToNextWorkersAiTurn,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
	workersAiConversations,
} from "./workers-ai.ts";

const HOUR = 60 * 60_000;

const UNDER_150 = "The owner wants updates under 150 words.";
const PLAIN = "The owner wants updates in plain language.";
const REPORT = "The Q3 report is due Friday, November 27.";
const MERGED = "The owner wants updates under 150 words, in plain language.";

const carried = (said: Said[] = []) => said.map((message) => message.text).join("\n");

type SignedIn = Awaited<ReturnType<typeof owner>>;

async function memory({ context, workspaceId, botId }: SignedIn) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/memory`);
	expect(response.status()).toBe(200);
	return ((await response.json()) as { facts: Fact[] }).facts;
}

async function tellToRemember({ context, workspaceId, botId, accountId }: SignedIn, text: string) {
	await replyToNextWorkersAiTurn({
		account: accountId,
		calls: [{ name: "remember", arguments: { text } }],
	});
	await replyToNextWorkersAiTurn({ account: accountId, deltas: ["Noted."] });
	const turn = await post(context, workspaceId, botId, `Remember this: ${text}`);
	expect(streamedReply(turn.body)).toBe("Noted.");
}

async function exchange({ context, workspaceId, botId }: SignedIn, message: string, reply: string) {
	const turn = await post(context, workspaceId, botId, message);
	expect(turn.body).toContain('"status":"completed"');
	expect(streamedReply(turn.body)).toBe(reply);
}

async function useOnBot(
	{ context, workspaceId, botId }: SignedIn,
	override: { connectionId: string; model: string } | null,
) {
	const chosen = await context.request.put(`${botPath(workspaceId, botId)}/model`, {
		data: { override },
	});
	expect(chosen.status()).toBe(204);
}

async function idleSetting(context: BrowserContext) {
	const response = await context.request.get("/api/models/idle");
	expect(response.status()).toBe(200);
	return (await response.json()) as unknown;
}

async function letIdleBotsTidy(context: BrowserContext, on: boolean) {
	const response = await context.request.put("/api/models/idle", { data: { on } });
	expect(response.status()).toBe(204);
}

async function idleDue({ context, workspaceId, botId }: SignedIn) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/__test/idle`);
	expect(response.status()).toBe(200);
	return ((await response.json()) as { due: number | null }).due;
}

async function makeIdleRunDue({ context, workspaceId, botId }: SignedIn) {
	const response = await context.request.post(`${botPath(workspaceId, botId)}/__test/idle`);
	expect(response.status()).toBe(204);
}

async function idleRunDone(signedIn: SignedIn) {
	await expect.poll(() => idleDue(signedIn), { timeout: 20_000 }).toBeNull();
}

async function rememberingOwner() {
	const signedIn = await owner();
	onTestFinished(() => retireWorkersAiAccount(signedIn.accountId));
	await scopeWorkersAiAccount(signedIn.accountId);
	await useIncluded(signedIn.context);
	for (const text of [UNDER_150, PLAIN, REPORT]) await tellToRemember(signedIn, text);
	const key = await connectKey(signedIn.context);
	await useOnBot(signedIn, await openCodePair(signedIn.context));
	await replyToNextOpenCodeTurn({ deltas: ["You're welcome."] });
	const sent = Date.now();
	await exchange(signedIn, "Thanks.", "You're welcome.");
	const answered = Date.now();
	const calls = async () => ({
		opencode: (await openCodeConversations(key)).length,
		included: (await workersAiConversations(signedIn.accountId)).length,
	});
	return { ...signedIn, key, calls, lastTurn: { sent, answered } };
}

describe("idle memory consolidation", () => {
	it("is off by default: a due idle bot makes no model call, after eviction and reopening too", async () => {
		const remembering = await rememberingOwner();
		const { context, workspaceId, botId, lastTurn } = remembering;
		expect(await idleSetting(context)).toEqual({ on: false });

		const due = await idleDue(remembering);
		expect(due).toBeGreaterThanOrEqual(lastTurn.sent + HOUR);
		expect(due).toBeLessThanOrEqual(lastTurn.answered + HOUR);

		const facts = await memory(remembering);
		const before = await remembering.calls();
		await makeIdleRunDue(remembering);
		await evictBot(context, workspaceId, botId);
		const reopened = await context.request.get(`${botPath(workspaceId, botId)}/history`);
		expect(reopened.status()).toBe(200);
		await idleRunDone(remembering);

		expect(await remembering.calls()).toEqual(before);
		expect(await memory(remembering)).toEqual(facts);
	});

	it("once on, tidies on the owner's connection and keeps each fact's source, audience and revisions", async () => {
		const remembering = await rememberingOwner();
		const { context, key } = remembering;
		await letIdleBotsTidy(context, true);
		expect(await idleSetting(context)).toEqual({ on: true });

		const [underWords, plain, report] = await memory(remembering);
		await replyToNextOpenCodeTurn({
			deltas: [JSON.stringify({ merge: [{ facts: [1, 2], text: MERGED }], drop: [3] })],
		});
		const before = await remembering.calls();
		await makeIdleRunDue(remembering);
		await idleRunDone(remembering);

		expect(await remembering.calls()).toEqual({ ...before, opencode: before.opencode + 1 });
		const asked = carried((await openCodeConversations(key)).at(-1));
		for (const text of [UNDER_150, PLAIN, REPORT]) expect(asked).toContain(text);

		expect(await memory(remembering)).toEqual([
			{
				...underWords,
				versions: [
					...(underWords?.versions ?? []),
					{ text: MERGED, how: "tidied", at: expect.any(String) },
				],
			},
		]);
		expect(underWords?.source.kind).toBe("message");
		expect(underWords?.scope).toBe("bot");
		expect([plain, report].every((fact) => fact?.source.kind === "message")).toBe(true);

		expect(await idleSetting(context)).toEqual({
			on: true,
			last: { bot: "Ditto", at: expect.any(String), merged: 2, dropped: 1 },
		});

		await replyToNextOpenCodeTurn({ deltas: ["Done."] });
		await exchange(remembering, "Draft today's update.", "Done.");
		const remembered = carried(
			(await openCodeConversations(key))
				.at(-1)
				?.filter((message) => message.role === "system" || message.role === "developer"),
		);
		expect(remembered).toContain(MERGED);
		expect(remembered).not.toContain(PLAIN);
		expect(remembered).not.toContain(REPORT);
	});

	it("counts towards the account's month when it runs on an included model", async () => {
		const remembering = await rememberingOwner();
		const { context, accountId } = remembering;
		await useOnBot(remembering, null);
		await letIdleBotsTidy(context, true);
		const before = await remembering.calls();
		await replyToNextWorkersAiTurn({ account: accountId, deltas: ["Nothing to tidy."] });
		await makeIdleRunDue(remembering);
		await idleRunDone(remembering);
		expect(await remembering.calls()).toEqual({ ...before, included: before.included + 1 });
		await expectEveryRequestCounted(context, accountId);
	});
});
