// History search (#72): the owner finds an exact reference in a bot's original messages, opens
// the exchange it came from, and the bot recovers the same reference through its tool.
import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import { botPath, owner, writeBotStored } from "./owner.ts";
import { INCLUDED_PAIR } from "./workers-ai.ts";

/**
 * Stores `exchanges` as turns an earlier version of the bot kept, a minute apart, and carries
 * them into its log. Answers their turn IDs, oldest first.
 */
async function seed(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	exchanges: readonly (readonly [message: string, reply: string])[],
) {
	const turns = exchanges.map(([message, reply], index): Turn => {
		const startedAt = new Date(Date.UTC(2026, 10, 2, 9, index)).toISOString();
		return {
			id: crypto.randomUUID(),
			pair: INCLUDED_PAIR,
			message,
			reply,
			status: "completed",
			startedAt,
			endedAt: startedAt,
		};
	});
	await writeBotStored(
		context,
		workspaceId,
		botId,
		Object.fromEntries(turns.map((turn) => [`turn:${turn.id}`, turn])),
	);
	const upgraded = await context.request.post(`${botPath(workspaceId, botId)}/__test/upgrade`);
	expect(upgraded.status()).toBe(204);
	return turns.map((turn) => turn.id);
}

/** What the owner's search of the bot's messages answers: who said what, newest first. */
async function search(context: BrowserContext, workspaceId: string, botId: string, query: string) {
	const response = await context.request.get(
		`${botPath(workspaceId, botId)}/search?q=${encodeURIComponent(query)}`,
	);
	expect(response.status(), await response.text()).toBe(200);
	const { messages } = (await response.json()) as {
		messages: { turnId: string; speaker: string; text: string }[];
	};
	return messages.map(({ turnId, speaker, text }) => ({ turnId, speaker, text }));
}

describe("history search", () => {
	it("finds an exact task ID, URL or quoted phrase in the bot's original messages, newest first", async () => {
		const { context, workspaceId, botId } = await owner();
		const [ticket, link, quote] = await seed(context, workspaceId, botId, [
			["The billing ticket is PLAT-482.", "Noted: PLAT-482."],
			["The spec is at https://docs.example.com/specs/billing?v=2#limits.", "Saved the link."],
			['Priya said "ship it before the freeze" in standup.', "Understood."],
			["What else is open?", "Nothing else."],
		]);

		await expect(search(context, workspaceId, botId, "plat-482")).resolves.toEqual([
			{ turnId: ticket, speaker: "bot", text: "Noted: PLAT-482." },
			{ turnId: ticket, speaker: "owner", text: "The billing ticket is PLAT-482." },
		]);
		await expect(
			search(context, workspaceId, botId, "https://docs.example.com/specs/billing?v=2#limits"),
		).resolves.toEqual([
			{
				turnId: link,
				speaker: "owner",
				text: "The spec is at https://docs.example.com/specs/billing?v=2#limits.",
			},
		]);
		await expect(
			search(context, workspaceId, botId, '"ship it before the freeze"'),
		).resolves.toEqual([
			{
				turnId: quote,
				speaker: "owner",
				text: 'Priya said "ship it before the freeze" in standup.',
			},
		]);
		await expect(search(context, workspaceId, botId, "invoice")).resolves.toEqual([]);
	});
});
