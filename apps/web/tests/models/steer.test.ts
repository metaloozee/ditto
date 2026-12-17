// Steering a busy bot (#112): a message sent while a turn runs queues behind it, unless the owner
// steers it into the running turn, which then reads it at its next step.
import type { Page } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Queued, Turn } from "../../src/bot-rpc.ts";
import type { TimelineRecord } from "../../src/workspace-rpc.ts";
import { open } from "../auth/visitor.ts";
import { at } from "./computer.ts";
import {
	clearOpenCodeFault,
	openCodeAsked,
	openCodeConversations,
	openCodeRequests,
	releaseOpenCodeTurn,
	replyToNextOpenCodeTurn,
} from "./opencode.ts";
import { botPath, botStored, composer, connectKey, messages, owner, PROBE, send } from "./owner.ts";
import {
	INCLUDED_PAIR,
	releaseWorkersAiTurn,
	replyToNextWorkersAiTurn,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
	workersAiConversations,
} from "./workers-ai.ts";

const ASK = "Build the launch post.";
const STEER = "Use pnpm, not npm.";
const LATER = "Also link the changelog.";
const STEERED = "Steered · Ditto read it mid-reply";

const poll = <T>(read: () => Promise<T>) => expect.poll(read, { timeout: 15_000 });

/** An owner on the included model, whose requests only get the replies scripted for them. */
async function setUp() {
	const signedIn = await owner();
	onTestFinished(() => retireWorkersAiAccount(signedIn.accountId));
	await scopeWorkersAiAccount(signedIn.accountId);
	await useIncluded(signedIn.context);
	const page = await signedIn.context.newPage();
	await open(page, "/");
	return { ...signedIn, page };
}

/** What the bot stored: its turns, oldest first, and its queue. */
async function storedOf(page: Page, workspaceId: string, botId: string) {
	const stored = await botStored(page.context(), workspaceId, botId);
	const turns = Object.entries(stored)
		.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
		.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
	return { turns, queue: (stored.queue as Queued[] | undefined) ?? [] };
}

/** Types `text` and steers it with ⌘/Ctrl+Enter, settling once the bot has taken it. */
async function steer(page: Page, text: string) {
	const taken = page.waitForResponse(
		(response) => response.request().method() === "POST" && response.url().endsWith("/turns"),
	);
	await composer(page).fill(text);
	await composer(page).press("ControlOrMeta+Enter");
	await taken;
}

/** What the owner said to bots, as the team timeline records it. */
async function saidOnTimeline(page: Page, workspaceId: string) {
	const response = await page.context().request.get(at(workspaceId, "/timeline"));
	expect(response.status()).toBe(200);
	const { entries } = (await response.json()) as { entries: TimelineRecord[] };
	return entries.flatMap((entry) =>
		entry.kind === "message" && entry.from === "owner" ? [entry.text] : [],
	);
}

/** The bot's own messages that a search of its conversation for `query` finds, and their turns. */
async function hits(page: Page, workspaceId: string, botId: string, query: string) {
	const response = await page
		.context()
		.request.get(`${botPath(workspaceId, botId)}/search?q=${encodeURIComponent(query)}`);
	expect(response.status()).toBe(200);
	const { messages: matched } = (await response.json()) as {
		messages: { text: string; turnId: string }[];
	};
	return matched;
}

/** The texts of the bot's own messages that a search of its conversation for `query` finds. */
async function found(page: Page, workspaceId: string, botId: string, query: string) {
	return (await hits(page, workspaceId, botId, query)).map(({ text }) => text);
}

/** What Stop gave back that the bot still keeps for the owner's page. */
async function keptUnsent(page: Page, workspaceId: string, botId: string) {
	const stored = await botStored(page.context(), workspaceId, botId);
	return ((stored.unsent as Queued[] | undefined) ?? []).map(({ message }) => message);
}

/** How many of a conversation's messages say `text`, whoever said them. */
const saying = (said: { text: string }[], text: string) =>
	said.filter((each) => each.text.includes(text)).length;

