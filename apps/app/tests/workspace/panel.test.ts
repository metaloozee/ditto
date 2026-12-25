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
