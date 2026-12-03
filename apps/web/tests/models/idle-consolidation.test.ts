// Idle memory consolidation: a bot whose owner hasn't messaged it for an hour may start one
// short request on its own model to merge duplicate facts and drop stale ones, but only once
// the owner opts in for the account. The due time is read from the bot and then brought
// forward, so no test waits an hour; upstream request counts show what each idle period cost.
import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Fact } from "../../src/bot-rpc.ts";
import type { Said } from "../auth/fake-model.ts";
import { openCodeConversations, replyToNextOpenCodeTurn } from "./opencode.ts";
import { botPath, connectKey, evictBot, owner, post, streamedReply } from "./owner.ts";
import { replyToNextWorkersAiTurn, useIncluded, workersAiConversations } from "./workers-ai.ts";

const HOUR = 60 * 60_000;

const UNDER_150 = "The owner wants updates under 150 words.";
const PLAIN = "The owner wants updates in plain language.";
const REPORT = "The Q3 report is due Friday, November 27.";
const MERGED = "The owner wants updates under 150 words, in plain language.";

/** Everything a request carried, as one text. */
const carried = (said: Said[] = []) => said.map((message) => message.text).join("\n");

type SignedIn = Awaited<ReturnType<typeof owner>>;

/** What the bot remembers, as the owner reads it. */
async function memory({ context, workspaceId, botId }: SignedIn) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/memory`);
	expect(response.status()).toBe(200);
	return ((await response.json()) as { facts: Fact[] }).facts;
}

/** A turn of the owner's in which the model saves `text`, then answers "Noted.". */
async function tellToRemember({ context, workspaceId, botId }: SignedIn, text: string) {
	await replyToNextWorkersAiTurn({ calls: [{ name: "remember", arguments: { text } }] });
	await replyToNextWorkersAiTurn({ deltas: ["Noted."] });
	const turn = await post(context, workspaceId, botId, `Remember this: ${text}`);
	expect(streamedReply(turn.body)).toBe("Noted.");
}

/** Sends `message` and expects the turn to complete with `reply`. */
async function exchange({ context, workspaceId, botId }: SignedIn, message: string, reply: string) {
	const turn = await post(context, workspaceId, botId, message);
	expect(turn.body).toContain('"status":"completed"');
	expect(streamedReply(turn.body)).toBe(reply);
}

/** Moves the bot onto `override`, or back to the account's default with null. */
async function useOnBot(
	{ context, workspaceId, botId }: SignedIn,
	override: { connectionId: string; model: string } | null,
) {
	const chosen = await context.request.put(`${botPath(workspaceId, botId)}/model`, {
		data: { override },
	});
	expect(chosen.status()).toBe(204);
}

/** The account's idle-bots setting, as Settings reads it. */
async function idleSetting(context: BrowserContext) {
	const response = await context.request.get("/api/models/idle");
	expect(response.status()).toBe(200);
	return (await response.json()) as unknown;
}

async function letIdleBotsTidy(context: BrowserContext, on: boolean) {
	const response = await context.request.put("/api/models/idle", { data: { on } });
	expect(response.status()).toBe(204);
}

/** When the bot's next idle run is due, in epoch milliseconds, or null when none is. */
async function idleDue({ context, workspaceId, botId }: SignedIn) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/__test/idle`);
	expect(response.status()).toBe(200);
	return ((await response.json()) as { due: number | null }).due;
}

/** Brings the bot's idle run forward to now, as if the hour had passed. */
async function makeIdleRunDue({ context, workspaceId, botId }: SignedIn) {
	const response = await context.request.post(`${botPath(workspaceId, botId)}/__test/idle`);
	expect(response.status()).toBe(204);
}

/** Waits until the due idle run has run and nothing is due any more. */
async function idleRunDone(signedIn: SignedIn) {
	await expect.poll(() => idleDue(signedIn), { timeout: 20_000 }).toBeNull();
}

/**
 * An owner whose Ditto remembers two updates preferences that belong together and a deadline
 * that has passed, saved in turns on the included model, and then runs on the owner's OpenCode
 * key, where it answered one more message.
 */
async function rememberingOwner() {
	const signedIn = await owner();
	await useIncluded(signedIn.context);
	for (const text of [UNDER_150, PLAIN, REPORT]) await tellToRemember(signedIn, text);
	const key = await connectKey(signedIn.context);
	await useOnBot(signedIn, { connectionId: "opencode", model: "deepseek-v4.1-flash" });
	await replyToNextOpenCodeTurn({ deltas: ["You're welcome."] });
	const sent = Date.now();
	await exchange(signedIn, "Thanks.", "You're welcome.");
	const answered = Date.now();
	/** How many requests each of the owner's model routes got so far. */
	const calls = async () => ({
		opencode: (await openCodeConversations(key)).length,
		included: (await workersAiConversations(signedIn.accountId)).length,
	});
	return { ...signedIn, key, calls, lastTurn: { sent, answered } };
}

/** An owner's message long enough that a few of them fill what a summary keeps verbatim. */
const longNotes = (part: number) =>
	`Notes, part ${part}: ${"the invoices reconcile ".repeat(1_250).trim()}.`;

