// The page follows its bot's conversation over one WebSocket per open page. These cut that
// socket as a dropped network would, and check what the owner sees when it comes back.
import type { Page, WebSocketRoute } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { Pair } from "../../src/lib/model-access.ts";
import { open } from "../auth/visitor.ts";
import { chatgptCredential } from "./chatgpt.ts";
import {
	openCodeAsked,
	openCodeTurnHungUp,
	releaseOpenCodeTurn,
	replyToNextOpenCodeTurn,
} from "./opencode.ts";
import {
	botStored,
	chooseDefault,
	connectKey,
	evictBot,
	messages,
	owner,
	post,
	PROBE,
	send,
	writeBotStored,
} from "./owner.ts";

const CHATGPT: Pair = { connectionId: "chatgpt", model: "gpt-5.5" };
const RECONNECTING = "Reconnecting. Ditto is still writing.";
const OFFLINE = "You’re offline. Ditto keeps writing, and the rest appears when you’re back.";

/**
 * Lets the test cut `page`'s conversation socket and keep it from coming back until restored,
 * as a network that drops would. `joined` counts the sockets that reached the bot.
 */
async function cuttable(page: Page) {
	let down = false;
	let joined = 0;
	const live = new Set<WebSocketRoute>();
	await page.routeWebSocket(/\/bots\/[a-z0-9-]+\/socket/, (socket) => {
		if (down) {
			void socket.close();
			return;
		}
		socket.connectToServer();
		joined += 1;
		live.add(socket);
		socket.onClose(() => live.delete(socket));
	});
	return {
		joined: () => joined,
		async cut() {
			down = true;
			await Promise.all([...live].map((socket) => socket.close()));
			live.clear();
		},
		restore() {
			down = false;
		},
	};
}

/** What each turn asked OpenCode, leaving out probes and the key check. */
const turnsAsked = async (key: string) =>
	(await openCodeAsked(key)).filter((asked) => asked !== PROBE);

/** The bot's turns, as it stored them. */
async function storedTurns(page: Page, workspaceId: string, botId: string) {
	const stored = await botStored(page.context(), workspaceId, botId);
	return Object.entries(stored).flatMap(([name, value]) =>
		name.startsWith("turn:") ? [value as Turn] : [],
	);
}

describe("a page that loses its connection mid-reply", () => {
	it("shows everything written meanwhile once it is back, once, with no second turn", async () => {
		const { page, context, workspaceId, botId } = await owner();
		const key = await connectKey(context);
		const link = await cuttable(page);
		await open(page, "/");
		await replyToNextOpenCodeTurn({
			deltas: ["The first two sections are done. "],
			hold: true,
			resume: ["The third is drafted."],
		});

		await send(page, "Draft the weekly update.");
		await messages(page).getByText("The first two sections are done.").waitFor();
		await link.cut();
		await messages(page).getByText(RECONNECTING).waitFor();
		// The reply freezes where it was, and Stop stays.
		await page.getByRole("button", { name: "Stop", exact: true }).waitFor();

		await releaseOpenCodeTurn(key);
		await expect
			.poll(async () => (await storedTurns(page, workspaceId, botId))[0]?.status, {
				timeout: 10_000,
			})
			.toBe("completed");
		await expect(messages(page).getByText("The third is drafted.").count()).resolves.toBe(0);

		link.restore();
		const whole = messages(page).getByText(
			"The first two sections are done. The third is drafted.",
		);
		await whole.waitFor({ timeout: 15_000 });
		await page.getByRole("button", { name: "Send" }).waitFor();
		await expect(whole.count()).resolves.toBe(1);
		await expect(
			messages(page).getByText("Draft the weekly update.", { exact: true }).count(),
		).resolves.toBe(1);
		await expect(messages(page).getByText(RECONNECTING).count()).resolves.toBe(0);
		await expect(turnsAsked(key)).resolves.toEqual(["Draft the weekly update."]);
	}, 60_000);

	it("brings back every exchange written while it was away, not only the newest page", async () => {
		const { page, context, workspaceId, botId } = await owner();
		await connectKey(context);
		const link = await cuttable(page);
		await open(page, "/");
		await send(page, "Start the log.");
		await page.getByRole("button", { name: "Send" }).waitFor();
		await link.cut();

		// More exchanges than one page holds, all from another device.
		for (let at = 0; at < 21; at++) {
			expect((await post(context, workspaceId, botId, `Note ${at}.`)).status).toBe(200);
		}
		link.restore();
		await messages(page).getByText("Note 20.", { exact: true }).waitFor({ timeout: 20_000 });
		await expect(messages(page).getByText("Note 0.", { exact: true }).count()).resolves.toBe(1);
		await expect(messages(page).getByText("Start the log.", { exact: true }).count()).resolves.toBe(
			1,
		);
	}, 90_000);

	it("keeps the reader where they scrolled to when it comes back", async () => {
		const { page, context, workspaceId, botId } = await owner();
		const key = await connectKey(context);
		const at = (minute: number) => `2026-11-20T10:${String(minute).padStart(2, "0")}:00.000Z`;
		// Fewer than a page, so scrolling up loads nothing above.
		await writeBotStored(
			context,
			workspaceId,
			botId,
			Object.fromEntries(
				Array.from({ length: 12 }, (_, index) => {
					const id = `t-${index + 1}`;
					return [
						`turn:${id}`,
						{
							id,
							pair: { connectionId: "opencode", model: "deepseek-v4.1-flash" },
							message: `Message ${id}`,
							reply: `Reply ${id}. ${"A longer line that fills the view. ".repeat(6)}`,
							status: "completed",
							startedAt: at(index),
							endedAt: at(index + 1),
						},
					];
				}),
			),
		);
		await evictBot(context, workspaceId, botId);
		const link = await cuttable(page);
		await open(page, "/");
		await replyToNextOpenCodeTurn({ deltas: ["Working on it. "], hold: true, resume: ["Done."] });
		await send(page, "Check the numbers.");
		await messages(page).getByText("Working on it.").waitFor();

		const viewport = page.locator('[data-slot="message-scroller-viewport"]');
		await viewport.hover();
		await page.mouse.wheel(0, -900);
		await expect.poll(() => viewport.evaluate((each) => each.scrollTop)).toBeGreaterThan(0);
		await page.waitForTimeout(500);
		const scrolled = await viewport.evaluate((each) => each.scrollTop);

		await link.cut();
		await releaseOpenCodeTurn(key);
		const joined = link.joined();
		link.restore();
		await expect.poll(() => link.joined(), { timeout: 15_000 }).toBeGreaterThan(joined);
		await messages(page).getByText("Working on it. Done.").waitFor({ state: "attached" });
		await page.waitForTimeout(500);

		await expect(viewport.evaluate((each) => each.scrollTop)).resolves.toBeCloseTo(scrolled, -1);
	}, 60_000);
});