describe("a message to a busy bot", () => {
	it("queues behind the running turn and runs after it, as a turn of its own", async () => {
		const { page, accountId, workspaceId, botId } = await setUp();
		await replyToNextWorkersAiTurn({ deltas: ["Starting."], hold: true, account: accountId });
		await replyToNextWorkersAiTurn({ deltas: ["Linked."], account: accountId });

		await send(page, ASK);
		await messages(page).getByText("Starting.").waitFor();
		await send(page, LATER);
		await messages(page).getByText("Queued", { exact: true }).waitFor();
		await expect(storedOf(page, workspaceId, botId)).resolves.toMatchObject({
			queue: [expect.objectContaining({ message: LATER })],
		});

		await releaseWorkersAiTurn(accountId);
		await messages(page).getByText("Linked.").waitFor({ timeout: 15_000 });
		const { turns, queue } = await storedOf(page, workspaceId, botId);
		expect(turns.map(({ message, reply }) => ({ message, reply }))).toEqual([
			{ message: ASK, reply: "Starting." },
			{ message: LATER, reply: "Linked." },
		]);
		expect(queue).toEqual([]);
		// The running turn never read it: only the turn of its own did.
		const asked = await workersAiConversations(accountId);
		expect(asked.map((said) => saying(said, LATER))).toEqual([0, 1]);
		await poll(() => saidOnTimeline(page, workspaceId)).toEqual([ASK, LATER]);
	}, 60_000);
});

describe("a steered message", () => {
	it("reaches the running turn at its next step, marked where it arrived, after a reload too", async () => {
		const { page, accountId, workspaceId, botId } = await setUp();
		await replyToNextWorkersAiTurn({
			deltas: ["Starting."],
			calls: [{ name: "current_time" }],
			hold: true,
			account: accountId,
		});
		await replyToNextWorkersAiTurn({ deltas: [" Switched to pnpm."], account: accountId });

		await send(page, ASK);
		await messages(page).getByText("Starting.").waitFor();
		await steer(page, STEER);
		await messages(page).getByText(STEER).waitFor();

		await releaseWorkersAiTurn(accountId);
		await messages(page).getByText(STEERED).waitFor({ timeout: 15_000 });
		await messages(page).getByText("Switched to pnpm.").waitFor();

		const { turns, queue } = await storedOf(page, workspaceId, botId);
		expect(queue).toEqual([]);
		expect(turns).toHaveLength(1);
		expect(turns[0]).toMatchObject({
			message: ASK,
			reply: "Starting. Switched to pnpm.",
			status: "completed",
			pair: INCLUDED_PAIR,
			steered: [expect.objectContaining({ message: STEER, at: "Starting.".length })],
		});
		// The second step read it, after the tool's answer; the first never did.
		const asked = await workersAiConversations(accountId);
		expect(asked).toHaveLength(2);
		expect(asked.map((said) => saying(said, STEER))).toEqual([0, 1]);
		expect(asked[1]?.at(-1)).toMatchObject({ role: "user", text: STEER });
		await poll(() => saidOnTimeline(page, workspaceId)).toEqual([ASK, STEER]);
		// Find opens the turn that read it, not an exchange of its own.
		const steeredHit = (await hits(page, workspaceId, botId, "not npm")).find(
			({ text }) => text === STEER,
		);
		expect(steeredHit?.turnId).toBe(turns[0]?.id);

		// The reply reads in two halves around it, once, as it did live.
		const order = async () =>
			(await messages(page).innerText()).match(
				/Starting\.|Use pnpm, not npm\.|Switched to pnpm\./g,
			);
		await expect(order()).resolves.toEqual(["Starting.", STEER, "Switched to pnpm."]);
		await page.reload();
		await messages(page).getByText(STEERED).waitFor();
		await expect(order()).resolves.toEqual(["Starting.", STEER, "Switched to pnpm."]);
		await expect(messages(page).getByText("Queued", { exact: true }).count()).resolves.toBe(0);
	}, 60_000);
});

describe("a message steered while the bot writes its last answer", () => {
	it("is read once that answer ends, and answered in the same turn", async () => {
		const { page, accountId, workspaceId, botId } = await setUp();
		await replyToNextWorkersAiTurn({ deltas: ["Starting."], hold: true, account: accountId });
		await replyToNextWorkersAiTurn({ deltas: [" Switched to pnpm."], account: accountId });

		await send(page, ASK);
		await messages(page).getByText("Starting.").waitFor();
		await steer(page, STEER);
		await releaseWorkersAiTurn(accountId);
		await messages(page).getByText("Switched to pnpm.").waitFor({ timeout: 15_000 });

		await poll(async () => (await storedOf(page, workspaceId, botId)).turns[0]?.status).toBe(
			"completed",
		);
		const { turns, queue } = await storedOf(page, workspaceId, botId);
		expect(queue).toEqual([]);
		expect(turns).toHaveLength(1);
		expect(turns[0]).toMatchObject({
			reply: "Starting. Switched to pnpm.",
			steered: [expect.objectContaining({ message: STEER, at: "Starting.".length })],
		});
		const asked = await workersAiConversations(accountId);
		expect(asked.map((said) => saying(said, STEER))).toEqual([0, 1]);
	}, 60_000);
});

