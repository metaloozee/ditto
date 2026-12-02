// The owner answers a site request in the conversation (#51). A bot's page load was blocked, so
// its turn paused with the request card; an answer changes the approved sites through the Worker
// and carries the task on. The computer is the synthetic instance, whose filter refuses the
// scripted hosts until they are allowed.
import type { Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { BlockedSite } from "../../src/workspace-rpc.ts";
import { gitHubUser, open } from "../auth/visitor.ts";
import { at, type Block, computer, start, stop } from "./computer.ts";
import { botStored, messages, owner, PHONE, post, send } from "./owner.ts";
import { replyToNextWorkersAiTurn, useIncluded, workersAiConversations } from "./workers-ai.ts";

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
			const told = (await lastAsked(accountId)).at(-1) ?? "";
			expect(told).toContain(`allowed ${HOST}`);
			expect(told).toMatch(/loaded/);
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
			await replyToNextWorkersAiTurn({ deltas: ["Carrying on."] });
			await card(page).getByRole("button", { name: "Allow 2 sites" }).click();

			await poll(() => card(page).textContent()).toContain("Your list allowed");
			expect(await sites(signedIn)).toEqual({
				hosts: ["mail.google.com", "accounts.google.com"],
				everySite: false,
			});
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("asks again before allowing every site, saying saved logins stay on", async () => {
		const signedIn = await setUp();
		const { page, context, workspaceId } = signedIn;
		try {
			await blockedOnPage(signedIn);
			await card(page).getByRole("button", { name: "More options" }).click();
			await page.getByRole("menuitem", { name: "Allow all sites…" }).click();

			await poll(() => card(page).textContent()).toContain("Your saved logins stay on");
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
			expect(await sites(signedIn)).toEqual({ hosts: [], everySite: false });
			expect(await siteRequests(signedIn)).toEqual([
				expect.objectContaining({ host: HOST, status: "declined" }),
			]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("undoes an answer's own change to the approved sites, keeping what a later answer asked for", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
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

			await replyToNextWorkersAiTurn({ deltas: ["Again."] });
			expect((await answer(signedIn, first, HOST, { kind: "all" })).status).toBe(200);
			expect((await sites(signedIn)).everySite).toBe(true);
			await poll(
				async () => (await settledTurn(signedIn, "Read Hacker News.", "completed")).reply,
			).toBe("On it.Reading.Again.");
			expect((await undo(signedIn, first, HOST)).status).toBe(200);
			expect(await sites(signedIn)).toEqual({ hosts: ["www.reddit.com"], everySite: false });
		} finally {
			await stop(context, workspaceId);
		}
	});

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
			await replyToNextWorkersAiTurn({ deltas: ["Reading it."] });
			await sheet.getByRole("button", { name: /^Allow \d+ sites$/ }).click({ timeout: 5_000 });

			await poll(() => card(page).textContent()).toContain("Reading & news allowed");
			await poll(() => sheet.isVisible()).toBe(false);
		} finally {
			await stop(context, workspaceId);
		}
	});
});