describe("two open pages", () => {
	it("both follow the reply, and the one that stays offline catches up after Try now", async () => {
		const { page, context } = await owner();
		const key = await connectKey(context);
		const other = await context.newPage();
		const link = await cuttable(other);
		await open(page, "/");
		await open(other, "/");
		await replyToNextOpenCodeTurn({
			deltas: ["Hiring is up by three. "],
			hold: true,
			resume: ["The budget holds."],
		});

		await send(page, "Summarise the week.");
		// The other page shows the same exchange as it streams, and can stop it.
		await messages(other).getByText("Hiring is up by three.").waitFor();
		await other.getByRole("button", { name: "Stop", exact: true }).waitFor();
		await link.cut();
		await messages(other).getByText(RECONNECTING).waitFor();
		await messages(other).getByText(OFFLINE).waitFor({ timeout: 15_000 });

		await releaseOpenCodeTurn(key);
		const whole = "Hiring is up by three. The budget holds.";
		await messages(page).getByText(whole).waitFor();
		await expect(messages(other).getByText(whole).count()).resolves.toBe(0);

		link.restore();
		await messages(other).getByRole("button", { name: "Try now" }).click();
		await messages(other).getByText(whole).waitFor({ timeout: 5_000 });
		await other.getByRole("button", { name: "Send" }).waitFor();
		for (const each of [page, other]) {
			await expect(messages(each).getByText(whole).count()).resolves.toBe(1);
			await expect(
				messages(each).getByText("Summarise the week.", { exact: true }).count(),
			).resolves.toBe(1);
		}
		await expect(turnsAsked(key)).resolves.toEqual(["Summarise the week."]);
	}, 60_000);

	it("stops the running turn from either page", async () => {
		const { page, context } = await owner();
		const key = await connectKey(context);
		const other = await context.newPage();
		await open(page, "/");
		await open(other, "/");
		await replyToNextOpenCodeTurn({ deltas: ["Let me look. "], hold: true, resume: ["Found it."] });

		await send(page, "Find last week's notes.");
		await messages(other).getByText("Let me look.").waitFor();
		await other.getByRole("button", { name: "Stop", exact: true }).click();

		for (const each of [page, other]) {
			await messages(each).getByText("Stopped", { exact: true }).waitFor();
			await each.getByRole("button", { name: "Send" }).waitFor();
		}
		await expect.poll(() => openCodeTurnHungUp(key)).toBe(true);
	});
});

describe("a provider fault before a reconnect", () => {
	it("keeps the reply so far, its pair, the card and the queue, and Resume still moves the turn", async () => {
		const { page, context } = await owner();
		const key = await connectKey(context);
		const credential = await chatgptCredential();
		const imported = await context.request.post("/api/models/chatgpt", { data: { credential } });
		expect(imported.status()).toBe(204);
		const link = await cuttable(page);
		await open(page, "/");
		await replyToNextOpenCodeTurn({ deltas: ["Half done."], limited: true });

		await send(page, "Write the brief.");
		await messages(page).getByText("Limit reached", { exact: true }).waitFor();
		await send(page, "Then the summary.");
		await messages(page).getByText("Queued", { exact: true }).waitFor();

		await link.cut();
		const joined = link.joined();
		link.restore();
		await expect.poll(() => link.joined(), { timeout: 15_000 }).toBeGreaterThan(joined);
		await page.waitForTimeout(500);
		for (const text of ["Half done.", "Limit reached", "Queued", "Then the summary."]) {
			await expect(messages(page).getByText(text, { exact: true }).count()).resolves.toBe(1);
		}
		await messages(page).getByText("deepseek-v4.1-flash · OpenCode").waitFor();

		await chooseDefault(context, CHATGPT);
		await messages(page)
			.getByRole("button", { name: "Resume on gpt-5.5 · ChatGPT plan" })
			.click({ timeout: 10_000 });
		await messages(page).getByText("Carried on with gpt-5.5 · ChatGPT plan").waitFor();
		await messages(page).getByText("Half done.pong").waitFor({ timeout: 15_000 });
		await expect(turnsAsked(key)).resolves.toEqual(["Write the brief."]);
	}, 60_000);
});