describe("Stop with messages waiting", () => {
	it("puts queued and steered messages back in the field, and sends nothing by itself", async () => {
		const { page, accountId, workspaceId, botId } = await setUp();
		await replyToNextWorkersAiTurn({ deltas: ["Starting."], hold: true, account: accountId });

		await send(page, ASK);
		await messages(page).getByText("Starting.").waitFor();
		await send(page, STEER);
		await steer(page, LATER);
		await expect.poll(() => messages(page).getByText("Queued", { exact: true }).count()).toBe(2);

		await page.getByRole("button", { name: "Stop", exact: true }).click();
		await page
			.getByText("Ditto stopped before reading these, so they’re back in your message.")
			.waitFor();
		await expect(composer(page).inputValue()).resolves.toBe(`${STEER}\n${LATER}`);
		await expect(messages(page).getByText("Queued", { exact: true }).count()).resolves.toBe(0);

		await poll(async () => (await storedOf(page, workspaceId, botId)).turns[0]?.status).toBe(
			"stopped",
		);
		await releaseWorkersAiTurn(accountId);
		await new Promise((done) => setTimeout(done, 2_000));
		const { turns, queue } = await storedOf(page, workspaceId, botId);
		expect(queue).toEqual([]);
		expect(turns).toHaveLength(1);
		expect(turns[0]?.steered).toBeUndefined();
		const asked = await workersAiConversations(accountId);
		expect(asked).toHaveLength(1);
		// The bot never had them: neither the team timeline nor its conversation records them.
		await expect(saidOnTimeline(page, workspaceId)).resolves.toEqual([ASK]);
		await expect(found(page, workspaceId, botId, "pnpm")).resolves.toEqual([]);
		await expect(found(page, workspaceId, botId, "changelog")).resolves.toEqual([]);

		// After a reload they stay gone: only the field had them, once the bot let go.
		await poll(() => keptUnsent(page, workspaceId, botId)).toEqual([]);
		await page.reload();
		await messages(page).getByText("Starting.").waitFor();
		await expect(messages(page).getByText(STEER).count()).resolves.toBe(0);
		await expect(messages(page).getByText(LATER).count()).resolves.toBe(0);
	}, 60_000);
});

describe("Stop whose answers never reach the page", () => {
	it("keeps the messages until a page has them, then lets go, and still runs none", async () => {
		const { page, accountId, workspaceId, botId } = await setUp();
		await replyToNextWorkersAiTurn({ deltas: ["Starting."], hold: true, account: accountId });

		await send(page, ASK);
		await messages(page).getByText("Starting.").waitFor();
		await send(page, STEER);
		await messages(page).getByText("Queued", { exact: true }).waitFor();

		// The bot stops, but every answer, a repeated Stop's too, is lost on the way back.
		let stops = 0;
		await page.route("**/stop", async (route) => {
			stops += 1;
			await route.fetch();
			await route.abort();
		});
		await page.getByRole("button", { name: "Stop", exact: true }).click();
		await expect.poll(() => stops, { timeout: 15_000 }).toBe(2);
		await poll(async () => (await storedOf(page, workspaceId, botId)).turns[0]?.status).toBe(
			"stopped",
		);
		await expect(composer(page).inputValue()).resolves.toBe("");
		await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([STEER]);

		await page.unroute("**/stop");
		await page.reload();
		await messages(page).getByText("Starting.").waitFor();
		await expect.poll(() => composer(page).inputValue()).toBe(STEER);
		await poll(() => keptUnsent(page, workspaceId, botId)).toEqual([]);

		await releaseWorkersAiTurn(accountId);
		await new Promise((done) => setTimeout(done, 2_000));
		const { turns, queue } = await storedOf(page, workspaceId, botId);
		expect(queue).toEqual([]);
		expect(turns).toHaveLength(1);
		await expect(saidOnTimeline(page, workspaceId)).resolves.toEqual([ASK]);
	}, 60_000);
});