describe("idle memory consolidation", () => {
	it("is off by default: a due idle bot makes no model call, after eviction and reopening too", async () => {
		const remembering = await rememberingOwner();
		const { context, workspaceId, botId, lastTurn } = remembering;
		expect(await idleSetting(context)).toEqual({ on: false });

		// The idle run falls due an hour after the owner's last turn.
		const due = await idleDue(remembering);
		expect(due).toBeGreaterThanOrEqual(lastTurn.sent + HOUR);
		expect(due).toBeLessThanOrEqual(lastTurn.answered + HOUR);

		const facts = await memory(remembering);
		const before = await remembering.calls();
		await makeIdleRunDue(remembering);
		await evictBot(context, workspaceId, botId);
		// The owner opens the conversation again.
		const reopened = await context.request.get(`${botPath(workspaceId, botId)}/history`);
		expect(reopened.status()).toBe(200);
		await idleRunDone(remembering);

		expect(await remembering.calls()).toEqual(before);
		expect(await memory(remembering)).toEqual(facts);
	});

	it("wakes a bot that went idle while off once the owner switches it on", async () => {
		const remembering = await rememberingOwner();
		await makeIdleRunDue(remembering);
		await idleRunDone(remembering);

		await letIdleBotsTidy(remembering.context, true);
		const due = await idleDue(remembering);
		expect(due).toBeGreaterThan(Date.now() + HOUR - 60_000);
	});

	it("keeps the owner's Undo when a tidy-up finds nothing to change", async () => {
		const remembering = await rememberingOwner();
		const { context, workspaceId, botId } = remembering;
		await letIdleBotsTidy(context, true);
		const [, , report] = await memory(remembering);
		const forgot = await context.request.delete(
			`${botPath(workspaceId, botId)}/memory/${report?.id}`,
		);
		expect(forgot.status()).toBe(200);
		const { change } = (await forgot.json()) as { change: { id: string } };

		await replyToNextOpenCodeTurn({ deltas: [JSON.stringify({ merge: [], drop: [] })] });
		await makeIdleRunDue(remembering);
		await idleRunDone(remembering);

		const undone = await context.request.post(`${botPath(workspaceId, botId)}/memory/undo`, {
			data: { change: change.id },
		});
		expect(undone.status()).toBe(200);
		expect((await memory(remembering)).map((fact) => fact.forgotten)).toEqual([
			false,
			false,
			false,
		]);
	});

	it("once on, tidies on the owner's connection and keeps each fact's source, audience and revisions", async () => {
		const remembering = await rememberingOwner();
		const { context, key } = remembering;
		await letIdleBotsTidy(context, true);
		expect(await idleSetting(context)).toEqual({ on: true });

		const [underWords, plain, report] = await memory(remembering);
		// The model merges the two preferences and drops the deadline that has passed.
		await replyToNextOpenCodeTurn({
			deltas: [JSON.stringify({ merge: [{ facts: [1, 2], text: MERGED }], drop: [3] })],
		});
		const before = await remembering.calls();
		await makeIdleRunDue(remembering);
		await idleRunDone(remembering);

		// One request, on the owner's OpenCode key, carrying the facts it tidied.
		expect(await remembering.calls()).toEqual({ ...before, opencode: before.opencode + 1 });
		const asked = carried((await openCodeConversations(key)).at(-1));
		for (const text of [UNDER_150, PLAIN, REPORT]) expect(asked).toContain(text);

		// The merged fact is the first one, with its source, audience and every earlier version,
		// and the merge as its newest version.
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

		// Settings tells the owner what the run did.
		expect(await idleSetting(context)).toEqual({
			on: true,
			last: { bot: "Ditto", at: expect.any(String), merged: 2, dropped: 1 },
		});

		// The next turn's model works from the tidied memory.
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

	it("once switched back off, later idle periods make no call, and requested turns still save and compact", async () => {
		const remembering = await rememberingOwner();
		const { context, accountId } = remembering;
		await letIdleBotsTidy(context, true);
		await replyToNextOpenCodeTurn({ deltas: [JSON.stringify({ merge: [], drop: [] })] });
		let before = await remembering.calls();
		await makeIdleRunDue(remembering);
		await idleRunDone(remembering);
		expect(await remembering.calls()).toEqual({ ...before, opencode: before.opencode + 1 });

		await letIdleBotsTidy(context, false);
		expect(await idleSetting(context)).toMatchObject({ on: false });

		// While off, the owner's own turns still save to memory, on the included model.
		await useOnBot(remembering, null);
		const MONDAYS = "The owner wants updates on Mondays.";
		await tellToRemember(remembering, MONDAYS);
		expect((await memory(remembering)).at(-1)?.versions).toEqual([
			{ text: MONDAYS, how: "saved", at: expect.any(String) },
		]);

		// And a turn near the model's context limit still compacts it first.
		const FIRST = "The task is PLAT-482. Start with the March invoices.";
		for (const [index, message] of [FIRST, longNotes(1), longNotes(2), longNotes(3)].entries()) {
			// 1,040,000 tokens is past what the included model's 1,048,576 leave for an answer.
			const usage = index === 3 ? { usage: { input: 1_040_000 } } : {};
			await replyToNextWorkersAiTurn({ deltas: ["Noted."], ...usage });
			await exchange(remembering, message, "Noted.");
		}
		const compacting = (await workersAiConversations(accountId)).length;
		await replyToNextWorkersAiTurn({ deltas: ["Reconciling the March invoices."] });
		await replyToNextWorkersAiTurn({ deltas: ["Next: the April invoices."] });
		await exchange(remembering, "What's next?", "Next: the April invoices.");
		const [summarized, asked] = (await workersAiConversations(accountId)).slice(compacting);
		expect(carried(summarized)).toContain(FIRST);
		expect(carried(asked)).not.toContain(FIRST);

		// The idle period after that turn passes without a call.
		expect(await idleDue(remembering)).not.toBeNull();
		before = await remembering.calls();
		await makeIdleRunDue(remembering);
		await idleRunDone(remembering);
		expect(await remembering.calls()).toEqual(before);
	}, 90_000);
});
