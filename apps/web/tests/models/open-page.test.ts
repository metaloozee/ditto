// A bot turn opens a page on the shared computer through the open_page tool, and the Workspace
// object records each site the filter refused (#49). A refused page load
// pauses the turn with a site request (#51). The computer is the synthetic instance, whose filter
// refuses the hosts each test scripts; the real filter's side is in feasibility/egress.test.ts and
// feasibility/containers-image.test.ts.
import type { BrowserContext } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import { at, type Block, blockedSites, computer, start, stop } from "./computer.ts";
import { botStored, owner, post, streamedReply } from "./owner.ts";
import {
	replyToNextWorkersAiTurn,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
	workersAiConversations,
} from "./workers-ai.ts";

/**
 * Runs one turn whose model opens each of `urls` in turn, then answers, unless a refused page
 * load pauses it first. Returns the turn's ID.
 */
async function openPages(
	{ context, workspaceId, botId, accountId }: Awaited<ReturnType<typeof signedInOwner>>,
	urls: string[],
	{ pauses = false } = {},
) {
	for (const [index, url] of urls.entries()) {
		await replyToNextWorkersAiTurn({
			account: accountId,
			calls: [{ name: "open_page", arguments: { url }, id: `call_open_${index}` }],
		});
	}
	if (!pauses) await replyToNextWorkersAiTurn({ account: accountId, deltas: ["Done."] });
	const turn = await post(context, workspaceId, botId, "Open the page.");
	expect(streamedReply(turn.body)).toBe(pauses ? "" : "Done.");
	const turnId = /"turnId":"([^"]+)"/.exec(turn.body)?.[1];
	if (!turnId) throw new Error(`The turn did not start: ${turn.body}`);
	return turnId;
}

/** Reads `read` until it matches: a turn that carries on runs another model call. */
const poll = <T>(read: () => Promise<T>) => expect.poll(read, { timeout: 15_000 });

/** Turn `turnId`'s status, once the bot stored it as `status`. */
async function turnEnds(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	turnId: string,
	status: Turn["status"],
) {
	await poll(async () => {
		const stored = await botStored(context, workspaceId, botId);
		return (stored[`turn:${turnId}`] as Turn | undefined)?.status;
	}).toBe(status);
}

/** The owner answers Not now to the request for `host`, and the turn carries on to its end. */
async function notNow(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	turnId: string,
	host: string,
) {
	const answered = await context.request.post(at(workspaceId, `/site-requests/${turnId}/${host}`), {
		data: { kind: "not-now" },
	});
	expect(answered.status(), await answered.text()).toBe(200);
	await turnEnds(context, workspaceId, botId, turnId, "completed");
}

/** What the open_page tool answered the model, in the turn's last request. */
async function toolResults(accountId: string) {
	const last = (await workersAiConversations(accountId)).at(-1) ?? [];
	return last.filter((said) => said.role === "tool").map((said) => said.text);
}

async function signedInOwner() {
	const signedIn = await owner();
	onTestFinished(() => retireWorkersAiAccount(signedIn.accountId));
	await scopeWorkersAiAccount(signedIn.accountId);
	await useIncluded(signedIn.context);
	return signedIn;
}

/** A signed-in owner on the included model, whose computer runs and refuses `blocks`. */
async function setUp(blocks: Block[]) {
	const signedIn = await signedInOwner();
	await computer(signedIn.context, signedIn.workspaceId, blocks);
	await start(signedIn.context, signedIn.workspaceId);
	return signedIn;
}

describe("a bot opening a page on the shared computer", () => {
	it("records a refused page load as one pending site request for its turn, pauses, and tells the model", async () => {
		const signedIn = await setUp([{ host: "example.org", kind: "navigation" }]);
		const { context, workspaceId, botId, accountId } = signedIn;
		try {
			const turnId = await openPages(signedIn, ["https://example.org/inbox"], {
				pauses: true,
			});

			await turnEnds(context, workspaceId, botId, turnId, "paused");
			expect(await blockedSites(context, workspaceId)).toEqual([
				{
					task: turnId,
					bot: botId,
					host: "example.org",
					kind: "navigation",
					screen: "load",
					status: "pending",
					firstAt: expect.any(String),
					lastAt: expect.any(String),
				},
			]);
			// The model reads what the tool said once the turn carries on.
			await replyToNextWorkersAiTurn({ account: accountId, deltas: ["I'll go on without it."] });
			await notNow(context, workspaceId, botId, turnId, "example.org");
			const [answer] = await toolResults(accountId);
			expect(answer).toMatch(/blocked/i);
			expect(answer).toContain("example.org");
			expect(answer).toMatch(/waiting for the owner/i);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("loads the whole page the bot asked for, path and query included, over https, and never another port's page", async () => {
		const signedIn = await setUp([]);
		const { context, workspaceId } = signedIn;
		try {
			await openPages(signedIn, [
				"https://example.com/pricing?plan=team",
				"http://example.org/docs",
				"https://example.net:8443/inbox",
			]);
			const loads = await context.request.get(at(workspaceId, "/__test/computer/control/loads"));
			expect(loads.status()).toBe(200);
			expect(await loads.json()).toEqual([
				"https://example.com/pricing?plan=team",
				"https://example.org/docs",
			]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("records the host the filter refused, not the one the bot asked for", async () => {
		// A sign-in redirect: the page the bot named loads, and sends Chrome to another host.
		const signedIn = await setUp([{ host: "accounts.example.com", kind: "navigation" }]);
		const { context, workspaceId } = signedIn;
		try {
			await openPages(signedIn, ["https://mail.example.com/"], { pauses: true });

			const sites = await blockedSites(context, workspaceId);
			expect(sites.map((site) => site.host)).toEqual(["accounts.example.com"]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("starts a stopped computer only for a valid page and uses the workspace's filter", async () => {
		const signedIn = await signedInOwner();
		const { context, workspaceId } = signedIn;
		await computer(context, workspaceId, [{ host: "example.org", kind: "navigation" }]);
		const state = async () => (await context.request.get(at(workspaceId, "/computer"))).json();
		try {
			await openPages(signedIn, ["file:///etc/hosts"]);
			await expect(state()).resolves.toMatchObject({ computer: "stopped" });
			await openPages(signedIn, ["https://example.org/"], { pauses: true });
			await expect(state()).resolves.toMatchObject({ computer: "running" });
			expect(await blockedSites(context, workspaceId)).toMatchObject([
				{ host: "example.org", status: "pending" },
			]);
		} finally {
			await stop(context, workspaceId);
		}
	});
});
