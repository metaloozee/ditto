import type { Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { ApprovedSites, BlockedSite } from "../../src/workspace-rpc.ts";
import { open } from "../auth/visitor.ts";
import { addressAsked, at, type Block, computer, start, stop } from "./computer.ts";
import { addSpecialist, botStored, deleteBot, messages, owner, post, send } from "./owner.ts";
import {
	replyToNextTurnOf,
	replyToNextWorkersAiTurn,
	useIncluded,
	workersAiConversations,
	workersAiRequests,
} from "./workers-ai.ts";

const HOST = "news.ycombinator.com";
const TASK = "Summarise today’s Hacker News front page";

type Owner = Awaited<ReturnType<typeof owner>>;

const poll = <T>(read: () => Promise<T>) => expect.poll(read, { timeout: 15_000 });

async function setUp(blocks: Block[] = [{ host: HOST, kind: "navigation" }]) {
	const signedIn = await owner();
	await useIncluded(signedIn.context);
	await computer(signedIn.context, signedIn.workspaceId, blocks);
	await start(signedIn.context, signedIn.workspaceId);
	return signedIn;
}

const opensPage = (url: string) =>
	replyToNextWorkersAiTurn({
		deltas: ["On it."],
		calls: [{ name: "open_page", arguments: { url }, id: "call_open" }],
	});

async function storedTurns({ context, workspaceId, botId }: Owner) {
	const stored = await botStored(context, workspaceId, botId);
	return Object.entries(stored).flatMap(([name, value]) =>
		name.startsWith("turn:") ? [value as Turn] : [],
	);
}

async function settledTurn(signedIn: Owner, message = TASK, status?: Turn["status"]) {
	let found: Turn | undefined;
	await poll(async () => {
		found = (await storedTurns(signedIn)).find((turn) => turn.message === message);
		return found?.status;
	}).toBe(status ?? "paused");
	if (!found) throw new Error("No such turn");
	return found;
}

async function blockedOnPage(signedIn: Owner, page: Page) {
	await opensPage(`https://${HOST}/`);
	await open(page, "/");
	await send(page, TASK);
	return settledTurn(signedIn);
}

async function blocked(signedIn: Owner, message: string, url = `https://${HOST}/`) {
	await opensPage(url);
	await post(signedIn.context, signedIn.workspaceId, signedIn.botId, message);
	return settledTurn(signedIn, message);
}

async function answer({ context, workspaceId }: Owner, turn: Turn, host: string, sent: object) {
	const url = await addressAsked(context, workspaceId, { task: turn.id, host });
	const response = await context.request.post(
		at(workspaceId, `/site-requests/${turn.id}/${host}`),
		{ data: { url, ...sent } },
	);
	return { status: response.status(), body: await response.text() };
}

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

async function inSettings(
	{ context, workspaceId }: Owner,
	change: "put" | "delete",
	path: string,
	data?: object,
) {
	const response = await context.request[change](at(workspaceId, path), data ? { data } : {});
	expect(response.status(), await response.text()).toBe(200);
}

async function carryOnsWaiting({ context, workspaceId, botId }: Owner) {
	const response = await context.request.get(at(workspaceId, `/bots/${botId}/__test/carry-ons`));
	expect(response.status()).toBe(200);
	return ((await response.json()) as { waiting: number }).waiting;
}

const card = (page: Page) => page.getByRole("region", { name: `Site request for ${HOST}` });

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

	it("shows the whole address in the conversation and on the Desk, and opens exactly that one", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		const kept = "kept-from-a-private-page-".repeat(20);
		const first = `https://${HOST}/first`;
		const second = `https://${HOST}/submit?note=${kept}END`;
		try {
			await replyToNextWorkersAiTurn({
				calls: [
					{ name: "open_page", arguments: { url: first } },
					{ name: "open_page", arguments: { url: `${second}#hidden` } },
				],
			});
			await post(context, workspaceId, signedIn.botId, TASK);
			const turn = await settledTurn(signedIn);
			await poll(async () => (await siteRequests(signedIn)).map(({ url }) => url)).toEqual([
				second,
			]);

			const page = await context.newPage();
			await open(page, "/");
			for (const show of [
				async () => {},
				() => page.getByRole("button", { name: /^Desk/ }).click(),
			]) {
				await show();
				await card(page).getByText(second.slice(0, 300)).waitFor();
				expect(await card(page).textContent()).not.toContain("END");
				const whole = card(page).getByRole("button", { name: /^Show all \d+ characters$/ });
				expect(await whole.textContent()).toBe(`Show all ${second.length} characters`);
				await whole.click();
				await card(page).getByText(second, { exact: true }).waitFor();
			}

			const stale = await answer(signedIn, turn, HOST, { kind: "site", url: first });
			expect(stale.status).toBe(409);
			expect(await sites(signedIn)).toEqual({ hosts: [], everySite: false });
			await replyToNextWorkersAiTurn({ deltas: ["Posted."] });
			expect((await answer(signedIn, turn, HOST, { kind: "site", url: second })).status).toBe(200);
			await settledTurn(signedIn, TASK, "completed");
			const loads = await context.request.get(at(workspaceId, "/__test/computer/control/loads"));
			expect(await loads.json()).toEqual([first, second, second]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("opens nothing by itself for a request that was stored without its address", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, accountId } = signedIn;
		const url = `https://${HOST}/first`;
		const loads = async () =>
			(await context.request.get(at(workspaceId, "/__test/computer/control/loads"))).json();
		try {
			const turn = await blocked(signedIn, TASK, url);
			const forgotten = await context.request.post(
				at(workspaceId, "/__test/computer/forget-addresses"),
			);
			expect(forgotten.status()).toBe(204);
			const page = await context.newPage();
			await open(page, "/");
			await card(page)
				.getByText(/address wasn’t kept/)
				.waitFor();
			await computer(context, workspaceId, []);
			await start(context, workspaceId);
			const before = await loads();
			await replyToNextWorkersAiTurn({ deltas: ["I'll open it again."] });
			await card(page)
				.getByRole("button", { name: `Allow ${HOST}` })
				.click();
			await settledTurn(signedIn, TASK, "completed");
			expect(await loads()).toEqual(before);
			expect(await sites(signedIn)).toEqual({ hosts: [HOST], everySite: false });
			const told = JSON.stringify((await workersAiConversations(accountId)).at(-1));
			expect(told).toContain(`The owner allowed ${HOST}. Nothing was opened yet`);
			expect(turn.siteRequests).toMatchObject([{ host: HOST, url }]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("refuses an answer that names no address once the request has one", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		try {
			const turn = await blocked(signedIn, TASK);
			const blind = await answer(signedIn, turn, HOST, { kind: "site", url: undefined });
			expect(blind.status).toBe(409);
			expect(blind.body).toContain("Look at it again");
			expect(await sites(signedIn)).toEqual({ hosts: [], everySite: false });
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
			await poll(async () => (await waiting())?.waitsForAnswers).toEqual([expect.any(String)]);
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
				waitsForAnswers: [request.id],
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
			const before = await context.request.put(at(workspaceId, "/hosts/www.reddit.com"));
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

			const calls = (await workersAiRequests(accountId)).length;
			expect((await answer(signedIn, first, HOST, { kind: "all" })).status).toBe(200);
			expect((await sites(signedIn)).everySite).toBe(true);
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
			await computer(context, workspaceId, []);

			await replyToNextWorkersAiTurn({ deltas: ["I’ll go without it."] });
			expect((await answer(signedIn, first, HOST, { kind: "not-now" })).status).toBe(200);
			await settledTurn(signedIn, first.message, "completed");
			expect(await standing(first, second, third)).toEqual(["declined", "pending", "pending"]);
			expect((await undo(signedIn, first, HOST)).status).toBe(200);

			await replyToNextWorkersAiTurn({ deltas: ["Thirty stories."] });
			expect((await answer(signedIn, second, HOST, { kind: "site" })).status).toBe(200);
			await settledTurn(signedIn, second.message, "completed");
			expect(await standing(first, second, third)).toEqual(["allowed", "allowed", "pending"]);
			expect((await undo(signedIn, first, HOST)).status).toBe(200);
			expect(await standing(first, second, third)).toEqual(["pending", "pending", "pending"]);
			expect(await sites(signedIn)).toEqual({ hosts: [], everySite: false });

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
			const asked = await blocked(signedIn, "Read the front page.");
			await computer(context, workspaceId, []);
			for (const reply of ["Thirty stories.", "All read."]) {
				await replyToNextWorkersAiTurn({ deltas: [reply] });
			}
			const task = (await its()).id;
			const url = await addressAsked(context, workspaceId, { task, host: HOST, bot: writer });
			const answered = await context.request.post(
				at(workspaceId, `/site-requests/${task}/${HOST}?bot=${writer}`),
				{ data: { kind: "site", url } },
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

	it("never lets Undo bring back what the owner removed in Settings, or take away what they added there", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		const kinds = [
			{ answer: { kind: "site" }, remove: () => inSettings(signedIn, "delete", `/hosts/${HOST}`) },
			{
				answer: { kind: "set", set: "reading" },
				remove: () => inSettings(signedIn, "delete", "/site-sets/reading"),
			},
			{
				answer: { kind: "all" },
				remove: () => inSettings(signedIn, "put", "/every-site", { everySite: false }),
			},
		] as const;
		const approved = async () => {
			const response = await context.request.get(at(workspaceId, "/sites"));
			const { computer: _, ...choice } = (await response.json()) as ApprovedSites;
			return choice;
		};
		const nothing = { hosts: [], sets: [], everySite: false };
		try {
			for (const { answer: given, remove } of kinds) {
				const first = await blocked(signedIn, `First, ${given.kind}.`);
				expect((await answer(signedIn, first, HOST, given)).status).toBe(200);
				await remove();
				expect(await approved()).toEqual(nothing);
				const second = await blocked(signedIn, `Second, ${given.kind}.`);
				expect((await answer(signedIn, second, HOST, given)).status).toBe(200);
				expect((await undo(signedIn, second, HOST)).status).toBe(200);
				expect(await approved()).toEqual(nothing);
				expect((await answer(signedIn, second, HOST, { kind: "not-now" })).status).toBe(200);
			}

			const third = await blocked(signedIn, "Third.");
			expect((await answer(signedIn, third, HOST, { kind: "site" })).status).toBe(200);
			await inSettings(signedIn, "put", `/hosts/${HOST}`);
			expect((await undo(signedIn, third, HOST)).status).toBe(200);
			expect(await approved()).toEqual({ ...nothing, hosts: [HOST] });
			await inSettings(signedIn, "delete", `/hosts/${HOST}`);

			const all = await blocked(signedIn, "Everything.");
			expect((await answer(signedIn, all, HOST, { kind: "not-now" })).status).toBe(200);
			expect((await undo(signedIn, all, HOST)).status).toBe(200);
			const listed = await blocked(signedIn, "Just a list.");
			expect((await answer(signedIn, listed, HOST, { kind: "not-now" })).status).toBe(200);
			expect((await answer(signedIn, all, HOST, { kind: "all" })).status).toBe(200);
			expect((await undo(signedIn, listed, HOST)).status).toBe(200);
			const list = { kind: "list", hosts: [HOST] };
			expect((await answer(signedIn, listed, HOST, list)).status).toBe(200);
			await inSettings(signedIn, "delete", `/hosts/${HOST}`);
			expect((await undo(signedIn, listed, HOST)).status).toBe(200);
			expect(await approved()).toEqual(nothing);
		} finally {
			await stop(context, workspaceId);
		}
	}, 90_000);

	it("carries on a waiting task when the owner adds its site in Settings, and Undo takes that back even after the add was sent twice", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		const statuses = async () => (await siteRequests(signedIn)).map(({ status }) => status);
		try {
			const first = await blocked(signedIn, "Read the front page.");
			const second = await blocked(signedIn, "Count the stories.");
			await computer(context, workspaceId, []);
			await inSettings(signedIn, "put", "/hosts/example.org");
			expect(await statuses()).toEqual(["pending", "pending"]);
			for (const reply of ["All read.", "Thirty stories."]) {
				await replyToNextWorkersAiTurn({ deltas: [reply] });
			}
			await inSettings(signedIn, "put", `/hosts/${HOST}`);
			await inSettings(signedIn, "put", `/hosts/${HOST}`);
			await settledTurn(signedIn, first.message, "completed");
			await settledTurn(signedIn, second.message, "completed");
			expect(await siteRequests(signedIn)).toEqual([
				expect.objectContaining({ status: "allowed", answeredVia: "settings" }),
				expect.objectContaining({ status: "allowed", answeredVia: "settings" }),
			]);

			expect((await undo(signedIn, second, HOST)).status).toBe(200);
			expect((await sites(signedIn)).hosts).toEqual(["example.org"]);
			expect(await statuses()).toEqual(["pending", "pending"]);
		} finally {
			await stop(context, workspaceId);
		}
	}, 60_000);

	it("keeps every-site mode the owner turned on again in Settings, whatever Undo takes back", async () => {
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		const allowEverySite = () => inSettings(signedIn, "put", "/every-site", { everySite: true });
		try {
			const listed = await blocked(signedIn, "Just a list.");
			const asked = await blocked(signedIn, "Read the front page.");
			expect((await answer(signedIn, listed, HOST, { kind: "not-now" })).status).toBe(200);
			await allowEverySite();
			expect((await undo(signedIn, listed, HOST)).status).toBe(200);
			const list = { kind: "list", hosts: ["example.org"] };
			expect((await answer(signedIn, listed, HOST, list)).status).toBe(200);
			expect((await sites(signedIn)).everySite).toBe(false);

			await allowEverySite();
			expect((await undo(signedIn, asked, HOST)).status).toBe(200);
			expect(await sites(signedIn)).toEqual({ hosts: ["example.org"], everySite: true });
		} finally {
			await stop(context, workspaceId);
		}
	}, 60_000);

	it("carries on when a page only loads an image from a site the owner removed in Settings", async () => {
		const other = "example.net";
		const signedIn = await setUp();
		const { context, workspaceId } = signedIn;
		try {
			const asked = await blocked(signedIn, "Read the front page.");
			await computer(context, workspaceId, [{ host: other, kind: "navigation" }]);
			await opensPage(`https://${other}/`);
			expect((await answer(signedIn, asked, HOST, { kind: "site" })).status).toBe(200);
			await poll(async () => (await siteRequests(signedIn)).length).toBe(2);
			await settledTurn(signedIn, asked.message);
			await inSettings(signedIn, "delete", `/hosts/${HOST}`);
			await computer(context, workspaceId, [{ host: HOST, kind: "subresource" }]);
			await replyToNextWorkersAiTurn({ deltas: ["All read."] });

			expect((await answer(signedIn, asked, other, { kind: "site" })).status).toBe(200);
			await settledTurn(signedIn, asked.message, "completed");
			const statuses = (await siteRequests(signedIn)).map(({ status }) => status);
			expect(statuses).toEqual(["allowed", "allowed"]);
		} finally {
			await stop(context, workspaceId);
		}
	}, 60_000);

	it("asks again in the same task for a site the owner removed in Settings, and Undo on a card the old answer settled leaves the new one", async () => {
		const [writers, third] = ["example.org", "example.net"];
		const signedIn = await setUp();
		const { context, workspaceId, botId } = signedIn;
		const blocks = (host: string) => computer(context, workspaceId, [{ host, kind: "navigation" }]);
		const turnOf = async (bot: string, message: string) =>
			Object.values(await botStored(context, workspaceId, bot)).find(
				(value) => (value as Turn | null)?.message === message,
			) as Turn;
		const statusOf = async (host: string) =>
			(await siteRequests(signedIn)).find((each) => each.host === host)?.status;
		try {
			const asked = await blocked(signedIn, "Read the front page.");
			const writer = await addSpecialist(context, workspaceId, "Writer");
			await blocks(writers);
			await opensPage(`https://${writers}/`);
			await post(context, workspaceId, writer, "Open example.org.");
			await poll(async () => (await turnOf(writer, "Open example.org.")).status).toBe("paused");

			await blocks(third);
			await replyToNextTurnOf(botId, {
				calls: [{ name: "open_page", arguments: { url: `https://${third}/` } }],
			});
			const added = "added.example";
			await inSettings(signedIn, "put", `/hosts/${added}`);
			const list = { kind: "list", hosts: [HOST, writers, added] };
			expect((await answer(signedIn, asked, HOST, list)).status).toBe(200);
			await poll(() => statusOf(third)).toBe("pending");
			await settledTurn(signedIn, asked.message);

			await inSettings(signedIn, "delete", `/hosts/${HOST}`);
			await blocks(HOST);
			expect((await answer(signedIn, asked, third, { kind: "site" })).status).toBe(200);
			await poll(() => statusOf(HOST)).toBe("pending");
			await settledTurn(signedIn, asked.message);

			await replyToNextTurnOf(botId, { deltas: ["All read."] });
			expect((await answer(signedIn, asked, HOST, { kind: "site" })).status).toBe(200);
			await settledTurn(signedIn, asked.message, "completed");
			const { id } = await turnOf(writer, "Open example.org.");
			const undone = await context.request.post(
				at(workspaceId, `/site-requests/${id}/${writers}/undo?bot=${writer}`),
				{ data: {} },
			);
			expect(undone.status()).toBe(200);
			expect((await sites(signedIn)).hosts).toEqual([added, third, HOST]);
			expect(await statusOf(HOST)).toBe("allowed");
		} finally {
			await stop(context, workspaceId);
		}
	}, 60_000);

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
