// The owner answers a site request in the conversation (#51). A bot's page load was blocked, so
// its turn paused with the request card; an answer changes the approved sites through the Worker
// and carries the task on. The computer is the synthetic instance, whose filter refuses the
// scripted hosts until they are allowed.
import type { Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { BlockedSite } from "../../src/workspace-rpc.ts";
import { open } from "../auth/visitor.ts";
import { at, type Block, computer, start, stop } from "./computer.ts";
import { addSpecialist, botStored, deleteBot, messages, owner, post, send } from "./owner.ts";
import {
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
async function setUp(blocks: Block[] = [{ host: HOST, kind: "navigation" }]) {
	const signedIn = await owner();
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
async function blockedOnPage(signedIn: Owner, page: Page) {
	await opensPage(`https://${HOST}/`);
	await open(page, "/");
	await send(page, TASK);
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

/** Takes the answer back: the one given at `answeredAt`, as a page shows it, or whichever stands. */
async function undo(
	{ context, workspaceId }: Owner,
	turn: Turn,
	host: string,
	answeredAt?: string,
) {
	const response = await context.request.post(
		at(workspaceId, `/site-requests/${turn.id}/${host}/undo`),
		{ data: { answeredAt } },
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

const card = (page: Page) => page.getByRole("region", { name: `Site request for ${HOST}` });

/** What the user messages of the model's last request said. */
async function lastAsked(accountId: string) {
	const last = (await workersAiConversations(accountId)).at(-1) ?? [];
	return last.filter((said) => said.role === "user").map((said) => said.text);
}

describe("a site request in the conversation", () => {
	it("allows only the blocked site on Allow this site, then loads the page again and carries on", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const page = await context.newPage();
		try {
			await blockedOnPage(signedIn, page);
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

	it("settles every request an answer covers, and Undo on any of them takes the whole answer back", async () => {
		const other = "example.org";
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		const standing = async (...turns: Turn[]) => {
			const asked = await siteRequests(signedIn);
			return turns.map(({ id }) => asked.find(({ task }) => task === id)?.status);
		};
		try {
			const first = await blocked(signedIn, "Read the front page.");
			const second = await blocked(signedIn, "Count the stories.");
			await computer(context, workspaceId, [{ host: other, kind: "navigation" }]);
			const third = await blocked(signedIn, "Open example.org.", `https://${other}/`);
			// Each page loads again once its site is allowed.
			await computer(context, workspaceId, []);

			// Not now is for the request it answers alone.
			await replyToNextWorkersAiTurn({ deltas: ["I’ll go without it."] });
			expect((await answer(signedIn, first, HOST, { kind: "not-now" })).status).toBe(200);
			await settledTurn(signedIn, first.message, "completed");
			expect(await standing(first, second, third)).toEqual(["declined", "pending", "pending"]);
			expect((await undo(signedIn, first, HOST)).status).toBe(200);

			// One site settles the requests for that site, and no other.
			await replyToNextWorkersAiTurn({ deltas: ["Thirty stories."] });
			expect((await answer(signedIn, second, HOST, { kind: "site" })).status).toBe(200);
			await settledTurn(signedIn, second.message, "completed");
			expect(await standing(first, second, third)).toEqual(["allowed", "allowed", "pending"]);
			expect((await undo(signedIn, first, HOST)).status).toBe(200);
			expect(await standing(first, second, third)).toEqual(["pending", "pending", "pending"]);
			expect(await sites(signedIn)).toEqual({ hosts: [], everySite: false });

			// Every site settles them all.
			await replyToNextWorkersAiTurn({ deltas: ["Opened."] });
			expect((await answer(signedIn, first, HOST, { kind: "all" })).status).toBe(200);
			await settledTurn(signedIn, third.message, "completed");
			expect(await standing(first, second, third)).toEqual(["allowed", "allowed", "allowed"]);
			expect((await undo(signedIn, third, other)).status).toBe(200);
			expect(await standing(first, second, third)).toEqual(["pending", "pending", "pending"]);
			expect(await sites(signedIn)).toEqual({ hosts: [], everySite: false });
		} finally {
			await stop(context, workspaceId);
		}
	}, 90_000);

	it("keeps a site a deleted bot's answer allowed, until Undo from another bot it settled, and brings back only that one's request", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		try {
			const writer = await addSpecialist(context, workspaceId, "Writer");
			await opensPage(`https://${HOST}/`);
			await post(context, workspaceId, writer, "Count the stories.");
			const its = async () =>
				Object.values(await botStored(context, workspaceId, writer)).find(
					(value) => (value as Turn | null)?.message === "Count the stories.",
				) as Turn;
			await poll(async () => (await its()).status).toBe("paused");
			expect((await deleteBot(context, workspaceId, writer)).body).toMatchObject({
				unfinished: { why: ["Waiting for your answer"], in: { name: "Writer" } },
			});
			const asked = await blocked(signedIn, "Read the front page.");
			await computer(context, workspaceId, []);
			for (const reply of ["Thirty stories.", "All read."]) {
				await replyToNextWorkersAiTurn({ deltas: [reply] });
			}
			const answered = await context.request.post(
				at(workspaceId, `/site-requests/${(await its()).id}/${HOST}?bot=${writer}`),
				{ data: { kind: "site" } },
			);
			expect(answered.status()).toBe(200);
			await settledTurn(signedIn, asked.message, "completed");
			await poll(async () => (await deleteBot(context, workspaceId, writer)).status).toBe(200);
			expect(await sites(signedIn)).toEqual({ hosts: [HOST], everySite: false });

			expect((await undo(signedIn, asked, HOST)).status).toBe(200);

			expect(await sites(signedIn)).toEqual({ hosts: [], everySite: false });
			const stored = await context.request.get(
				at(workspaceId, "/__test/computer/stored?prefix=blocked:"),
			);
			expect(Object.values((await stored.json()) as Record<string, BlockedSite>)).toMatchObject([
				{ bot: botId, status: "pending" },
			]);
		} finally {
			await stop(context, workspaceId);
		}
	}, 90_000);

	it("leaves a request waiting when an answer allows another site, so Undo still takes its own site away", async () => {
		const other = "example.org";
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		try {
			const declined = await blocked(signedIn, "Read the front page.");
			const allowed = await blocked(signedIn, "Count the stories.");
			await computer(context, workspaceId, [{ host: other, kind: "navigation" }]);
			const unrelated = await blocked(signedIn, "Open example.org.", `https://${other}/`);
			await computer(context, workspaceId, []);

			// Declined, then asked again once another answer has allowed its site.
			expect((await answer(signedIn, declined, HOST, { kind: "not-now" })).status).toBe(200);
			expect((await answer(signedIn, allowed, HOST, { kind: "site" })).status).toBe(200);
			expect((await undo(signedIn, declined, HOST)).status).toBe(200);

			expect((await answer(signedIn, unrelated, other, { kind: "site" })).status).toBe(200);
			expect((await undo(signedIn, allowed, HOST)).status).toBe(200);
			expect(await sites(signedIn)).toEqual({ hosts: [other], everySite: false });
			const asked = await siteRequests(signedIn);
			expect(asked.find(({ task }) => task === declined.id)?.status).toBe("pending");
		} finally {
			await stop(context, workspaceId);
		}
	}, 60_000);

	it("refuses Undo from a card whose answer another one has replaced", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		const answeredAt = async (turn: Turn) =>
			(await siteRequests(signedIn)).find(({ task }) => task === turn.id)?.answeredAt;
		try {
			const first = await blocked(signedIn, "Read the front page.");
			const second = await blocked(signedIn, "Count the stories.");
			expect((await answer(signedIn, first, HOST, { kind: "site" })).status).toBe(200);
			const shown = await answeredAt(first);
			expect((await undo(signedIn, first, HOST)).status).toBe(200);
			expect((await answer(signedIn, second, HOST, { kind: "site" })).status).toBe(200);

			const stale = await undo(signedIn, first, HOST, shown);
			expect(stale.status).toBe(409);
			expect(JSON.parse(stale.body)).toMatchObject({ request: { status: "allowed" } });
			expect((await sites(signedIn)).hosts).toEqual([HOST]);
			expect((await undo(signedIn, first, HOST, await answeredAt(first))).status).toBe(200);
			expect((await sites(signedIn)).hosts).toEqual([]);
		} finally {
			await stop(context, workspaceId);
		}
	}, 60_000);

	it("keeps sites restricted when Undo follows the owner's later choice in Settings", async () => {
		const allHost = "all.example";
		const setHost = "set.example";
		const signedIn = await setUp([allHost, setHost].map((host) => ({ host, kind: "navigation" })));
		const { context, workspaceId } = signedIn;
		try {
			const all = await blocked(signedIn, "Open the first site.", `https://${allHost}/`);
			const set = await blocked(signedIn, "Open the second site.", `https://${setHost}/`);
			// Declined first, so allowing every site doesn't settle it, then asked again.
			expect((await answer(signedIn, set, setHost, { kind: "not-now" })).status).toBe(200);
			expect((await answer(signedIn, all, allHost, { kind: "all" })).status).toBe(200);
			expect((await undo(signedIn, set, setHost)).status).toBe(200);
			expect((await answer(signedIn, set, setHost, { kind: "set", set: "reading" })).status).toBe(
				200,
			);
			const saved = await context.request.put(at(workspaceId, "/every-site"), {
				data: { everySite: false },
			});
			expect(saved.status()).toBe(200);

			expect((await undo(signedIn, set, setHost)).status).toBe(200);
			expect(await sites(signedIn)).toEqual({ hosts: [], everySite: false });
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("answers a request kept before each bot had its own key, and tells its bot once", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		const stored = async (prefix: string) => {
			const response = await context.request.get(
				at(workspaceId, `/__test/computer/stored?prefix=${prefix}`),
			);
			return Object.keys((await response.json()) as Record<string, unknown>);
		};
		try {
			const turn = await blocked(signedIn, TASK);
			const upgraded = await context.request.post(at(workspaceId, "/__test/computer/legacy-sites"));
			expect(upgraded.status()).toBe(204);
			expect(await stored("blocked:")).toEqual([`blocked:${turn.id}:${HOST}:${botId}`]);
			// The change kept under the old key is told once the workspace opens, then no more.
			expect((await context.request.post("/api/workspaces/open")).status()).toBe(200);
			await poll(() => stored("tell:")).toEqual([]);

			await replyToNextWorkersAiTurn({ deltas: ["Here are today’s top stories."] });
			expect((await answer(signedIn, turn, HOST, { kind: "site" })).status).toBe(200);
			await settledTurn(signedIn, TASK, "completed");
			expect(await stored("tell:")).toEqual([]);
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
});
