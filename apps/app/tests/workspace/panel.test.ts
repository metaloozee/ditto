import type { Locator } from "playwright";
import { expect, it, onTestFinished } from "vite-plus/test";

import { keepSignedIn, open } from "../auth/visitor.ts";
import { addSpecialist, owner, post } from "../models/owner.ts";
import {
	replyToNextTurnOf,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
} from "../models/workers-ai.ts";

it("opens what a bot remembered in the panel, and goes back to the message it came from", async () => {
	const { context, workspaceId, accountId } = await owner();
	keepSignedIn(context);
	onTestFinished(() => retireWorkersAiAccount(accountId));
	await scopeWorkersAiAccount(accountId);
	await useIncluded(context);
	const writer = await addSpecialist(context, workspaceId, "Writer");
	const fact = "Weekly updates are short.";
	await replyToNextTurnOf(
		"Writer",
		{ calls: [{ name: "remember", arguments: { text: fact } }] },
		accountId,
	);
	await replyToNextTurnOf("Writer", { deltas: ["Short it is."] }, accountId);
	await post(context, workspaceId, writer, "Keep weekly updates short");

	const page = await context.newPage();
	await open(page, "/?panel=computer");
	await page
		.getByRole("button", { name: /^Writer/ })
		.first()
		.click();
	const conversation = page.getByRole("region", { name: "Conversation with Writer" });
	await conversation.getByText("Short it is.").waitFor();
	await page.getByRole("tab", { name: "Files", exact: true }).waitFor();
	await conversation.getByRole("button", { name: "View", exact: true }).click();

	const memory = page.getByRole("region", { name: "Writer’s memory" });
	await memory.getByText(fact).waitFor();
	expect(await page.getByRole("dialog").count()).toBe(0);
	await memory.getByRole("button", { name: "Memory actions" }).click();
	await page.getByRole("menuitem", { name: "Show the message" }).click();
	await conversation
		.locator("[data-highlighted]")
		.filter({ hasText: "Keep weekly updates short" })
		.waitFor();
});

it("offers the same Undo in the panel as in the sheet where the fact was forgotten", async () => {
	const { context, workspaceId, accountId } = await owner();
	keepSignedIn(context);
	onTestFinished(() => retireWorkersAiAccount(accountId));
	await scopeWorkersAiAccount(accountId);
	await useIncluded(context);
	const writer = await addSpecialist(context, workspaceId, "Writer");
	const fact = "Weekly updates are short.";
	await replyToNextTurnOf(
		"Writer",
		{ calls: [{ name: "remember", arguments: { text: fact } }] },
		accountId,
	);
	await replyToNextTurnOf("Writer", { deltas: ["Short it is."] }, accountId);
	await post(context, workspaceId, writer, "Keep weekly updates short");

	const page = await context.newPage();
	await open(page, "/");
	await page
		.getByRole("button", { name: /^Writer/ })
		.first()
		.click();
	const conversation = page.getByRole("region", { name: "Conversation with Writer" });
	await conversation.getByRole("button", { name: "View", exact: true }).click();
	const sheet = page.getByRole("dialog");
	await sheet.getByRole("button", { name: "Memory actions" }).click();
	await page.getByRole("menuitem", { name: "Forget" }).click();
	await sheet.getByRole("button", { name: "Undo" }).waitFor();
	await page.keyboard.press("Escape");
	await sheet.waitFor({ state: "detached" });

	await page.getByRole("button", { name: "Computer panel" }).click();
	await page.getByRole("tab", { name: /^Memory/ }).click();
	const memory = page.getByRole("region", { name: "Writer’s memory" });
	await memory.getByRole("button", { name: "Undo" }).click();
	await memory.getByText(fact).waitFor();
	await memory.getByRole("button", { name: "Undo" }).waitFor({ state: "detached" });
});

it("changes a bot's schedule by keyboard on a phone, in the panel and in Settings", async () => {
	const { context, workspaceId, accountId } = await owner({
		reducedMotion: "reduce",
		timezoneId: "Europe/London",
		viewport: { width: 390, height: 844 },
		hasTouch: true,
		isMobile: true,
	});
	onTestFinished(() => retireWorkersAiAccount(accountId));
	await scopeWorkersAiAccount(accountId);
	await useIncluded(context);
	const writer = await addSpecialist(context, workspaceId, "Writer");
	const what = "Draft the weekly update.";
	const repeat = { every: "week", weekdays: ["friday"], times: ["14:00"] };
	await replyToNextTurnOf(
		"Writer",
		{ calls: [{ name: "schedule", arguments: { what, repeat } }] },
		accountId,
	);
	await replyToNextTurnOf("Writer", { deltas: ["Every Friday."] }, accountId);
	const asked = await context.request.post(`/api/workspaces/${workspaceId}/bots/${writer}/turns`, {
		data: { message: "Draft the update every Friday at 2.", zone: "America/New_York" },
	});
	await asked.text();

	const page = await context.newPage();
	page.setDefaultTimeout(8_000);
	const isFocused = (target: Locator) =>
		target.evaluate((element) => element === document.activeElement);
	const act = (name: string) =>
		page.getByRole("button", { name: `${name} “${what}”`, exact: true });
	const unfold = async () => {
		await page
			.getByText(/^Your browser is on London time\. These schedules run on New York/)
			.waitFor();
		await page.getByRole("button", { name: what, expanded: false }).focus();
		await page.keyboard.press("Enter");
	};
	const fitsThePhone = () =>
		page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);

	await open(page, "/");
	await page.locator('[data-slot="sidebar-container"]').waitFor({ state: "detached" });
	await page.getByRole("button", { name: /^Toggle Sidebar/ }).click();
	await page.getByRole("button", { name: /^Writer/ }).click();
	await page
		.getByRole("region", { name: "Conversation with Writer" })
		.getByText("Every Friday.")
		.waitFor();
	await page.getByRole("button", { name: "Computer panel" }).click();
	await page.getByRole("tab", { name: "Schedules" }).click();
	await unfold();
	await act("Pause").focus();
	await page.keyboard.press("Enter");
	await expect.poll(() => isFocused(act("Resume"))).toBe(true);
	await page.getByText(/^Paused since today/).waitFor();
	expect(await fitsThePhone()).toBe(true);

	await open(page, "/settings?section=schedules");
	await unfold();
	await act("Resume").focus();
	await page.keyboard.press("Enter");
	await expect.poll(() => isFocused(act("Pause"))).toBe(true);
	expect(await fitsThePhone()).toBe(true);
	await act("Delete").focus();
	await page.keyboard.press("Enter");
	await expect
		.poll(() => isFocused(page.getByRole("button", { name: "Keep schedule" })))
		.toBe(true);
	await page.keyboard.press("Shift+Tab");
	await page.keyboard.press("Enter");
	await page.getByText("No schedules yet").waitFor();
}, 60_000);
