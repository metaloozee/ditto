// A bot's shell command on the shared computer, reviewed before it runs (ADR-0015).
import type { Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { ActionApproval } from "../../src/workspace-rpc.ts";
import { open } from "../auth/visitor.ts";
import { at, computer, start, stop } from "./computer.ts";
import { botStored, evictBot, messages, owner, post, send } from "./owner.ts";
import { replyToNextWorkersAiTurn, useIncluded, workersAiConversations } from "./workers-ai.ts";

type Owner = Awaited<ReturnType<typeof owner>>;

const poll = <T>(read: () => Promise<T>) => expect.poll(read, { timeout: 15_000 });

async function setUp() {
	const signedIn = await owner();
	await useIncluded(signedIn.context);
	await computer(signedIn.context, signedIn.workspaceId, []);
	await start(signedIn.context, signedIn.workspaceId);
	return signedIn;
}

/** Scripts the model's next reply to run `command` with the shell tool. */
const runs = (command: string) =>
	replyToNextWorkersAiTurn({
		deltas: ["On it."],
		calls: [{ name: "shell", arguments: { command }, id: "call_shell" }],
	});

/** Scripts the reviewer's answer. */
const reviews = (answer: string) => replyToNextWorkersAiTurn({ deltas: [answer] });

const says = (text: string) => replyToNextWorkersAiTurn({ deltas: [text] });

async function turnFor({ context, workspaceId, botId }: Owner, message: string) {
	const stored = await botStored(context, workspaceId, botId);
	return Object.entries(stored)
		.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
		.find((turn) => turn.message === message);
}

async function shells({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/__test/computer/control/shells"));
	expect(response.status()).toBe(200);
	return (await response.json()) as string[];
}

async function approvals({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/approvals"));
	expect(response.status()).toBe(200);
	return ((await response.json()) as { approvals: ActionApproval[] }).approvals;
}

async function decide({ context, workspaceId }: Owner, approval: ActionApproval, decision: string) {
	const response = await context.request.post(at(workspaceId, `/approvals/${approval.id}`), {
		data: { decision, digest: approval.digest },
	});
	expect(response.status(), await response.text()).toBe(200);
}

/** What each of the account's model requests said, as one text per request. */
async function requests(accountId: string) {
	return (await workersAiConversations(accountId)).map((said) =>
		said.map((each) => `${each.role}: ${each.text}`).join("\n"),
	);
}

/** Sends `message`, whose model runs `command`, which the reviewer can't settle, and waits. */
async function pausedOn(signedIn: Owner, message: string, command: string) {
	await runs(command);
	await reviews("I'm not sure.");
	await post(signedIn.context, signedIn.workspaceId, signedIn.botId, message);
	await poll(async () => (await turnFor(signedIn, message))?.status).toBe("paused");
	const [asked] = await approvals(signedIn);
	if (!asked) throw new Error("No approval request");
	return asked;
}

describe("a bot's shell command (ADR-0015)", () => {
	it("runs a command the reviewer allows, and tells the model its output", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "List the files in your folder";
		try {
			await runs("ls -la");
			await reviews('{"verdict": "allow", "reason": "It only lists files."}');
			await says("Here they are.");
			await post(context, workspaceId, signedIn.botId, message);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");

			expect(await shells(signedIn)).toEqual(["ls -la"]);
			expect(await approvals(signedIn)).toEqual([]);
			const [turn, review, after] = await requests(accountId);
			expect(turn).toContain(message);
			// The reviewer is shown the owner's own words and the exact command.
			expect(review).toContain(message);
			expect(review).toContain("ls -la");
			expect(after).toContain("ran: ls -la");
			expect(after).toMatch(/exit(ed)? (with )?(code )?0/);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("keeps an approval across bot eviction and runs the reviewed command once", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "Clear out the old build";
		try {
			const asked = await pausedOn(signedIn, message, "rm -rf build");
			expect(asked).toMatchObject({
				status: "pending",
				action: { kind: "shell", command: "rm -rf build" },
			});
			await evictBot(context, workspaceId, signedIn.botId);
			expect(await turnFor(signedIn, message)).toMatchObject({
				status: "paused",
				waitsForApproval: asked.id,
			});
			expect(await shells(signedIn)).toEqual([]);

			// Carried on, the model runs it again; the approval lets it, with no second review.
			await runs("rm -rf build");
			await says("Cleared.");
			await decide(signedIn, asked, "approve");
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			expect(await shells(signedIn)).toEqual(["rm -rf build"]);
			const all = await requests(accountId);
			expect(all).toHaveLength(4);
			expect(all[2]).toContain("approved");
			expect(all[3]).toContain("ran: rm -rf build");
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("tells the model a declined command didn't run, and never runs it", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "Push the fix";
		try {
			const asked = await pausedOn(signedIn, message, "git push --force");
			await says("Understood, I won't push it.");
			await decide(signedIn, asked, "decline");
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			expect(await shells(signedIn)).toEqual([]);
			expect((await requests(accountId)).at(-1)).toContain("declined");
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("marks the turn as having read a site whose page a command printed", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		const message = "What does the news page say?";
		try {
			// As agent-browser marks a page's words, around what the command printed.
			const printed =
				"echo '--- AGENT_BROWSER_PAGE_CONTENT nonce=abc origin=https://news.example.com/today ---'";
			await runs(printed);
			await reviews('{"verdict": "allow"}');
			await says("It says hello.");
			await post(context, workspaceId, signedIn.botId, message);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			expect((await turnFor(signedIn, message))?.read).toMatchObject({
				kind: "site",
				host: "news.example.com/today",
			});
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("marks the turn as having read a site its command reached through the filter", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		const message = "What does the API say?";
		try {
			// The synthetic filter sees a command reach each https host it names.
			await runs("curl -s https://api.example.com/data");
			await reviews('{"verdict": "allow"}');
			await says("It says hello.");
			await post(context, workspaceId, signedIn.botId, message);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			expect((await turnFor(signedIn, message))?.read).toMatchObject({
				kind: "site",
				host: "api.example.com",
			});
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("tells the model to ask for a site the filter refused its command", async () => {
		const signedIn = await owner();
		const { context, workspaceId, accountId } = signedIn;
		await useIncluded(context);
		// agent-browser's tab is in the shared Chrome, so the refusal is that screen's, in no task.
		await computer(context, workspaceId, [
			{ host: "news.example.org", kind: "navigation", screen: 1 },
		]);
		await start(context, workspaceId);
		const message = "Open the news site";
		try {
			await runs("agent-browser open https://news.example.org/");
			await reviews('{"verdict": "allow"}');
			await says("I'll ask you for it.");
			await post(context, workspaceId, signedIn.botId, message);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			expect((await requests(accountId)).at(-1)).toContain(
				"blocked news.example.org. Use open_page on the address to ask the owner to allow it.",
			);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("asks no reviewer about a command the owner's rule decides", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "Publish the branch";
		try {
			const rule = await context.request.post(at(workspaceId, "/rules"), {
				data: { effect: "deny", kind: "shell", pattern: "git push*" },
			});
			expect(rule.status()).toBe(201);
			await runs("git push origin main");
			await says("Your rules don't let me push.");
			await post(context, workspaceId, signedIn.botId, message);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");

			const all = await requests(accountId);
			expect(all).toHaveLength(2);
			expect(all[1]).toContain("never allow");
			expect(await shells(signedIn)).toEqual([]);
		} finally {
			await stop(context, workspaceId);
		}
	});
});

describe("a shell command whose answer is lost (#103)", () => {
	const allow = '{"verdict": "allow"}';

	it("gives the model the output the runner kept, without running it again", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "Build the site";
		try {
			await computer(context, workspaceId, [], undefined, "recorded");
			await runs("make site");
			await reviews(allow);
			await says("Built.");
			await post(context, workspaceId, signedIn.botId, message);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			const last = (await requests(accountId)).at(-1);
			expect(last).toContain("wasn't sent again");
			expect(last).toContain("ran: make site");
			expect(await shells(signedIn)).toEqual(["make site"]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("tells the model when nobody can tell, and refuses its retry", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "Send the form";
		try {
			await computer(context, workspaceId, [], undefined, "unrecorded");
			await runs("curl -X POST https://forms.example/quote");
			await reviews(allow);
			await runs("curl -X POST https://forms.example/quote");
			await says("It may have been sent. Shall I try again?");
			await post(context, workspaceId, signedIn.botId, message);
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			expect((await requests(accountId)).at(-1)).toContain("nobody can tell whether it ran");
			expect(await shells(signedIn)).toEqual(["curl -X POST https://forms.example/quote"]);
			expect(await approvals(signedIn)).toEqual([]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("sends nothing again when the Workspace restarts with a command under way", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const message = "Push the branch";
		await computer(context, workspaceId, [], undefined, "held");
		await runs("git push origin main");
		await reviews(allow);
		await says("It may have been pushed. Shall I try again?");
		const answered = post(context, workspaceId, signedIn.botId, message);
		await poll(() => shells(signedIn)).toEqual(["git push origin main"]);
		const evicted = await context.request.post(at(workspaceId, "/__test/evict"));
		expect(evicted.status()).toBe(204);
		await answered;
		await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
		expect((await requests(accountId)).at(-1)).toContain("nobody can tell whether it ran");
		// The computer it would have been sent to again is stopped, and stays so.
		const status = await context.request.get(at(workspaceId, "/computer"));
		await expect(status.json()).resolves.toMatchObject({ computer: "stopped" });
	});
});

const card = (page: Page) => page.getByRole("region", { name: "Approval request" });

/** Sends `message` from the page, whose model runs `command`, and waits for the card. */
async function askedOnPage(signedIn: Owner, message: string, command: string) {
	await runs(command);
	await reviews("I'm not sure.");
	await open(signedIn.page, "/");
	await send(signedIn.page, message);
	await poll(() => card(signedIn.page).count()).toBe(1);
}

describe("the approval request in the conversation (ADR-0015)", () => {
	it("shows the exact command, and carries on once the owner allows it once", async () => {
		const signedIn = await setUp();
		const { page, context, workspaceId } = signedIn;
		const message = "Clear out the old build";
		try {
			await askedOnPage(signedIn, message, "rm -rf build");
			await poll(() => messages(page).textContent()).toContain(
				`I need your OK to run a command for “${message}”`,
			);
			await expect(card(page).getByText("rm -rf build", { exact: true }).count()).resolves.toBe(1);
			await poll(() => card(page).textContent()).toContain("Waiting for you");
			await poll(() => card(page).textContent()).toContain("affect files shared by all your bots");

			await runs("rm -rf build");
			await says("Cleared.");
			await card(page).getByRole("button", { name: "Allow once" }).click();
			await poll(() => card(page).textContent()).toContain("Allowed once");
			await poll(async () => (await turnFor(signedIn, message))?.status).toBe("completed");
			expect(await shells(signedIn)).toEqual(["rm -rf build"]);
			await poll(() => messages(page).textContent()).toContain("Cleared.");
			// The card stays in the conversation where the bot asked.
			await page.reload();
			await poll(() => card(page).textContent()).toContain("Allowed once");
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("saves a rule on Always allow, and says no on Deny", async () => {
		const signedIn = await setUp();
		const { page, context, workspaceId } = signedIn;
		try {
			await askedOnPage(signedIn, "Build it", "make release");
			await runs("make release");
			await says("Built.");
			await card(page).getByRole("button", { name: "Always allow" }).click();
			await poll(() => card(page).textContent()).toContain("Always allowed");
			const rules = await context.request.get(at(workspaceId, "/rules"));
			expect(await rules.json()).toMatchObject({
				rules: expect.arrayContaining([
					expect.objectContaining({ effect: "allow", pattern: "make release" }),
				]),
			});
			await poll(async () => (await turnFor(signedIn, "Build it"))?.status).toBe("completed");

			await runs("git push --force");
			await reviews("I'm not sure.");
			await send(page, "Push it");
			await poll(() => card(page).count()).toBe(2);
			await says("Understood.");
			await card(page).last().getByRole("button", { name: "Deny" }).click();
			await poll(() => card(page).last().textContent()).toContain("Denied");
			await poll(async () => (await turnFor(signedIn, "Push it"))?.status).toBe("completed");
			expect(await shells(signedIn)).toEqual(["make release"]);
		} finally {
			await stop(context, workspaceId);
		}
	});
});
