// The Desk: every bot's pending shell approval in one place, live, each the same request as the
// card in its conversation (#113, ADR-0009, ADR-0015).
import type { Page } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { ActionApproval } from "../../src/workspace-rpc.ts";
import { at, computer, start, stop } from "../models/computer.ts";
import { addSpecialist, botStored, owner, post } from "../models/owner.ts";
import {
	replyToNextTurnOf,
	replyToNextWorkersAiTurn,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
} from "../models/workers-ai.ts";

type Owner = Awaited<ReturnType<typeof owner>>;

const poll = <T>(read: () => Promise<T>) => expect.poll(read, { timeout: 15_000 });

/** An owner with Ditto and Writer, the included model and a synthetic computer. */
async function setUp() {
	const signedIn = await owner();
	onTestFinished(() => retireWorkersAiAccount(signedIn.accountId));
	await scopeWorkersAiAccount(signedIn.accountId);
	await useIncluded(signedIn.context);
	const writer = await addSpecialist(signedIn.context, signedIn.workspaceId, "Writer");
	await computer(signedIn.context, signedIn.workspaceId, []);
	await start(signedIn.context, signedIn.workspaceId);
	onTestFinished(() => stop(signedIn.context, signedIn.workspaceId));
	return { ...signedIn, writer };
}

/** Scripts `bot`'s next turn to run `command`, which the reviewer can't settle. */
async function asks({ accountId }: Owner, bot: string, command: string) {
	await replyToNextTurnOf(
		bot,
		{ deltas: ["On it."], calls: [{ name: "shell", arguments: { command }, id: "call_shell" }] },
		accountId,
	);
	await replyToNextWorkersAiTurn({
		deltas: ["I'm not sure."],
		match: "You review one action",
		account: accountId,
	});
}

async function turnFor({ context, workspaceId }: Owner, bot: string, message: string) {
	const stored = await botStored(context, workspaceId, bot);
	return Object.entries(stored)
		.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
		.find((turn) => turn.message === message);
}

async function approvals({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/approvals"));
	expect(response.status()).toBe(200);
	return ((await response.json()) as { approvals: ActionApproval[] }).approvals;
}

/** Every command the computer was sent, in order. */
async function shells({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/__test/computer/control/shells"));
	expect(response.status()).toBe(200);
	return (await response.json()) as string[];
}

/** Sends `message` to `bot`, whose model asks to run `command`, and waits for the request. */
async function pausedOn(
	signedIn: Owner,
	[bot, name]: [string, string],
	message: string,
	command: string,
) {
	await asks(signedIn, name, command);
	await post(signedIn.context, signedIn.workspaceId, bot, message);
	await poll(async () => (await turnFor(signedIn, bot, message))?.status).toBe("paused");
	const asked = (await approvals(signedIn)).find((each) => each.action.command === command);
	if (!asked) throw new Error(`No approval request for ${command}`);
	return asked;
}

/** The home page, signed in, once it is hydrated. */
async function home({ context }: Owner) {
	const page = await context.newPage();
	await page.goto("/", { waitUntil: "networkidle" });
	return page;
}

const deskRow = (page: Page) => page.getByRole("button", { name: /^Desk, / });

async function openDesk(page: Page) {
	await deskRow(page).click();
	await page.getByRole("heading", { name: "Desk", level: 2 }).waitFor();
}

/** One request on the Desk, named by its bot and the task it's for. */
const entry = (page: Page, bot: string, task: string) =>
	page.getByRole("listitem", { name: `${bot}, for “${task}”` });

describe("the Desk (#113)", () => {
	it("lists two bots' pending approvals live, with the count, each in its own conversation too", async () => {
		const signedIn = await setUp();
		await pausedOn(signedIn, [signedIn.botId, "Ditto"], "Build the site", "pnpm build");
		const page = await home(signedIn);
		await expect
			.poll(() => deskRow(page).getAttribute("aria-label"))
			.toBe("Desk, 1 request waiting");

		// Raised while the page is open: the count and the Desk follow without a reload.
		await openDesk(page);
		await pausedOn(
			signedIn,
			[signedIn.writer, "Writer"],
			"Ship the launch post",
			"git push origin main",
		);
		await expect
			.poll(() => deskRow(page).getAttribute("aria-label"))
			.toBe("Desk, 2 requests waiting");
		const build = entry(page, "Ditto", "Build the site");
		const push = entry(page, "Writer", "Ship the launch post");
		await expect.poll(() => build.getByText("pnpm build").isVisible()).toBe(true);
		await expect.poll(() => push.getByText("git push origin main").isVisible()).toBe(true);
		await expect.poll(() => build.getByText(/^Waiting \d+ min$/).isVisible()).toBe(true);

		// Each request also sits in its own bot's conversation.
		await page.getByRole("button", { name: "Open Writer’s conversation" }).first().click();
		const conversation = page.getByLabel("Messages", { exact: true });
		await expect
			.poll(() => conversation.getByRole("region", { name: "Approval request" }).count())
			.toBe(1);
		await expect.poll(() => conversation.getByText("git push origin main").isVisible()).toBe(true);
		expect(await shells(signedIn)).toEqual([]);
	});
});
