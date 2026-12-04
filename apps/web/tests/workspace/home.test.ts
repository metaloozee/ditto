import type { BrowserContext, Locator, Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Fact } from "../../src/bot-rpc.ts";
import { appUrl, continueWithGitHub, gitHubUser, newVisitor, open } from "../auth/visitor.ts";
import {
	openCodeConversations,
	openCodeRequests,
	replyToNextOpenCodeTurn,
} from "../models/opencode.ts";
import {
	addSpecialist,
	botPath,
	connectKey,
	evictBot,
	messages,
	owner,
	PHONE,
	send,
	writeBotStored,
} from "../models/owner.ts";
import { replyToNextWorkersAiTurn, useIncluded } from "../models/workers-ai.ts";

const GREETING = "Hi, I’m Ditto, your Chief of Staff.";

/** Stored turns `t-1`…`t-<count>` for a bot, a minute apart, as an earlier version kept them. */
const storedTurns = (count: number) => {
	const at = (minute: number) => `2026-11-20T10:${String(minute).padStart(2, "0")}:00.000Z`;
	return Object.fromEntries(
		Array.from({ length: count }, (_, index) => {
			const id = `t-${index + 1}`;
			return [
				`turn:${id}`,
				{
					id,
					pair: { connectionId: "opencode", model: "deepseek-v4.1-flash" },
					message: `Message ${id}`,
					reply: `Reply ${id}`,
					status: "completed",
					startedAt: at(index),
					endedAt: at(index + 1),
				},
			];
		}),
	);
};

/** Opens bot `name`'s conversation from the sidebar, a sheet behind its trigger on a phone. */
async function switchTo(page: Page, name: string) {
	const trigger = page.getByRole("button", { name: "Toggle Sidebar" });
	if (await trigger.isVisible()) await trigger.click();
	const row =
		name === "Ditto"
			? page.getByRole("link", { name: /Chief of Staff/ })
			: page.getByRole("button", { name: `${name} Specialist` });
	await row.click();
	await page.getByRole("region", { name: `Conversation with ${name}` }).waitFor();
	// On a phone the sheet closes behind the choice.
	await page.getByRole("dialog", { name: "Sidebar" }).waitFor({ state: "hidden" });
}

/** Sends `text` to the bot in view through its composer. */
async function sendTo(page: Page, name: string, text: string) {
	await page.getByRole("textbox", { name: `Message ${name}` }).fill(text);
	await page.getByRole("button", { name: "Send" }).click();
}

/** Whether `locator` shows inside the window. */
const inView = (locator: Locator) =>
	locator.evaluate((element) => {
		const box = element.getBoundingClientRect();
		return box.bottom > 0 && box.top < window.innerHeight;
	});

/** The workspace's shared profile, as the owner reads it. */
async function profile(context: BrowserContext, workspaceId: string) {
	const response = await context.request.get(`/api/workspaces/${workspaceId}/profile`);
	return ((await response.json()) as { facts: Fact[] }).facts;
}

