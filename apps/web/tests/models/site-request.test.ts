// The owner answers a site request in the conversation (#51). A bot's page load was blocked, so
// its turn paused with the request card; an answer changes the approved sites through the Worker
// and carries the task on. The computer is the synthetic instance, whose filter refuses the
// scripted hosts until they are allowed.
import type { Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Fact, Turn } from "../../src/bot-rpc.ts";
import type { BlockedSite } from "../../src/workspace-rpc.ts";
import { gitHubUser, open } from "../auth/visitor.ts";
import { at, type Block, computer, start, stop } from "./computer.ts";
import { failNextOpenCodeRequest } from "./opencode.ts";
import {
	botStored,
	chooseDefault,
	connectKey,
	evictBot,
	messages,
	owner,
	PHONE,
	post,
	send,
} from "./owner.ts";
import {
	offerIncluded,
	releaseWorkersAiTurn,
	replyToNextWorkersAiTurn,
	useIncluded,
	workersAiConversations,
	workersAiRequests,
} from "./workers-ai.ts";

const HOST = "news.ycombinator.com";
const TASK = "Summarise today’s Hacker News front page";

type Owner = Awaited<ReturnType<typeof owner>>;

/** Reads `read` until it matches: a turn runs a model call or two before it pauses or ends. */
const poll = <T>(read: () => Promise<T>) => expect.poll(read, { timeout: 15_000 });

/** A signed-in owner on the included model, whose computer runs and refuses `blocks`. */
async function setUp(
	blocks: Block[] = [{ host: HOST, kind: "navigation" }],
	options: Parameters<typeof owner>[0] = {},
) {
	const signedIn = await owner(options);
	await useIncluded(signedIn.context);
	await computer(signedIn.context, signedIn.workspaceId, blocks);
	await start(signedIn.context, signedIn.workspaceId);
	return signedIn;
}

/** Scripts the model to say it's on it and open `url`, which the filter will refuse. */
const opensPage = (url: string) =>
	replyToNextWorkersAiTurn({
		deltas: ["On it."],
		calls: [{ name: "open_page", arguments: { url }, id: "call_open" }],
	});

/** The bot's turns, as it stored them. */
async function storedTurns({ context, workspaceId, botId }: Owner) {
	const stored = await botStored(context, workspaceId, botId);
	return Object.entries(stored).flatMap(([name, value]) =>
		name.startsWith("turn:") ? [value as Turn] : [],
	);
}

/** The turn the owner's message `message` started, once it has a status other than running. */
async function settledTurn(signedIn: Owner, message = TASK, status?: Turn["status"]) {
	let found: Turn | undefined;
	await poll(async () => {
		found = (await storedTurns(signedIn)).find((turn) => turn.message === message);
		return found?.status;
	}).toBe(status ?? "paused");
	if (!found) throw new Error("No such turn");
	return found;
}

/** Sends `TASK` from the page, whose model opens `url`, and waits for the card. */
async function blockedOnPage(signedIn: Owner, url = `https://${HOST}/`) {
	await opensPage(url);
	await open(signedIn.page, "/");
	await send(signedIn.page, TASK);
	return settledTurn(signedIn);
}

/** Sends `message` by API, whose model opens `url`, and waits for its turn to pause. */
async function blocked(signedIn: Owner, message: string, url = `https://${HOST}/`) {
	await opensPage(url);
	await post(signedIn.context, signedIn.workspaceId, signedIn.botId, message);
	return settledTurn(signedIn, message);
}

/** Answers the request for `host` in `turn` through the Worker, as the owner's page does. */
async function answer({ context, workspaceId }: Owner, turn: Turn, host: string, sent: object) {
	const response = await context.request.post(
		at(workspaceId, `/site-requests/${turn.id}/${host}`),
		{ data: sent },
	);
	return { status: response.status(), body: await response.text() };
}

async function undo({ context, workspaceId }: Owner, turn: Turn, host: string) {
	const response = await context.request.post(
		at(workspaceId, `/site-requests/${turn.id}/${host}/undo`),
	);
	return { status: response.status(), body: await response.text() };
}

/** The site requests the workspace keeps for the owner's Chief of Staff. */
async function siteRequests({ context, workspaceId, botId }: Owner) {
	const response = await context.request.get(at(workspaceId, `/bots/${botId}/site-requests`));
	expect(response.status()).toBe(200);
	return ((await response.json()) as { requests: BlockedSite[] }).requests;
}

