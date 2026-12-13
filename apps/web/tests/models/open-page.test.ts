// A bot turn opens a page on the shared computer through the open_page tool, and the Workspace
// object records each site the filter refused, one per host per turn (#49). A refused page load
// pauses the turn with a site request (#51). The computer is the synthetic instance, whose filter
// refuses the hosts each test scripts; the real filter's side is in feasibility/egress.test.ts and
// feasibility/containers-image.test.ts.
import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import { at, type Block, blockedSites, computer, start, stop } from "./computer.ts";
import { botStored, owner, post, streamedReply } from "./owner.ts";
import { replyToNextWorkersAiTurn, useIncluded, workersAiConversations } from "./workers-ai.ts";

/**
 * Runs one turn whose model opens each of `urls` in turn, then answers, unless a refused page
 * load pauses it first. Returns the turn's ID.
 */
async function openPages(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	urls: string[],
	{ pauses = false } = {},
) {
	for (const [index, url] of urls.entries()) {
		await replyToNextWorkersAiTurn({
			calls: [{ name: "open_page", arguments: { url }, id: `call_open_${index}` }],
		});
	}
	if (!pauses) await replyToNextWorkersAiTurn({ deltas: ["Done."] });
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

/** A signed-in owner on the included model, whose computer runs and refuses `blocks`. */
async function setUp(blocks: Block[]) {
	const signedIn = await owner();
	await useIncluded(signedIn.context);
	await computer(signedIn.context, signedIn.workspaceId, blocks);
	await start(signedIn.context, signedIn.workspaceId);
	return signedIn;
}

describe("a bot opening a page on the shared computer", () => {
	it("records a refused page load as one pending site request for its turn, pauses, and tells the model", async () => {
		const { context, workspaceId, botId, accountId } = await setUp([
			{ host: "example.org", kind: "navigation" },
		]);
		try {
			const turnId = await openPages(context, workspaceId, botId, ["https://example.org/inbox"], {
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
			await replyToNextWorkersAiTurn({ deltas: ["I'll go on without it."] });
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
		const { context, workspaceId, botId, accountId } = await setUp([]);
		try {
			await openPages(context, workspaceId, botId, [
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
			const answers = await toolResults(accountId);
			expect(answers.at(-1)).toMatch(/no page was opened/);
			// What a load shows is that the site answered, not that the browser shows the page.
			expect(answers[0]).toMatch(/HTTP \d+/);
			expect(answers[0]).toMatch(/not open in the computer's browser/);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("records only what the bot's own page load was refused, not what a screen was refused meanwhile", async () => {
		const { context, workspaceId, botId } = await setUp([
			{ host: "example.org", kind: "navigation" },
			// Someone browsing the main screen while the bot's page loads.
			{ host: "mail.example.net", kind: "navigation", screen: 0 },
		]);
		try {
			const turnId = await openPages(context, workspaceId, botId, ["https://example.org/"], {
				pauses: true,
			});
			await turnEnds(context, workspaceId, botId, turnId, "paused");
			expect(await blockedSites(context, workspaceId)).toEqual([
				expect.objectContaining({ task: turnId, host: "example.org", screen: "load" }),
			]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("keeps one record per refused host in a turn, and starts again in the next turn", async () => {
		const { context, workspaceId, botId, accountId } = await setUp([
			{ host: "example.org", kind: "navigation" },
		]);
		try {
			const first = await openPages(context, workspaceId, botId, ["https://example.org/"], {
				pauses: true,
			});
			await turnEnds(context, workspaceId, botId, first, "paused");
			// Declined, the host is refused again in the same turn without asking the owner again.
			await replyToNextWorkersAiTurn({
				calls: [{ name: "open_page", arguments: { url: "https://example.org/again" } }],
			});
			await replyToNextWorkersAiTurn({ deltas: ["Done."] });
			await notNow(context, workspaceId, botId, first, "example.org");
			expect((await toolResults(accountId)).at(-1)).toMatch(/chose not to allow/);
			const second = await openPages(context, workspaceId, botId, ["https://example.org/"], {
				pauses: true,
			});

			const sites = await blockedSites(context, workspaceId);
			expect(sites.map(({ task, host, status }) => ({ task, host, status }))).toEqual(
				expect.arrayContaining([
					{ task: first, host: "example.org", status: "declined" },
					{ task: second, host: "example.org", status: "pending" },
				]),
			);
			expect(sites).toHaveLength(2);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("records the host the filter refused, not the one the bot asked for", async () => {
		// A sign-in redirect: the page the bot named loads, and sends Chrome to another host.
		const { context, workspaceId, botId } = await setUp([
			{ host: "accounts.example.com", kind: "navigation" },
		]);
		try {
			await openPages(context, workspaceId, botId, ["https://mail.example.com/"], { pauses: true });

			const sites = await blockedSites(context, workspaceId);
			expect(sites.map((site) => site.host)).toEqual(["accounts.example.com"]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("records a refused subresource without reporting the page blocked", async () => {
		const { context, workspaceId, botId, accountId } = await setUp([
			{ host: "fonts.example.net", kind: "subresource" },
		]);
		try {
			await openPages(context, workspaceId, botId, ["https://example.com/"]);

			expect(await blockedSites(context, workspaceId)).toEqual([
				expect.objectContaining({ host: "fonts.example.net", kind: "subresource" }),
			]);
			const [answer] = await toolResults(accountId);
			expect(answer).not.toMatch(/blocked/i);
			expect(answer).toMatch(/loaded/i);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("keeps its records through the object's eviction and the computer's restart", async () => {
		const { context, workspaceId, botId } = await setUp([
			{ host: "example.org", kind: "navigation" },
		]);
		try {
			const before = await openPages(context, workspaceId, botId, ["https://example.org/"], {
				pauses: true,
			});
			const kept = await blockedSites(context, workspaceId);

			const evicted = await context.request.post(at(workspaceId, "/__test/evict"));
			expect(evicted.status()).toBe(204);
			expect(await blockedSites(context, workspaceId)).toEqual(kept);

			// A new instance's filter counts its records from the start again.
			await computer(context, workspaceId, [{ host: "example.net", kind: "navigation" }]);
			await start(context, workspaceId);
			const after = await openPages(context, workspaceId, botId, ["https://example.net/"], {
				pauses: true,
			});

			expect(await blockedSites(context, workspaceId)).toEqual(
				expect.arrayContaining([
					...kept,
					expect.objectContaining({ task: after, host: "example.net" }),
				]),
			);
			expect(kept).toEqual([expect.objectContaining({ task: before, host: "example.org" })]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("starts a stopped computer only for a valid page and uses the workspace's filter", async () => {
		const { context, workspaceId, botId } = await owner();
		await useIncluded(context);
		await computer(context, workspaceId, [{ host: "example.org", kind: "navigation" }]);
		const state = async () => (await context.request.get(at(workspaceId, "/computer"))).json();
		try {
			await openPages(context, workspaceId, botId, ["file:///etc/hosts"]);
			await expect(state()).resolves.toMatchObject({ computer: "stopped" });
			await openPages(context, workspaceId, botId, ["https://example.org/"], { pauses: true });
			await expect(state()).resolves.toMatchObject({ computer: "running" });
			expect(await blockedSites(context, workspaceId)).toMatchObject([
				{ host: "example.org", status: "pending" },
			]);
		} finally {
			await stop(context, workspaceId);
		}
	});
});