/** What one bot remembers for itself, as the owner reads it. */
async function memoryOf(context: BrowserContext, workspaceId: string, botId: string) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/memory`);
	return ((await response.json()) as { facts: Fact[] }).facts;
}

/** Each bot answers its own conversation, and the others never show it. */
async function switchesBetweenTheTeam(page: Page) {
	const said = [
		["Writer", "Draft the launch note.", "Writer here."],
		["Researcher", "Find the vendor reviews.", "Researcher here."],
		["Ditto", "What’s on today?", "Ditto here."],
	] as const;
	for (const [name, message, reply] of said) {
		await switchTo(page, name);
		await replyToNextOpenCodeTurn({ deltas: [reply] });
		await sendTo(page, name, message);
		await messages(page).getByText(reply).waitFor();
		await page.getByRole("button", { name: "Send" }).waitFor();
	}
	for (const [name, message, reply] of said) {
		await switchTo(page, name);
		await messages(page).getByText(reply).waitFor();
		const text = await messages(page).innerText();
		expect(text).toContain(message);
		for (const [other, , elsewhere] of said) {
			if (other !== name) expect(text).not.toContain(elsewhere);
		}
		// Ditto's greeting is Ditto's alone.
		if (name !== "Ditto") expect(text).not.toContain(GREETING);
	}
}

/** What the owner sees of their workspace: Ditto's name, its greeting and the computer's state. */
async function seenWorkspace(page: Page) {
	await page.getByText(GREETING).waitFor();
	const name = page.getByRole("button", { name: "Ditto", exact: true });
	await name.click();
	const panel = page.getByRole("complementary", { name: "Computer" });
	await panel.waitFor();
	return {
		path: new URL(page.url()).pathname,
		chiefOfStaff: await name.textContent(),
		panelExpanded: await name.getAttribute("aria-expanded"),
		computer: (await panel.getByText(/^(Stopped|Running)$/).textContent())?.trim(),
	};
}

describe("the signed-in home", () => {
	it("shows a first-time owner their workspace with Ditto and a stopped computer", async () => {
		const { page } = await newVisitor();
		await continueWithGitHub(page, gitHubUser());

		await expect(seenWorkspace(page)).resolves.toEqual({
			path: "/",
			chiefOfStaff: "Ditto",
			panelExpanded: "true",
			computer: "Stopped",
		});
		const probed = await page.context().request.post("/api/workspaces/open");
		const { workspaceId } = (await probed.json()) as { workspaceId: string };
		const state = await page.context().request.get(`/api/workspaces/${workspaceId}`);
		await expect(state.json()).resolves.toMatchObject({ running: false });
	});

	it("shows a returning owner the same workspace after a reload and on a second device", async () => {
		const user = gitHubUser();
		const first = await newVisitor();
		await continueWithGitHub(first.page, user);
		await seenWorkspace(first.page);
		const firstOpen = await (await first.context.request.post("/api/workspaces/open")).json();
		const returned = {
			path: "/",
			chiefOfStaff: "Ditto",
			panelExpanded: "true",
			computer: "Stopped",
		};

		await open(first.page, "/");
		await expect(seenWorkspace(first.page)).resolves.toEqual(returned);

		const second = await newVisitor();
		await continueWithGitHub(second.page, user);

		await expect(seenWorkspace(second.page)).resolves.toEqual(returned);
		await expect(
			(await second.context.request.post("/api/workspaces/open")).json(),
		).resolves.toEqual(firstOpen);
	});

	it("keeps the computer panel open across a reload", async () => {
		const { page } = await newVisitor();
		await continueWithGitHub(page, gitHubUser());
		await seenWorkspace(page);

		await open(page, "/?panel=computer");

		await expect(
			page.getByRole("button", { name: "Ditto", exact: true }).getAttribute("aria-expanded"),
		).resolves.toBe("true");
	});

	it("shows a returning owner their conversation in order, and continues it, with the computer stopped", async () => {
		const { page, context, workspaceId } = await owner();
		const key = await connectKey(context);
		await open(page, "/");
		const said = [
			["The billing ticket is PLAT-482.", "Noted: PLAT-482."],
			["When does it ship?", "Monday, as planned."],
		] as const;
		for (const [message, reply] of said) {
			await replyToNextOpenCodeTurn({ deltas: [reply] });
			await send(page, message);
			await messages(page).getByText(reply).waitFor();
			await page.getByRole("button", { name: "Send" }).waitFor();
		}
		const asked = (await openCodeRequests(key)).length;

		// A fresh visit shows the greeting, then each message and reply in order.
		await open(page, "/");
		await messages(page).getByText("Monday, as planned.").waitFor();
		const text = await messages(page).innerText();
		const order = ["Hi, I’m Ditto, your Chief of Staff.", ...said.flat()].map((each) =>
			text.indexOf(each),
		);
		expect(order.every((index) => index >= 0)).toBe(true);
		expect(order).toEqual([...order].sort((a, b) => a - b));
		// Opening it started neither a model call nor the computer.
		await expect(openCodeRequests(key)).resolves.toHaveLength(asked);
		const state = await context.request.get(`/api/workspaces/${workspaceId}`);
		await expect(state.json()).resolves.toMatchObject({ running: false });

		// The next turn carries the earlier exchanges to the model.
		await replyToNextOpenCodeTurn({ deltas: ["PLAT-482 ships Monday."] });
		await send(page, "Write its status line.");
		await messages(page).getByText("PLAT-482 ships Monday.").waitFor();
		const sent = (await openCodeConversations(key)).at(-1) ?? [];
		expect(sent.filter((each) => each.role === "user" || each.role === "assistant")).toEqual([
			{ role: "user", text: "The billing ticket is PLAT-482." },
			{ role: "assistant", text: "Noted: PLAT-482." },
			{ role: "user", text: "When does it ship?" },
			{ role: "assistant", text: "Monday, as planned." },
			{ role: "user", text: "Write its status line." },
		]);
	});

	it("opens a long conversation on its newest exchanges, without the greeting or a later read", async () => {
		const { page, context, workspaceId, botId } = await owner();
		await writeBotStored(context, workspaceId, botId, storedTurns(25));
		// A new instance carries the stored turns forward when it opens.
		await evictBot(context, workspaceId, botId);
		// Only the page's own reads of the conversation fail.
		await page.route("**/history*", (route) => route.abort());

		await open(page, "/");
		await messages(page).getByText("Reply t-25").waitFor();
		await expect(messages(page).getByText(GREETING).count()).resolves.toBe(0);
	});

	it("shows a conversation that fails to load as a failed open, with a retry that recovers it", async () => {
		const { page, context } = await owner();
		await connectKey(context);
		await open(page, "/");
		await replyToNextOpenCodeTurn({ deltas: ["Noted: PLAT-482."] });
		await send(page, "The billing ticket is PLAT-482.");
		await messages(page).getByText("Noted: PLAT-482.").waitFor();
		await context.addCookies([{ name: "test-fail-history", value: "1", url: appUrl }]);

		await open(page, "/");
		const failure = page.getByRole("alert").filter({ hasText: "We couldn’t open your workspace" });
		await failure.waitFor();
		await expect(page.getByText(GREETING).count()).resolves.toBe(0);

		await context.clearCookies({ name: "test-fail-history" });
		await page.getByRole("button", { name: "Try again" }).click();
		await messages(page).getByText("Noted: PLAT-482.").waitFor();
	});

	it("switches between Ditto, Writer and Researcher, each with its own conversation, memory and reading place", async () => {
		const { page, context, workspaceId, botId } = await owner();
		await connectKey(context);
		await addSpecialist(context, workspaceId, "Writer");
		await addSpecialist(context, workspaceId, "Researcher");
		await writeBotStored(context, workspaceId, botId, storedTurns(25));
		await evictBot(context, workspaceId, botId);
		await open(page, "/?panel=computer");

		// The owner reads back up Ditto's conversation, looks at Writer's, and comes back to
		// the same place rather than the newest end.
		const older = messages(page).getByText("Message t-10", { exact: true });
		await older.scrollIntoViewIfNeeded();
		await expect.poll(() => inView(older)).toBe(true);
		await switchTo(page, "Writer");
		await expect(messages(page).getByText("Reply t-25").count()).resolves.toBe(0);
		await switchTo(page, "Ditto");
		await messages(page).getByText("Reply t-25").waitFor({ state: "attached" });
		await expect.poll(() => inView(older)).toBe(true);
		// Not on the newest end, where a fresh open lands.
		await expect(inView(messages(page).getByText("Reply t-25"))).resolves.toBe(false);

		await switchesBetweenTheTeam(page);

		// Each bot's panel opens its own memory.
		for (const name of ["Writer", "Researcher", "Ditto"]) {
			await switchTo(page, name);
			await page.getByRole("button", { name: `${name}’s memory` }).click();
			const sheet = page.getByRole("dialog", { name: `${name}’s memory` });
			await sheet.waitFor();
			await page.keyboard.press("Escape");
			await sheet.waitFor({ state: "hidden" });
		}
	});

	it("switches between the team on a phone", async () => {
		const { page, context, workspaceId } = await owner(PHONE);
		await connectKey(context);
		await addSpecialist(context, workspaceId, "Writer");
		await addSpecialist(context, workspaceId, "Researcher");
		await open(page, "/");

		await switchesBetweenTheTeam(page);
	});

	it("follows a preference Writer shares through its card, the caption on Researcher's reply and back to Writer's message", async () => {
		const { page, context, workspaceId } = await owner();
		await useIncluded(context);
		const writer = await addSpecialist(context, workspaceId, "Writer");
		await addSpecialist(context, workspaceId, "Researcher");
		const UNDER_150 = "The owner wants updates under 150 words.";
		const told = "Keep my updates under 150 words from now on.";
		await open(page, "/?panel=computer");

		await switchTo(page, "Writer");
		await replyToNextWorkersAiTurn({
			calls: [{ name: "remember", arguments: { text: UNDER_150 } }],
		});
		await replyToNextWorkersAiTurn({ deltas: ["Will do."] });
		await sendTo(page, "Writer", told);
		await messages(page).getByText("Saved to Writer’s memory").waitFor();

		await replyToNextWorkersAiTurn({
			calls: [{ name: "share_with_team", arguments: { text: UNDER_150 } }],
		});
		await replyToNextWorkersAiTurn({
			deltas: ["I’ve passed it to Ditto for your shared profile."],
		});
		await sendTo(page, "Writer", "Make that the rule for every bot, not just you.");
		const card = page.getByRole("group", { name: "Shared profile" });
		await card.getByText("Added by Ditto").waitFor();
		await card.getByText(UNDER_150).waitFor();

		// View opens Ditto's memory at the preference.
		await card.getByRole("button", { name: "View in Ditto’s memory" }).click();
		const sheet = page.getByRole("dialog", { name: "Ditto’s memory" });
		await sheet.locator("li[data-highlighted]").getByText(UNDER_150).waitFor();
		await page.keyboard.press("Escape");
		await sheet.waitFor({ state: "hidden" });

		// Undo gives it back to Writer and offers Share again.
		await card.getByRole("button", { name: "Undo" }).click();
		await card.getByText("Not shared").waitFor();
		expect(await profile(context, workspaceId)).toEqual([]);
		expect(
			(await memoryOf(context, workspaceId, writer)).map((fact) => fact.versions[0]?.text),
		).toEqual([UNDER_150]);
		await card.getByRole("button", { name: "Share again" }).click();
		await card.getByText("Added by Ditto").waitFor();
		await expect.poll(async () => (await profile(context, workspaceId)).length).toBe(1);
		await expect(memoryOf(context, workspaceId, writer)).resolves.toEqual([]);

		// Researcher's reply that followed it says so; one that didn't says nothing.
		await switchTo(page, "Researcher");
		await replyToNextWorkersAiTurn({
			calls: [
				{
					name: "used_shared_preference",
					arguments: { text: UNDER_150, how: "Kept under 150 words" },
				},
			],
		});
		await replyToNextWorkersAiTurn({ deltas: ["Here’s the summary."] });
		await sendTo(page, "Researcher", "Summarise the three analytics vendor reviews.");
		const caption = messages(page).getByText("Kept under 150 words, from your shared profile");
		await caption.waitFor();
		await replyToNextWorkersAiTurn({ deltas: ["Any time."] });
		await sendTo(page, "Researcher", "Thanks.");
		await messages(page).getByText("Any time.").waitFor();
		await page.getByRole("button", { name: "Send" }).waitFor();
		await expect(
			messages(page)
				.getByText(/from your shared profile/)
				.count(),
		).resolves.toBe(1);

		// Find in Researcher's conversation lists the shared preference behind its memory chip, and
		// its message opens in Writer's conversation.
		const findIn = "Find in Researcher’s messages and memory";
		await page.getByRole("button", { name: findIn }).click();
		await page.getByRole("textbox", { name: findIn }).fill("150 words");
		await page.getByRole("button", { name: "1 in memory" }).click();
		await page.getByText(/^Shared profile · from your message to Writer/).waitFor();
		await page.getByRole("button", { name: "Show the message" }).click();
		await page.getByRole("region", { name: "Conversation with Writer" }).waitFor();
		await page.locator("[data-highlighted]").getByText(told).waitFor();

		// Show the message on the shared fact opens Writer's original exchange, rung.
		await switchTo(page, "Ditto");
		await page.getByRole("button", { name: "Ditto’s memory" }).click();
		await sheet.getByText(/^From your message to Writer/).waitFor();
		await sheet.getByRole("button", { name: "Memory actions" }).click();
		await page.getByRole("menuitem", { name: "Show the message" }).click();
		await page.getByRole("region", { name: "Conversation with Writer" }).waitFor();
		await page.locator("[data-highlighted]").getByText(told).waitFor();
	});

	it("sends a visitor without a session to sign in", async () => {
		const { page } = await newVisitor();

		await open(page, "/");

		expect(new URL(page.url()).pathname).toBe("/sign-in");
	});

	it("shows a failed open with a retry that recovers it", async () => {
		const { context, page } = await newVisitor();
		await continueWithGitHub(page, gitHubUser());
		await context.addCookies([{ name: "test-fail-open", value: "1", url: appUrl }]);

		await open(page, "/");
		const failure = page.getByRole("alert").filter({ hasText: "We couldn’t open your workspace" });
		await failure.waitFor();

		await context.clearCookies({ name: "test-fail-open" });
		await page.getByRole("button", { name: "Try again" }).click();

		await expect(seenWorkspace(page)).resolves.toMatchObject({ computer: "Stopped" });
	});
});