describe("an owner's message while the bot list misses the bot", () => {
	it("reaches the team timeline once the list is repaired", async () => {
		const { page, accountId, workspaceId } = await setUp();
		await replyToNextWorkersAiTurn({ deltas: ["Noted."], account: accountId });
		const damaged = await page.context().request.delete(at(workspaceId, "/__test/bot-list"));
		expect(damaged.status()).toBe(204);

		await send(page, ASK);
		await messages(page).getByText("Noted.").waitFor({ timeout: 15_000 });
		await expect(saidOnTimeline(page, workspaceId)).resolves.toEqual([]);

		// Opening the workspace rebuilds the list; the bot's record of the message tries again.
		const opened = await page.context().request.post("/api/workspaces/open");
		expect(opened.status()).toBe(200);
		await poll(() => saidOnTimeline(page, workspaceId)).toEqual([ASK]);
	}, 60_000);
});

describe("a steered message whose turn is interrupted before its next step", () => {
	it("stays queued and runs once, after the turn resumes", async () => {
		const { context, workspaceId, botId } = await owner();
		const page = await context.newPage();
		const key = await connectKey(context);
		await open(page, "/");
		await replyToNextOpenCodeTurn({ deltas: ["Half done."], hold: true, limited: true });

		await send(page, ASK);
		await messages(page).getByText("Half done.").waitFor();
		await steer(page, STEER);
		await messages(page).getByText(STEER).waitFor();
		await releaseOpenCodeTurn(key);

		await poll(async () => (await storedOf(page, workspaceId, botId)).turns[0]?.status).toBe(
			"interrupted",
		);
		const interrupted = await storedOf(page, workspaceId, botId);
		expect(interrupted.turns[0]?.steered).toBeUndefined();
		expect(interrupted.queue.map(({ message }) => message)).toEqual([STEER]);

		await replyToNextOpenCodeTurn({ deltas: [" All done."] });
		await replyToNextOpenCodeTurn({ deltas: ["Using pnpm."] });
		await clearOpenCodeFault(key);
		await poll(async () =>
			(await storedOf(page, workspaceId, botId)).turns.map(({ message, reply, status }) => ({
				message,
				reply,
				status,
			})),
		).toEqual([
			{ message: ASK, reply: "Half done. All done.", status: "completed" },
			{ message: STEER, reply: "Using pnpm.", status: "completed" },
		]);
		await expect(storedOf(page, workspaceId, botId)).resolves.toMatchObject({ queue: [] });
		const asked = (await openCodeAsked(key)).filter((each) => each !== PROBE);
		expect(asked).toEqual([ASK, ASK, STEER]);
		// Neither lost nor read twice: only its own turn's request holds it.
		const conversations = await openCodeConversations(key);
		expect(conversations.slice(-3).map((said) => saying(said, STEER))).toEqual([0, 0, 1]);
	}, 60_000);
});

describe("a steered turn whose bot moves to another pair meanwhile", () => {
	it("keeps the pair it started on, before the steer and after it", async () => {
		const { context, workspaceId, botId } = await owner();
		const page = await context.newPage();
		const key = await connectKey(context, "deepseek-v4.1-flash");
		await open(page, "/");
		await replyToNextOpenCodeTurn({
			deltas: ["Starting."],
			calls: [{ name: "current_time" }],
			hold: true,
		});
		await replyToNextOpenCodeTurn({ deltas: [" Switched to pnpm."] });

		await send(page, ASK);
		await messages(page).getByText("Starting.").waitFor();
		const pinned = { connectionId: "opencode", model: "glm-5.3-flash" };
		const changed = await context.request.put(`${botPath(workspaceId, botId)}/model`, {
			data: { override: pinned },
		});
		expect(changed.status()).toBe(204);
		await steer(page, STEER);
		await releaseOpenCodeTurn(key);
		await messages(page).getByText(STEERED).waitFor({ timeout: 15_000 });
		await poll(async () => (await storedOf(page, workspaceId, botId)).turns[0]?.status).toBe(
			"completed",
		);

		const { turns } = await storedOf(page, workspaceId, botId);
		expect(turns).toHaveLength(1);
		expect(turns[0]).toMatchObject({
			pair: { connectionId: "opencode", model: "deepseek-v4.1-flash" },
			steered: [expect.objectContaining({ message: STEER })],
		});
		// Both of the turn's requests went to its own model; only the next turn takes the new one.
		const models = (await openCodeRequests(key)).slice(1).map(({ model }) => model);
		expect(models).toEqual(["deepseek-v4.1-flash", "deepseek-v4.1-flash"]);
	}, 60_000);
});