async function sites({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/hosts"));
	expect(response.status()).toBe(200);
	return (await response.json()) as { hosts: string[]; everySite: boolean };
}

/** How many answered requests wait in the bot for their turn to carry on. */
async function carryOnsWaiting({ context, workspaceId, botId }: Owner) {
	const response = await context.request.get(at(workspaceId, `/bots/${botId}/__test/carry-ons`));
	expect(response.status()).toBe(200);
	return ((await response.json()) as { waiting: number }).waiting;
}

const card = (page: Page, host = HOST) =>
	page.getByRole("region", { name: `Site request for ${host}` });

/** What the user messages of the model's last request said. */
async function lastAsked(accountId: string) {
	const last = (await workersAiConversations(accountId)).at(-1) ?? [];
	return last.filter((said) => said.role === "user").map((said) => said.text);
}

describe("a site request in the conversation", () => {
	it("pauses the turn on a blocked page load and posts one card naming the host the filter blocked", async () => {
		// A redirect: the bot asked for one site and the filter refused another.
		const signedIn = await setUp();
		const { page, context, workspaceId } = signedIn;
		try {
			const turn = await blockedOnPage(signedIn, "https://hn.example.com/");

			expect(turn.siteRequests).toEqual([expect.objectContaining({ host: HOST })]);
			await poll(() => card(page).count()).toBe(1);
			// Wide, the actions sit in one row, the primary first.
			const allow = await card(page)
				.getByRole("button", { name: `Allow ${HOST}` })
				.boundingBox();
			const choose = await card(page).getByRole("button", { name: "Choose a set" }).boundingBox();
			expect(choose?.y).toBe(allow?.y);
			expect(choose?.x).toBeGreaterThan(allow?.x ?? Infinity);
			await poll(() => card(page).textContent()).toContain("Waiting for you");
			await poll(() => messages(page).textContent()).toContain(`I need ${HOST}`);
			expect(await siteRequests(signedIn)).toEqual([
				expect.objectContaining({ task: turn.id, host: HOST, status: "pending" }),
			]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("shows the owner every refusal since the start, the screen's too, without using up the request's", async () => {
		const screenHost = "cdn.example.net";
		const signedIn = await setUp([
			{ host: HOST, kind: "navigation" },
			{ host: screenHost, kind: "subresource", screen: 0 },
		]);
		const { context, workspaceId } = signedIn;
		const refusals = async () => {
			const response = await context.request.get(at(workspaceId, "/computer/refusals"));
			expect(response.status()).toBe(200);
			const { blocked } = (await response.json()) as { blocked: { host: string }[] };
			return blocked.map(({ host }) => host).sort();
		};
		try {
			await blocked(signedIn, TASK);

			expect(await refusals()).toEqual([screenHost, HOST].sort());
			// Read again, it answers the same, and the load's own record is still kept.
			expect(await refusals()).toEqual([screenHost, HOST].sort());
			expect((await siteRequests(signedIn)).map(({ host }) => host)).toEqual([HOST]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("allows only the blocked site on Allow this site, then loads the page again and carries on", async () => {
		const signedIn = await setUp();
		const { page, context, workspaceId, accountId } = signedIn;
		try {
			await blockedOnPage(signedIn);
			await replyToNextWorkersAiTurn({ deltas: ["Here are today’s top stories."] });

			await card(page)
				.getByRole("button", { name: `Allow ${HOST}` })
				.click();

			await poll(() => card(page).textContent()).toContain("allowed");
			await poll(() => messages(page).textContent()).toContain("Here are today’s top stories.");
			expect(await sites(signedIn)).toEqual({ hosts: [HOST], everySite: false });
			const turn = await settledTurn(signedIn, TASK, "completed");
			expect(turn.reply).toBe("On it.Here are today’s top stories.");
			// The reply is logged in two pieces around the pause; a phrase across them is found once.
			const searched = await context.request.get(
				at(workspaceId, `/bots/${signedIn.botId}/search?q=${encodeURIComponent("it.Here are")}`),
			);
			expect(searched.status()).toBe(200);
			expect(((await searched.json()) as { messages: { turnId: string }[] }).messages).toEqual([
				expect.objectContaining({ turnId: turn.id, speaker: "bot", text: turn.reply }),
			]);
			const told = (await lastAsked(accountId)).at(-1) ?? "";
			expect(told).toContain(`allowed ${HOST}`);
			expect(told).toMatch(/loaded/);
			expect(told).toContain(TASK);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("changes the approved sites through the Worker for a set, a confirmed list and every site, carrying each task on", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		try {
			const read = await blocked(signedIn, "Read Hacker News.");
			await replyToNextWorkersAiTurn({ deltas: ["Reading it."] });
			expect((await answer(signedIn, read, HOST, { kind: "set", set: "reading" })).status).toBe(
				200,
			);
			await settledTurn(signedIn, "Read Hacker News.", "completed");
			const sets = await context.request.get(at(workspaceId, "/site-sets"));
			const { sets: chosen } = (await sets.json()) as { sets: { id: string; chosen: boolean }[] };
			expect(chosen.filter((set) => set.chosen).map((set) => set.id)).toEqual(["reading"]);

			await computer(context, workspaceId, [{ host: "example.org", kind: "navigation" }]);
			const listed = await blocked(signedIn, "Open example.org.", "https://example.org/");
			await replyToNextWorkersAiTurn({ deltas: ["Opened."] });
			const list = { kind: "list", hosts: ["example.org", "www.example.org"] };
			expect((await answer(signedIn, listed, "example.org", list)).status).toBe(200);
			await settledTurn(signedIn, "Open example.org.", "completed");
			expect(await sites(signedIn)).toEqual({
				hosts: ["example.org", "www.example.org"],
				everySite: false,
			});

			await computer(context, workspaceId, [{ host: "example.com", kind: "navigation" }]);
			const everything = await blocked(signedIn, "Open example.com.", "https://example.com/");
			await replyToNextWorkersAiTurn({ deltas: ["Opened."] });
			expect((await answer(signedIn, everything, "example.com", { kind: "all" })).status).toBe(200);
			await settledTurn(signedIn, "Open example.com.", "completed");
			expect((await sites(signedIn)).everySite).toBe(true);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("has the model read a pasted list into exact sites, and allows nothing until the owner confirms", async () => {
		const signedIn = await setUp();
		const { page, context, workspaceId, accountId } = signedIn;
		try {
			await blockedOnPage(signedIn);
			await card(page).getByRole("button", { name: "More options" }).click();
			await page.getByRole("menuitem", { name: "Paste a list…" }).click();
			const pasted = "gmail, https://linear.app/team and the usual";
			await replyToNextWorkersAiTurn({
				deltas: [
					'{"hosts": ["mail.google.com", "accounts.google.com", "linear.app"], "unread": ["the usual"]}',
				],
			});
			await card(page).getByRole("textbox", { name: "Sites to allow" }).fill(pasted);
			await card(page).getByRole("button", { name: "Read list" }).click();

			const read = card(page).getByRole("list", { name: "Sites Ditto read" });
			await poll(() => read.textContent()).toContain("accounts.google.com");
			expect(await card(page).textContent()).toContain("Couldn’t read: the usual");
			expect((await lastAsked(accountId)).at(-1)).toBe(pasted);
			expect(await sites(signedIn)).toEqual({ hosts: [], everySite: false });

			await card(page).getByRole("button", { name: "Remove linear.app" }).click();
			const stillBlocked = "Hacker News is still blocked, so I stopped.";
			await replyToNextWorkersAiTurn({ deltas: [stillBlocked] });
			await card(page).getByRole("button", { name: "Allow 2 sites" }).click();

			await poll(() => card(page).textContent()).toContain("Your list allowed");
			expect(await sites(signedIn)).toEqual({
				hosts: ["mail.google.com", "accounts.google.com"],
				everySite: false,
			});
			await poll(() => messages(page).textContent()).toContain(stillBlocked);
			const told = (await lastAsked(accountId)).at(-1) ?? "";
			expect(told).toContain("The owner allowed a list of 2 sites");
			expect(told).toContain(`The page did not load: the shared computer blocked ${HOST}`);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("asks again before allowing every site, warning that bots can send files to any site", async () => {
		const signedIn = await setUp();
		const { page, context, workspaceId } = signedIn;
		try {
			await blockedOnPage(signedIn);
			await card(page).getByRole("button", { name: "More options" }).click();
			await page.getByRole("menuitem", { name: "Allow all sites…" }).click();

			await poll(() => card(page).textContent()).toContain("send files from the shared computer");
			expect((await sites(signedIn)).everySite).toBe(false);
			await replyToNextWorkersAiTurn({ deltas: ["Carrying on."] });
			await card(page).getByRole("button", { name: "Allow all sites" }).click();

			await poll(() => card(page).textContent()).toContain("Every site allowed");
			expect((await sites(signedIn)).everySite).toBe(true);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("carries on without the site on Not now, and the model is asked to say whether it can", async () => {
		const signedIn = await setUp();
		const { page, context, workspaceId, accountId } = signedIn;
		try {
			await blockedOnPage(signedIn);
			const stopped = "I can’t summarise it without the site, so I stopped.";
			await replyToNextWorkersAiTurn({ deltas: [stopped] });
			await card(page).getByRole("button", { name: "More options" }).click();
			await page.getByRole("menuitem", { name: "Not now" }).click();

			await poll(() => card(page).textContent()).toContain(`${HOST} not allowed`);
			await poll(() => messages(page).textContent()).toContain(stopped);
			const told = (await lastAsked(accountId)).at(-1) ?? "";
			expect(told).toContain("Not now");
			expect(told).toMatch(/say which/);
			// It names the task it answers, as another paused on the same site would be named.
			expect(told).toContain(TASK);
			expect(await sites(signedIn)).toEqual({ hosts: [], everySite: false });
			expect(await siteRequests(signedIn)).toEqual([
				expect.objectContaining({ host: HOST, status: "declined" }),
			]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("does not resume a shell approval when an earlier site answer changes", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const command = "git status";
		const run = () =>
			replyToNextWorkersAiTurn({ calls: [{ name: "shell", arguments: { command } }] });
		try {
			const turn = await blocked(signedIn, TASK);
			await run();
			await replyToNextWorkersAiTurn({ deltas: ['{"verdict":"ask"}'] });
			expect((await answer(signedIn, turn, HOST, { kind: "site" })).status).toBe(200);
			const waiting = async () => (await storedTurns(signedIn)).find((each) => each.id === turn.id);
			await poll(async () => (await waiting())?.waitsForApproval).toEqual(expect.any(String));
			await settledTurn(signedIn);
			const approvals = await context.request.get(at(workspaceId, "/approvals"));
			const [request] = (
				(await approvals.json()) as { approvals: { id: string; digest: string }[] }
			).approvals;
			if (!request) throw new Error("No shell approval");
			const calls = (await workersAiRequests(accountId)).length;
			expect((await undo(signedIn, turn, HOST)).status).toBe(200);
			expect((await answer(signedIn, turn, HOST, { kind: "not-now" })).status).toBe(200);
			await poll(() => carryOnsWaiting(signedIn)).toBe(0);
			await expect(waiting()).resolves.toMatchObject({
				status: "paused",
				waitsForApproval: request.id,
			});
			expect(await workersAiRequests(accountId)).toHaveLength(calls);
			await run();
			await replyToNextWorkersAiTurn({ deltas: ["Checked."] });
			const decision = await context.request.post(at(workspaceId, `/approvals/${request.id}`), {
				data: { decision: "approve", digest: request.digest },
			});
			expect(decision.status()).toBe(200);
			await settledTurn(signedIn, TASK, "completed");
			const ran = await context.request.get(at(workspaceId, "/__test/computer/control/shells"));
			await expect(ran.json()).resolves.toEqual([command]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("undoes an answer's own change to the approved sites, keeping what a later answer asked for", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		try {
			const before = await context.request.put(at(workspaceId, "/hosts"), {
				data: { hosts: ["www.reddit.com"] },
			});
			expect(before.status()).toBe(200);
			const first = await blocked(signedIn, "Read Hacker News.");
			await replyToNextWorkersAiTurn({ deltas: ["Reading."] });
			const firstList = { kind: "list", hosts: [HOST, "www.reddit.com", "example.org"] };
			expect((await answer(signedIn, first, HOST, firstList)).status).toBe(200);
			await settledTurn(signedIn, "Read Hacker News.", "completed");

			await computer(context, workspaceId, [{ host: "example.net", kind: "navigation" }]);
			const second = await blocked(signedIn, "Open example.net.", "https://example.net/");
			await replyToNextWorkersAiTurn({ deltas: ["Opened."] });
			const secondList = { kind: "list", hosts: ["example.net", "example.org"] };
			expect((await answer(signedIn, second, "example.net", secondList)).status).toBe(200);
			await settledTurn(signedIn, "Open example.net.", "completed");

			expect((await undo(signedIn, first, HOST)).status).toBe(200);
			expect((await sites(signedIn)).hosts).toEqual([
				"www.reddit.com",
				"example.org",
				"example.net",
			]);
			expect(await siteRequests(signedIn)).toEqual(
				expect.arrayContaining([expect.objectContaining({ host: HOST, status: "pending" })]),
			);
			expect((await undo(signedIn, second, "example.net")).status).toBe(200);
			expect(await sites(signedIn)).toEqual({ hosts: ["www.reddit.com"], everySite: false });

			// Answered again once its task has finished, the sites change but the task never reruns.
			const calls = (await workersAiRequests(accountId)).length;
			expect((await answer(signedIn, first, HOST, { kind: "all" })).status).toBe(200);
			expect((await sites(signedIn)).everySite).toBe(true);
			// The bot takes the answer and drops it, the task being over.
			await poll(() => carryOnsWaiting(signedIn)).toBe(0);
			expect((await settledTurn(signedIn, "Read Hacker News.", "completed")).reply).toBe(
				"On it.Reading.",
			);
			expect(await workersAiRequests(accountId)).toHaveLength(calls);
			expect((await undo(signedIn, first, HOST)).status).toBe(200);
			expect(await sites(signedIn)).toEqual({ hosts: ["www.reddit.com"], everySite: false });
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("carries a paused turn on after an eviction cut off the turn its answer waited behind", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId, accountId } = signedIn;
		const other = "Draft the weekly update.";
		try {
			const paused = await blocked(signedIn, "Read Hacker News.");
			await replyToNextWorkersAiTurn({ deltas: ["Drafting."], hold: true });
			// Its stream breaks with the eviction.
			void post(context, workspaceId, botId, other).catch(() => null);
			await poll(
				async () => (await storedTurns(signedIn)).find((turn) => turn.message === other)?.reply,
			).toBe("Drafting.");

			// The owner answers while the bot is busy, and the bot is evicted before it is free.
			expect((await answer(signedIn, paused, HOST, { kind: "not-now" })).status).toBe(200);
			await evictBot(context, workspaceId, botId);
			await releaseWorkersAiTurn(accountId);

			await settledTurn(signedIn, other, "failed");
			await settledTurn(signedIn, "Read Hacker News.", "completed");
			expect((await lastAsked(accountId)).join("\n")).toContain("Not now");
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("ends a paused turn with its reply so far once answered, when its pair has no model any more", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		try {
			const paused = await blocked(signedIn, "Read Hacker News.");
			const calls = (await workersAiRequests(accountId)).length;
			// No model for the turn's pair: it can't carry on, so it stops where it was.
			await offerIncluded(context, false);
			expect((await answer(signedIn, paused, HOST, { kind: "not-now" })).status).toBe(200);

			const ended = await settledTurn(signedIn, "Read Hacker News.", "failed");
			expect(ended.reply).toBe(paused.reply);
			expect(await workersAiRequests(accountId)).toHaveLength(calls);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("still carries the task on when the bot can't be told about the answer at first", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		try {
			const paused = await blocked(signedIn, "Read Hacker News.");
			// The answer is kept, but the first try to tell the bot about it fails.
			const failing = await context.request.put(at(workspaceId, "/__test/tell-fails"), {
				data: { count: 1 },
			});
			expect(failing.status()).toBe(204);
			await replyToNextWorkersAiTurn({ deltas: ["Here are today’s top stories."] });
			expect((await answer(signedIn, paused, HOST, { kind: "site" })).status).toBe(200);

			const done = await settledTurn(signedIn, "Read Hacker News.", "completed");
			expect(done.reply).toBe("On it.Here are today’s top stories.");
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("carries a paused turn on behind an interrupted one, without losing the interrupted one", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		const other = "Draft the weekly update.";
		try {
			const paused = await blocked(signedIn, "Read Hacker News.");
			// The next turn runs on OpenCode, which is down for its first request.
			const key = await connectKey(context);
			await chooseDefault(context, { connectionId: "opencode", model: "deepseek-v4.1-flash" });
			await failNextOpenCodeRequest(key, { status: 503 });
			const interrupted = await post(context, workspaceId, botId, other);
			expect(interrupted.body).toContain('"status":"interrupted"');

			expect((await answer(signedIn, paused, HOST, { kind: "not-now" })).status).toBe(200);
			// Both finish: the interrupted turn once OpenCode answers, and the paused one too.
			await expect
				.poll(async () => (await storedTurns(signedIn)).find((turn) => turn.message === other), {
					timeout: 30_000,
				})
				.toMatchObject({ status: "completed", interruption: "Unavailable" });
			await settledTurn(signedIn, "Read Hacker News.", "completed");
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("keeps the blocked page as the source of what the turn saves once it carries on, even after an eviction", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		try {
			const paused = await blocked(signedIn, "Read Hacker News.");
			await evictBot(context, workspaceId, botId);
			await replyToNextWorkersAiTurn({
				calls: [{ name: "remember", arguments: { text: "The owner reads Hacker News daily." } }],
			});
			await replyToNextWorkersAiTurn({ deltas: ["Noted, without the site."] });
			expect((await answer(signedIn, paused, HOST, { kind: "not-now" })).status).toBe(200);
			await settledTurn(signedIn, "Read Hacker News.", "completed");

			const read = await context.request.get(at(workspaceId, `/bots/${botId}/memory`));
			expect(read.status()).toBe(200);
			expect(((await read.json()) as { facts: Fact[] }).facts).toEqual([
				expect.objectContaining({
					unverified: true,
					source: expect.objectContaining({ kind: "site", turnId: paused.id }),
				}),
			]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("brings the restriction back when the owner picks a set while every site is allowed, and Undo allows every site again", async () => {
		const signedIn = await setUp([
			{ host: HOST, kind: "navigation" },
			{ host: "example.org", kind: "navigation" },
		]);
		const { context, workspaceId } = signedIn;
		try {
			const first = await blocked(signedIn, "Read Hacker News.");
			const second = await blocked(signedIn, "Open example.org.", "https://example.org/");
			expect((await answer(signedIn, first, HOST, { kind: "all" })).status).toBe(200);
			expect((await sites(signedIn)).everySite).toBe(true);

			const reading = { kind: "set", set: "reading" };
			expect((await answer(signedIn, second, "example.org", reading)).status).toBe(200);
			expect(await sites(signedIn)).toEqual({ hosts: ["example.org"], everySite: false });
			expect((await undo(signedIn, second, "example.org")).status).toBe(200);
			expect(await sites(signedIn)).toEqual({ hosts: [], everySite: true });

			// Answered with the set again, then both answers undone: nothing allows every site.
			expect((await answer(signedIn, second, "example.org", reading)).status).toBe(200);
			expect((await undo(signedIn, first, HOST)).status).toBe(200);
			expect((await undo(signedIn, second, "example.org")).status).toBe(200);
			expect(await sites(signedIn)).toEqual({ hosts: [], everySite: false });
		} finally {
			await stop(context, workspaceId);
		}
	});

	it.each(["a later list answer", "a later settings choice"])(
		"keeps sites restricted when Undo follows %s",
		async (later) => {
			const allHost = "all.example";
			const setHost = "set.example";
			const listHost = "list.example";
			const signedIn = await setUp(
				[allHost, setHost, listHost].map((host) => ({ host, kind: "navigation" })),
			);
			const { context, workspaceId } = signedIn;
			try {
				const all = await blocked(signedIn, "Open the first site.", `https://${allHost}/`);
				const set = await blocked(signedIn, "Open the second site.", `https://${setHost}/`);
				const list = await blocked(signedIn, "Open the third site.", `https://${listHost}/`);
				expect((await answer(signedIn, all, allHost, { kind: "all" })).status).toBe(200);
				expect((await answer(signedIn, set, setHost, { kind: "set", set: "reading" })).status).toBe(
					200,
				);

				if (later === "a later list answer") {
					expect(
						(await answer(signedIn, list, listHost, { kind: "list", hosts: [listHost] })).status,
					).toBe(200);
				} else {
					const saved = await context.request.put(at(workspaceId, "/every-site"), {
						data: { everySite: false },
					});
					expect(saved.status()).toBe(200);
				}

				expect((await undo(signedIn, set, setHost)).status).toBe(200);
				expect(await sites(signedIn)).toEqual({
					hosts: later === "a later list answer" ? [listHost] : [],
					everySite: false,
				});
				if (later === "a later list answer") {
					expect((await undo(signedIn, list, listHost)).status).toBe(200);
					expect(await sites(signedIn)).toEqual({ hosts: [], everySite: true });
				}
			} finally {
				await stop(context, workspaceId);
			}
		},
	);

	it("updates the card on every open device without a reload, whichever answers", async () => {
		const user = gitHubUser();
		const signedIn = await setUp(undefined, { user });
		const other = await owner({ user });
		const { page, context, workspaceId } = signedIn;
		try {
			await blockedOnPage(signedIn);
			await open(other.page, "/");
			await poll(() => card(other.page).textContent()).toContain("Waiting for you");

			await replyToNextWorkersAiTurn({ deltas: ["Here they are."] });
			await card(page)
				.getByRole("button", { name: `Allow ${HOST}` })
				.click();
			await poll(() => card(other.page).textContent()).toContain(`${HOST} allowed`);
			await settledTurn(signedIn, TASK, "completed");

			await card(other.page).getByRole("button", { name: "Undo" }).click();
			await poll(() => card(page).textContent()).toContain("Waiting for you");
			expect(await sites(signedIn)).toEqual({ hosts: [], everySite: false });
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("refuses another account's answer, Undo and list reading alike", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		try {
			const turn = await blocked(signedIn, TASK);
			const stranger = await owner();
			for (const workspace of [workspaceId, stranger.workspaceId]) {
				for (const action of ["", "/undo", "/read-list"]) {
					const path = `/site-requests/${turn.id}/${HOST}${action}`;
					const tried = await stranger.context.request.post(at(workspace, path), {
						data: { kind: "all", text: "every site" },
					});
					expect(tried.status(), `${workspace}${path}`).toBe(404);
				}
			}
			expect(await sites(signedIn)).toEqual({ hosts: [], everySite: false });
			expect(await siteRequests(signedIn)).toEqual([
				expect.objectContaining({ host: HOST, status: "pending" }),
			]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("stacks the card's actions on a phone and opens a choice in a sheet over it", async () => {
		const signedIn = await setUp(undefined, PHONE);
		const { page, context, workspaceId } = signedIn;
		try {
			await blockedOnPage(signedIn);
			await poll(() => card(page).count()).toBe(1);
			const allow = await card(page)
				.getByRole("button", { name: `Allow ${HOST}` })
				.boundingBox({ timeout: 5_000 });
			const choose = await card(page)
				.getByRole("button", { name: "Choose a set" })
				.boundingBox({ timeout: 5_000 });
			expect(choose?.y).toBeGreaterThan(allow?.y ?? Infinity);
			expect(choose?.width).toBe(allow?.width);

			await card(page).getByRole("button", { name: "Choose a set" }).click({ timeout: 5_000 });
			const sheet = page.getByRole("dialog", { name: "Choose a set" });
			await poll(() => sheet.isVisible()).toBe(true);
			// The sheet hides the page from assistive tech, so the card is found by its label alone.
			const behind = page.locator(`[aria-label="Site request for ${HOST}"]`);
			expect(await behind.textContent()).toContain("Waiting for you");
			await sheet.getByRole("button", { name: "View", exact: true }).first().click();
			expect(await sheet.textContent()).toContain("www.reddit.com");
			await sheet.getByRole("button", { name: "Hide", exact: true }).click();
			await replyToNextWorkersAiTurn({ deltas: ["Reading it."] });
			await sheet.getByRole("button", { name: /^Allow \d+ sites$/ }).click({ timeout: 5_000 });

			await poll(() => card(page).textContent()).toContain("Reading & news allowed");
			await poll(() => sheet.isVisible()).toBe(false);
		} finally {
			await stop(context, workspaceId);
		}
	});
});
