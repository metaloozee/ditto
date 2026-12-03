// History search (#72): the owner finds an exact reference in a bot's original messages, opens
// the exchange it came from, and the bot recovers the same reference through its tool.
import type { BrowserContext, Locator } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import { open } from "../auth/visitor.ts";
import {
	addSpecialist,
	botConversation,
	botPath,
	connectKey,
	messages,
	owner,
	post,
	streamedReply,
	writeBotStored,
} from "./owner.ts";
import {
	INCLUDED_PAIR,
	replyToNextWorkersAiTurn,
	useIncluded,
	workersAiConversations,
} from "./workers-ai.ts";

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

/** Whether `locator`'s element is within the window, wholly or in part. */
const inView = (locator: Locator) =>
	locator.evaluate((element) => {
		const box = element.getBoundingClientRect();
		return box.bottom > 0 && box.top < window.innerHeight;
	});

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

	it("opens a match from find at its original exchange, then returns the reader with Esc", async () => {
		const { page, context, workspaceId, botId } = await owner();
		// The match is older than the page the conversation opens on.
		const [ticket = ""] = await seed(context, workspaceId, botId, [
			["The billing ticket is PLAT-482.", "Noted: PLAT-482, for Monday."],
			...Array.from({ length: 24 }, (_, index) => [`Note ${index}.`, `Noted ${index}.`] as const),
		]);
		await open(page, "/");
		await messages(page).getByText("Noted 23.").waitFor();
		expect(await messages(page).innerText()).not.toContain("PLAT-482");
		// Where the reader is: the middle one of the exchanges in view.
		const was = await page.evaluate(() => {
			const shown = Array.from(document.querySelectorAll<HTMLElement>("[data-message-id]")).filter(
				(item) => {
					const box = item.getBoundingClientRect();
					return box.bottom > 0 && box.top < window.innerHeight;
				},
			);
			return shown[Math.floor(shown.length / 2)]?.dataset.messageId;
		});

		const findButton = page.getByRole("button", { name: "Find in Ditto’s messages and memory" });
		await findButton.click();
		const field = page.getByRole("textbox", { name: "Find in Ditto’s messages and memory" });
		const status = page.getByRole("search").getByRole("status");
		await field.fill("invoice");
		await expect.poll(() => status.innerText()).toBe("No matches");

		await field.fill("PLAT-482");
		await expect.poll(() => status.innerText()).toBe("1 of 1");
		// The exchange opens as first written, ringed, with the reply it got.
		const exchange = page.locator(`[data-message-id="${ticket}"]`);
		await exchange.locator("[data-highlighted]").waitFor();
		expect(await exchange.innerText()).toContain("The billing ticket is PLAT-482.");
		expect(await exchange.innerText()).toContain("Noted: PLAT-482, for Monday.");
		await expect.poll(() => inView(exchange)).toBe(true);

		await field.press("Escape");
		await expect
			.poll(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label")))
			.toBe("Find in Ditto’s messages and memory");
		await expect.poll(() => inView(page.locator(`[data-message-id="${was}"]`))).toBe(true);
		expect(await inView(exchange)).toBe(false);
	});

	it("moves nothing once find closes before an older match's history has loaded", async () => {
		const { page, context, workspaceId, botId } = await owner();
		const [ticket = ""] = await seed(context, workspaceId, botId, [
			["The billing ticket is PLAT-482.", "Noted: PLAT-482."],
			...Array.from({ length: 24 }, (_, index) => [`Note ${index}.`, `Noted ${index}.`] as const),
		]);
		await open(page, "/");
		await messages(page).getByText("Noted 23.").waitFor();
		// A slow connection: the earlier page find asks for lands only once the owner has left.
		let release = () => {};
		const held = new Promise<void>((resolve) => {
			release = resolve;
		});
		let asked = false;
		await page.route("**/history?*", async (route) => {
			asked = true;
			await held;
			await route.continue();
		});

		const findIn = "Find in Ditto’s messages and memory";
		await page.getByRole("button", { name: findIn }).click();
		const field = page.getByRole("textbox", { name: findIn });
		await field.fill("PLAT-482");
		await expect.poll(() => asked).toBe(true);
		await field.press("Escape");
		release();

		const exchange = page.locator(`[data-message-id="${ticket}"]`);
		await exchange.waitFor({ state: "attached" });
		// Long enough for a ring and a smooth scroll to have started.
		await page.waitForTimeout(1_000);
		expect(await exchange.locator("[data-highlighted]").count()).toBe(0);
		expect(await inView(exchange)).toBe(false);
	});

	it("stays on the match the owner stepped to while the conversation moves on", async () => {
		const { page, context, workspaceId, botId } = await owner();
		await connectKey(context);
		await seed(context, workspaceId, botId, [
			["The billing ticket is PLAT-482.", "Noted."],
			...Array.from({ length: 24 }, (_, index) => [`Note ${index}.`, `Noted ${index}.`] as const),
			["Is PLAT-482 still open?", "Yes."],
		]);
		await open(page, "/");
		await messages(page).getByText("Is PLAT-482 still open?").waitFor();

		const findIn = "Find in Ditto’s messages and memory";
		await page.getByRole("button", { name: findIn }).click();
		const field = page.getByRole("textbox", { name: findIn });
		const status = page.getByRole("search").getByRole("status");
		await field.fill("PLAT-482");
		await expect.poll(() => status.innerText()).toBe("1 of 2");
		// Older: the first one, which loads earlier history to show it.
		await field.press("Enter");
		await expect.poll(() => status.innerText()).toBe("2 of 2");
		await page.getByText("The billing ticket is PLAT-482.").waitFor();

		// A reply arriving from another device re-renders the page; find stays where it was.
		expect((await post(context, workspaceId, botId, "Another note.")).status).toBe(200);
		await messages(page).getByText("Another note.").waitFor();
		await expect.poll(() => status.innerText()).toBe("2 of 2");
	});

	it("opens the message a remembered fact came from, from find's memory chip, however far back", async () => {
		const { page, context, workspaceId, botId } = await owner();
		await useIncluded(context);
		await replyToNextWorkersAiTurn({
			calls: [{ name: "remember", arguments: { text: "Prefers British spelling." } }],
		});
		await replyToNextWorkersAiTurn({ deltas: ["Will do."] });
		const told = await post(context, workspaceId, botId, "Use UK spelling in everything.");
		expect(streamedReply(told.body)).toBe("Will do.");
		const source = /"turnId":"([^"]+)"/.exec(told.body)?.[1] ?? "";
		// Newer exchanges push it off the page the conversation opens on.
		await seed(
			context,
			workspaceId,
			botId,
			Array.from({ length: 24 }, (_, index) => [`Note ${index}.`, `Noted ${index}.`] as const),
		);
		await open(page, "/");
		await messages(page).getByText("Noted 23.").waitFor();
		expect(await messages(page).innerText()).not.toContain("UK spelling");

		// The fact's words aren't the message's, so find has no message to step to.
		const findIn = "Find in Ditto’s messages and memory";
		await page.getByRole("button", { name: findIn }).click();
		await page.getByRole("textbox", { name: findIn }).fill("British");
		await page.getByRole("button", { name: "1 in memory" }).click();
		await page.getByRole("button", { name: "Show the message" }).click();

		const exchange = page.locator(`[data-message-id="${source}"]`);
		await exchange.locator("[data-highlighted]").waitFor();
		expect(await exchange.innerText()).toContain("Use UK spelling in everything.");
	});

	it("lets the bot recover a reference its context no longer holds with its history search tool", async () => {
		const { context, workspaceId, botId, accountId } = await owner();
		await useIncluded(context);
		// The model's transcript starts before the exchange reaches the log, as after compaction.
		expect((await context.request.get(`${botPath(workspaceId, botId)}/history`)).status()).toBe(
			200,
		);
		await seed(context, workspaceId, botId, [
			["The billing ticket is PLAT-482.", "Noted: PLAT-482."],
			["Lunch is at noon.", "Got it."],
		]);
		await expect(botConversation(context, workspaceId, botId)).resolves.toMatchObject({
			transcript: [],
		});
		const before = (await workersAiConversations(accountId)).length;

		await replyToNextWorkersAiTurn({
			calls: [{ name: "history_search", arguments: { query: "PLAT-482" }, id: "call_find" }],
		});
		await replyToNextWorkersAiTurn({ deltas: ["It was PLAT-482."] });
		const turn = await post(context, workspaceId, botId, "Which ticket was the billing one?");

		expect(streamedReply(turn.body)).toBe("It was PLAT-482.");
		const [asked = [], answered = []] = (await workersAiConversations(accountId)).slice(before);
		expect(asked.map((said) => said.text).join("\n")).not.toContain("PLAT-482");
		expect(answered.filter((said) => said.role === "tool")).toEqual([
			{
				role: "tool",
				answers: "call_find",
				text: [
					'Earlier exchanges that mention "PLAT-482", newest first:',
					"",
					"2026-11-02T09:00:00.000Z",
					"Owner: The billing ticket is PLAT-482.",
					"You: Noted: PLAT-482.",
				].join("\n"),
			},
		]);
	});

	it("quotes the matching detail of a long message to its history search tool, quoted query or not", async () => {
		const { context, workspaceId, botId, accountId } = await owner();
		await useIncluded(context);
		const long = `${"Office notes. ".repeat(100)}The Lisbon gate code is 4417.`;
		await seed(context, workspaceId, botId, [[long, "Noted."]]);

		for (const query of ['"gate code"', "gate code"]) {
			await replyToNextWorkersAiTurn({
				calls: [{ name: "history_search", arguments: { query }, id: "call_find" }],
			});
			await replyToNextWorkersAiTurn({ deltas: ["It's 4417."] });
			await post(context, workspaceId, botId, "What's the gate code?");
			const answered = (await workersAiConversations(accountId)).at(-1) ?? [];
			const [found] = answered.filter((said) => said.role === "tool");
			expect(found?.text).toContain("gate code is 4417");
		}
	});

	it("keeps search within the admitted bot, for the owner and for its tool", async () => {
		const { context, workspaceId, botId, accountId } = await owner();
		await useIncluded(context);
		await seed(context, workspaceId, botId, [["Lunch is at noon.", "Got it."]]);
		const researcher = await addSpecialist(context, workspaceId);
		const [filed] = await seed(context, workspaceId, researcher, [
			["Researcher's ticket is PLAT-482.", "Filed."],
		]);
		const other = await owner();
		await seed(other.context, other.workspaceId, other.botId, [["Mine is PLAT-482.", "Noted."]]);

		await expect(search(context, workspaceId, botId, "PLAT-482")).resolves.toEqual([]);
		await expect(search(context, workspaceId, researcher, "PLAT-482")).resolves.toEqual([
			{ turnId: filed, speaker: "owner", text: "Researcher's ticket is PLAT-482." },
		]);
		// Another account's bot is out of reach, through its workspace or through this one.
		for (const path of [
			botPath(other.workspaceId, other.botId),
			botPath(workspaceId, other.botId),
		]) {
			const foreign = await context.request.get(`${path}/search?q=PLAT-482`);
			expect(foreign.status()).toBe(404);
		}

		const before = (await workersAiConversations(accountId)).length;
		await replyToNextWorkersAiTurn({
			calls: [{ name: "history_search", arguments: { query: "PLAT-482" }, id: "call_find" }],
		});
		await replyToNextWorkersAiTurn({ deltas: ["I have no ticket on record."] });
		const turn = await post(context, workspaceId, botId, "Which ticket did we file?");

		expect(streamedReply(turn.body)).toBe("I have no ticket on record.");
		const [, answered = []] = (await workersAiConversations(accountId)).slice(before);
		expect(answered.filter((said) => said.role === "tool")).toEqual([
			{
				role: "tool",
				answers: "call_find",
				text: 'Nothing earlier in this conversation mentions "PLAT-482".',
			},
		]);
	});
});
