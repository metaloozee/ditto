import type { Page } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import { MESSAGE_LENGTH, type Queued, type Turn } from "../../src/bot-rpc.ts";
import type { GroupThreadRecord, TimelineRecord } from "../../src/workspace-rpc.ts";
import { open } from "../auth/visitor.ts";
import {
	chatgptCredential,
	chatgptRefreshes,
	chatgptRequests,
	planNextRefresh,
	releaseRefresh,
} from "./chatgpt.ts";
import { at } from "./computer.ts";
import {
	clearOpenCodeFault,
	openCodeAsked,
	openCodeConversations,
	openCodeRequests,
	releaseOpenCodeTurn,
	replyToNextOpenCodeTurn,
} from "./opencode.ts";
import {
	addSpecialist,
	botPath,
	botStored,
	composer,
	connectKey,
	cuttable,
	evictBot,
	failNext,
	messages,
	owner,
	post,
	PROBE,
	send,
	streamedReply,
	writeBotStored,
} from "./owner.ts";
import {
	INCLUDED_PAIR,
	releaseWorkersAiTurn,
	replyToNextTurnOf,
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

async function ownerWithIncluded() {
	const signedIn = await owner();
	onTestFinished(() => retireWorkersAiAccount(signedIn.accountId));
	await scopeWorkersAiAccount(signedIn.accountId);
	await useIncluded(signedIn.context);
	return signedIn;
}

async function setUp() {
	const signedIn = await ownerWithIncluded();
	const page = await signedIn.context.newPage();
	await open(page, "/");
	return { ...signedIn, page };
}

async function storedOf(page: Page, workspaceId: string, botId: string) {
	const stored = await botStored(page.context(), workspaceId, botId);
	const turns = Object.entries(stored)
		.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
		.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
	return { turns, queue: (stored.queue as Queued[] | undefined) ?? [] };
}

async function steer(page: Page, text: string) {
	const taken = page.waitForResponse(
		(response) => response.request().method() === "POST" && response.url().endsWith("/turns"),
	);
	await composer(page).fill(text);
	await composer(page).press("ControlOrMeta+Enter");
	await taken;
}

async function saidOnTimeline(page: Page, workspaceId: string) {
	const response = await page.context().request.get(at(workspaceId, "/timeline"));
	expect(response.status()).toBe(200);
	const { entries } = (await response.json()) as { entries: TimelineRecord[] };
	return entries.flatMap((entry) =>
		entry.kind === "message" && entry.from === "owner" ? [entry.text] : [],
	);
}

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

async function found(page: Page, workspaceId: string, botId: string, query: string) {
	return (await hits(page, workspaceId, botId, query)).map(({ text }) => text);
}

async function keptUnsent(page: Page, workspaceId: string, botId: string) {
	const stored = await botStored(page.context(), workspaceId, botId);
	return ((stored.unsent as Queued[] | undefined) ?? []).map(({ message }) => message);
}

const saying = (said: { text: string }[], text: string) =>
	said.filter((each) => each.text.includes(text)).length;

describe("a message to a busy bot", () => {
	it("runs the queue after eviction cuts off the running direct turn", async () => {
		const { page, context, accountId, workspaceId, botId } = await setUp();
		await replyToNextWorkersAiTurn({ deltas: ["Starting."], hold: true, account: accountId });
		await replyToNextWorkersAiTurn({ deltas: ["Linked."], account: accountId });
		await send(page, ASK);
		await messages(page).getByText("Starting.").waitFor();
		expect((await post(context, workspaceId, botId, LATER)).status).toBe(202);
		await page.close();
		await evictBot(context, workspaceId, botId);

		await poll(async () =>
			(await workersAiConversations(accountId)).map((said) => saying(said, LATER)),
		).toEqual([0, 1]);
		await poll(async () =>
			(await storedOf(page, workspaceId, botId)).turns.map(({ status }) => status),
		).toEqual(["failed", "completed"]);
	}, 60_000);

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
		const asked = await workersAiConversations(accountId);
		expect(asked.map((said) => saying(said, LATER))).toEqual([0, 1]);
		await poll(() => saidOnTimeline(page, workspaceId)).toEqual([ASK, LATER]);
	}, 60_000);
});

describe("a message whose bookkeeping fails", () => {
	it("is taken and answered, though its alarm writes fail", async () => {
		const { context, page, accountId, workspaceId, botId } = await setUp();
		await replyToNextWorkersAiTurn({ deltas: ["Noted."], account: accountId });
		await failNext(context, workspaceId, botId, { alarms: 4 });

		const { status, body } = await post(context, workspaceId, botId, ASK);
		expect(status, body).toBe(200);
		expect(streamedReply(body)).toBe("Noted.");
		const { turns, queue } = await storedOf(page, workspaceId, botId);
		expect(turns.map(({ message, status: ended }) => [message, ended])).toEqual([
			[ASK, "completed"],
		]);
		expect(queue).toEqual([]);
		await poll(() => saidOnTimeline(page, workspaceId)).toEqual([ASK]);
	}, 60_000);

	it("is queued once behind a running turn, though its alarm writes fail", async () => {
		const { context, page, accountId, workspaceId, botId } = await setUp();
		await replyToNextWorkersAiTurn({ deltas: ["Starting."], hold: true, account: accountId });
		await replyToNextWorkersAiTurn({ deltas: ["Linked."], account: accountId });
		await send(page, ASK);
		await messages(page).getByText("Starting.").waitFor();

		await failNext(context, workspaceId, botId, { alarms: 2 });
		expect((await post(context, workspaceId, botId, LATER)).status).toBe(202);
		await releaseWorkersAiTurn(accountId);
		await messages(page).getByText("Linked.").waitFor({ timeout: 15_000 });
		const { turns } = await storedOf(page, workspaceId, botId);
		expect(turns.map(({ message }) => message)).toEqual([ASK, LATER]);
	}, 60_000);
});

describe("a send that fails before its turn starts", () => {
	it("leaves the bot free, so the next message starts at once", async () => {
		const { context, page, accountId, workspaceId, botId } = await setUp();
		await failNext(context, workspaceId, botId, { grants: 1 });
		expect((await post(context, workspaceId, botId, ASK)).status).toBe(500);
		await expect(storedOf(page, workspaceId, botId)).resolves.toEqual({ turns: [], queue: [] });

		await replyToNextWorkersAiTurn({ deltas: ["Linked."], account: accountId });
		const { status, body } = await post(context, workspaceId, botId, LATER);
		expect(status, body).toBe(200);
		expect(streamedReply(body)).toBe("Linked.");
	}, 60_000);
});

describe("a send that fails once its turn is saved", () => {
	it("ends that turn as failed, and leaves the bot free", async () => {
		const { context, page, accountId, workspaceId, botId } = await setUp();
		await failNext(context, workspaceId, botId, { logs: 1 });
		expect((await post(context, workspaceId, botId, ASK)).status).toBe(500);
		const statuses = async () =>
			(await storedOf(page, workspaceId, botId)).turns.map(({ status }) => status);
		await expect(statuses()).resolves.toEqual(["failed"]);
		await page.reload();
		await messages(page).getByText(ASK).waitFor();

		await replyToNextWorkersAiTurn({ deltas: ["Linked."], account: accountId });
		expect((await post(context, workspaceId, botId, LATER)).status).toBe(200);
		await expect(statuses()).resolves.toEqual(["failed", "completed"]);
	}, 60_000);
});

describe("a steered message", () => {
	it.each(["Ditto", "Writer"])(
		"reviews %s's later command against the instructions read so far, in order",
		async (bot) => {
			const { page, accountId, context, workspaceId } = await setUp();
			if (bot === "Writer") await addSpecialist(context, workspaceId, bot);
			await replyToNextWorkersAiTurn({
				deltas: ["Starting."],
				calls: [{ name: "current_time" }],
				hold: true,
				account: accountId,
			});
			await replyToNextWorkersAiTurn({
				deltas: [],
				calls: [{ name: "current_time" }],
				account: accountId,
			});
			if (bot === "Writer") {
				await replyToNextTurnOf(
					"Ditto",
					{
						calls: [
							{
								name: "assign_task",
								arguments: { bot, title: "Draft", brief: "Work on the draft." },
							},
						],
					},
					accountId,
				);
				await replyToNextTurnOf("Ditto", { deltas: ["Writer is on it."] }, accountId);
			}
			await replyToNextTurnOf(
				bot,
				{
					calls: [{ name: "shell", arguments: { command: "touch draft" } }],
				},
				accountId,
			);
			await replyToNextTurnOf("Ditto", { deltas: ["Linked."] }, accountId);
			await replyToNextWorkersAiTurn({
				deltas: ['{"verdict":"ask"}'],
				match: "You review one action",
				account: accountId,
			});
			await send(page, ASK);
			await messages(page).getByText("Starting.").waitFor();
			await steer(page, STEER);
			const last = "Only inspect the files.";
			await steer(page, last);
			await send(page, LATER);
			await poll(async () => messages(page).getByText("Queued", { exact: true }).count()).toBe(3);
			await releaseWorkersAiTurn(accountId);
			const review = async () =>
				(await workersAiConversations(accountId))
					.find((said) => said.some(({ text }) => text.includes("You review one action")))
					?.map(({ text }) => text)
					.join("\n");
			await poll(review).toContain("touch draft");
			const prompt = await review();
			if (!prompt) throw new Error("No review");
			expect(prompt).toContain(ASK);
			expect(prompt).toContain(STEER);
			expect(prompt).toContain(last);
			expect(prompt.indexOf(STEER)).toBeLessThan(prompt.indexOf(last));
			expect(prompt).not.toContain(LATER);
		},
		60_000,
	);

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
		const asked = await workersAiConversations(accountId);
		expect(asked).toHaveLength(2);
		expect(asked.map((said) => saying(said, STEER))).toEqual([0, 1]);
		expect(asked[1]?.at(-1)).toMatchObject({ role: "user", text: STEER });
		await poll(() => saidOnTimeline(page, workspaceId)).toEqual([ASK, STEER]);
		const steeredHit = (await hits(page, workspaceId, botId, "not npm")).find(
			({ text }) => text === STEER,
		);
		expect(steeredHit?.turnId).toBe(turns[0]?.id);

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
		await poll(async () => messages(page).getByText("Queued", { exact: true }).count()).toBe(2);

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
		await expect(saidOnTimeline(page, workspaceId)).resolves.toEqual([ASK]);
		await expect(found(page, workspaceId, botId, "pnpm")).resolves.toEqual([]);
		await expect(found(page, workspaceId, botId, "changelog")).resolves.toEqual([]);

		await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([STEER, LATER]);
		await page.reload();
		await messages(page).getByText("Starting.").waitFor();
		await poll(async () => composer(page).inputValue()).toBe(`${STEER}\n${LATER}`);
		await expect(messages(page).getByText(STEER).count()).resolves.toBe(0);

		await replyToNextWorkersAiTurn({ deltas: ["Both noted."], account: accountId });
		await composer(page).press("Enter");
		await messages(page).getByText("Both noted.").waitFor({ timeout: 15_000 });
		await poll(() => keptUnsent(page, workspaceId, botId)).toEqual([]);
		await page.reload();
		await messages(page).getByText("Both noted.").waitFor();
		await expect(composer(page).inputValue()).resolves.toBe("");
		const after = await storedOf(page, workspaceId, botId);
		expect(after.turns.map(({ message }) => message)).toEqual([ASK, `${STEER}\n${LATER}`]);
	}, 60_000);
});

describe("Stop whose answers never reach the page", () => {
	it("keeps the messages for the next page, and still runs none", async () => {
		const { page, accountId, workspaceId, botId } = await setUp();
		await replyToNextWorkersAiTurn({ deltas: ["Starting."], hold: true, account: accountId });

		await send(page, ASK);
		await messages(page).getByText("Starting.").waitFor();
		await send(page, STEER);
		await messages(page).getByText("Queued", { exact: true }).waitFor();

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
		await poll(async () => composer(page).inputValue()).toBe(STEER);
		await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([STEER]);

		await page.unroute("**/stop");
		await page.reload();
		await messages(page).getByText("Starting.").waitFor();
		await poll(async () => composer(page).inputValue()).toBe(STEER);
		await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([STEER]);

		await releaseWorkersAiTurn(accountId);
		await new Promise((done) => setTimeout(done, 2_000));
		const { turns, queue } = await storedOf(page, workspaceId, botId);
		expect(queue).toEqual([]);
		expect(turns).toHaveLength(1);
		await expect(saidOnTimeline(page, workspaceId)).resolves.toEqual([ASK]);
	}, 60_000);
});

async function stopWithOneQueued() {
	const set = await setUp();
	const { page, accountId, workspaceId, botId } = set;
	await replyToNextWorkersAiTurn({ deltas: ["Starting."], hold: true, account: accountId });
	await send(page, ASK);
	await messages(page).getByText("Starting.").waitFor();
	await send(page, STEER);
	await messages(page).getByText("Queued", { exact: true }).waitFor();
	await page.getByRole("button", { name: "Stop", exact: true }).click();
	await poll(async () => composer(page).inputValue()).toBe(STEER);
	await poll(async () => (await storedOf(page, workspaceId, botId)).turns[0]?.status).toBe(
		"stopped",
	);
	await releaseWorkersAiTurn(accountId);
	await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([STEER]);
	return set;
}

function gate() {
	let open = () => {};
	const opened = new Promise<void>((done) => (open = done));
	return { open, opened };
}

const unsentNotice = (page: Page) =>
	page.getByRole("status").filter({ hasText: "stopped before reading" });

describe("what Stop gave back, open on several pages", () => {
	it("leaves every page's field once one page sends it, unless the owner changed it there", async () => {
		const { page, context, accountId, workspaceId, botId } = await stopWithOneQueued();
		const kept = await context.newPage();
		await open(kept, "/");
		const edited = await context.newPage();
		await open(edited, "/");
		await poll(async () => composer(kept).inputValue()).toBe(STEER);
		await poll(async () => composer(edited).inputValue()).toBe(STEER);
		await composer(edited).fill(`${STEER} Keep the lockfile.`);

		await replyToNextWorkersAiTurn({ deltas: ["Noted."], account: accountId });
		await composer(page).press("Enter");
		await messages(page).getByText("Noted.").waitFor({ timeout: 15_000 });
		await poll(() => keptUnsent(page, workspaceId, botId)).toEqual([]);

		await poll(async () => composer(kept).inputValue()).toBe("");
		await expect(unsentNotice(kept).count()).resolves.toBe(0);
		await messages(edited).getByText("Noted.").waitFor();
		await expect(composer(edited).inputValue()).resolves.toBe(`${STEER} Keep the lockfile.`);
		await expect(composer(page).inputValue()).resolves.toBe("");
		const { turns } = await storedOf(page, workspaceId, botId);
		expect(turns.map(({ message }) => message)).toEqual([ASK, STEER]);
	}, 60_000);
});

describe("what Stop gave back, sent from two pages before either heard", () => {
	it("runs once when a second copy arrives during the turn or after completion", async () => {
		const { page, accountId, workspaceId, botId } = await stopWithOneQueued();
		const [kept] = ((await botStored(page.context(), workspaceId, botId)).unsent ?? []) as Queued[];
		await replyToNextWorkersAiTurn({ deltas: ["Noted."], hold: true, account: accountId });
		const sendKept = () =>
			page.context().request.post(`${botPath(workspaceId, botId)}/turns`, {
				data: { message: STEER, takes: [kept?.id] },
			});

		const first = sendKept();
		try {
			await poll(async () =>
				(await storedOf(page, workspaceId, botId)).turns.find(({ message }) => message === STEER),
			).toMatchObject({ status: "running" });
			const started = (await storedOf(page, workspaceId, botId)).turns.find(
				({ message }) => message === STEER,
			)?.id;
			expect(started).toBeTruthy();

			const second = await sendKept();
			expect(second.status()).toBe(202);
			await expect(second.json()).resolves.toEqual({ queued: started });
			await expect(storedOf(page, workspaceId, botId)).resolves.toMatchObject({ queue: [] });
		} finally {
			await releaseWorkersAiTurn(accountId);
		}
		const completed = await first;
		expect(completed.status()).toBe(200);
		const id = /"turnId":"([^"]+)"/.exec(await completed.text())?.[1];
		expect(id).toBeTruthy();
		const replay = await sendKept();
		expect(replay.status()).toBe(202);
		await expect(replay.json()).resolves.toEqual({ queued: id });
		const { turns, queue } = await storedOf(page, workspaceId, botId);
		expect(queue).toEqual([]);
		expect(turns.map(({ message }) => message)).toEqual([ASK, STEER]);
	}, 60_000);
});

describe("a send of what Stop gave back whose turn can't be saved", () => {
	it("runs when it is sent again", async () => {
		const { page, context, accountId, workspaceId, botId } = await stopWithOneQueued();
		const [kept] = ((await botStored(context, workspaceId, botId)).unsent ?? []) as Queued[];
		const sendKept = () =>
			context.request.post(`${botPath(workspaceId, botId)}/turns`, {
				data: { message: STEER, takes: [kept?.id] },
			});
		await failNext(context, workspaceId, botId, { turns: 1 });
		expect((await sendKept()).status()).toBe(500);
		await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([STEER]);

		await replyToNextWorkersAiTurn({ deltas: ["Noted."], account: accountId });
		expect((await sendKept()).status()).toBe(200);
		const { turns } = await storedOf(page, workspaceId, botId);
		expect(turns.map(({ message }) => message)).toEqual([ASK, STEER]);
		await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([]);
		await poll(() => saidOnTimeline(page, workspaceId)).toEqual([ASK, STEER]);
	}, 60_000);
});

describe("a Stop whose alarm write fails", () => {
	it("still answers with the steered message, for the field", async () => {
		const { page, context, accountId, workspaceId, botId } = await setUp();
		await replyToNextWorkersAiTurn({ deltas: ["Starting."], hold: true, account: accountId });
		await send(page, ASK);
		await messages(page).getByText("Starting.").waitFor();
		await steer(page, STEER);
		const turn = (await storedOf(page, workspaceId, botId)).turns[0]?.id;
		await failNext(context, workspaceId, botId, { alarms: 1 });
		const stopped = await context.request.post(`${botPath(workspaceId, botId)}/stop`, {
			data: { turn },
		});
		expect(stopped.status()).toBe(200);
		await expect(stopped.json()).resolves.toMatchObject({ unsent: [{ message: STEER }] });
		await poll(async () => composer(page).inputValue()).toBe(STEER);
		await poll(async () => (await storedOf(page, workspaceId, botId)).turns[0]?.status).toBe(
			"stopped",
		);
		await releaseWorkersAiTurn(accountId);
	}, 60_000);
});

describe("a send of what Stop gave back that doesn't go", () => {
	it("gives the text back to the field, still taken from the bot's messages", async () => {
		const { page, accountId, workspaceId, botId } = await stopWithOneQueued();

		const long = `${STEER}\n${"x".repeat(MESSAGE_LENGTH)}`;
		await composer(page).evaluate((field: HTMLTextAreaElement, text) => {
			field.value = text;
		}, long);
		await composer(page).press("Enter");
		await poll(() =>
			composer(page).evaluate(
				(field: HTMLTextAreaElement) =>
					document.getElementById(field.getAttribute("aria-describedby") ?? "")?.textContent,
			),
		).toBe(`Use 32,000 characters or fewer. This has ${long.length.toLocaleString("en-US")}.`);
		await expect(
			page.getByRole("alert").filter({ hasText: "characters or fewer" }).count(),
		).resolves.toBe(1);
		await expect(composer(page).getAttribute("aria-invalid")).resolves.toBe("true");
		await expect(
			composer(page).evaluate((field: HTMLTextAreaElement) => field.validationMessage),
		).resolves.toBe("");
		await expect(composer(page).inputValue()).resolves.toBe(long);
		await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([STEER]);

		await composer(page).fill(STEER);
		await page.route("**/turns", (route) =>
			route.request().method() === "POST"
				? route.fulfill({ status: 409, json: { error: "Busy" } })
				: route.continue(),
		);
		await composer(page).press("Enter");
		await poll(async () => composer(page).inputValue()).toBe(STEER);
		await unsentNotice(page).waitFor();
		await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([STEER]);
		await expect(messages(page).getByText("Not sent", { exact: true }).count()).resolves.toBe(0);

		await page.unroute("**/turns");
		await replyToNextWorkersAiTurn({ deltas: ["Noted."], account: accountId });
		await composer(page).press("Enter");
		await messages(page).getByText("Noted.").waitFor({ timeout: 15_000 });
		await poll(() => keptUnsent(page, workspaceId, botId)).toEqual([]);
		await page.reload();
		await messages(page).getByText("Noted.").waitFor();
		await expect(composer(page).inputValue()).resolves.toBe("");
	}, 60_000);

	it("leaves the field once what it held is sent from elsewhere, so a resend can't send it twice", async () => {
		const { page, accountId, workspaceId, botId } = await stopWithOneQueued();
		await page.route("**/turns", (route) =>
			route.request().method() === "POST"
				? route.fulfill({ status: 409, json: { error: "Busy" } })
				: route.continue(),
		);
		await composer(page).press("Enter");
		await unsentNotice(page).waitFor();
		await poll(async () => composer(page).inputValue()).toBe(STEER);

		const [kept] = ((await botStored(page.context(), workspaceId, botId)).unsent ?? []) as Queued[];
		await replyToNextWorkersAiTurn({ deltas: ["Noted."], account: accountId });
		const elsewhere = await page.context().request.post(`${botPath(workspaceId, botId)}/turns`, {
			data: { message: STEER, takes: [kept?.id] },
		});
		expect(elsewhere.status()).toBe(200);
		await poll(async () => composer(page).inputValue()).toBe("");
		await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([]);
	}, 60_000);
});

describe("a send the bot took whose answer is lost while the socket is down", () => {
	it.each(["before", "after"])(
		"stays sent when the socket comes back %s the send fails",
		async (back) => {
			const { page, accountId, workspaceId, botId } = await stopWithOneQueued();
			const link = await cuttable(page);
			await page.reload();
			await poll(async () => composer(page).inputValue()).toBe(STEER);
			await replyToNextWorkersAiTurn({ deltas: ["Noted."], account: accountId });

			const lose = gate();
			const lost = gate();
			await page.route("**/turns", async (route) => {
				await route.fetch();
				await lose.opened;
				await route.abort();
				lost.open();
			});
			await link.cut();
			await composer(page).press("Enter");
			await poll(async () => (await storedOf(page, workspaceId, botId)).turns.length).toBe(2);
			if (back === "before") {
				link.restore();
				await messages(page).getByText("Noted.").waitFor({ timeout: 15_000 });
				lose.open();
				await lost.opened;
				await new Promise((done) => setTimeout(done, 1_000));
			} else {
				lose.open();
				await lost.opened;
				await poll(async () => composer(page).inputValue()).toBe(STEER);
				link.restore();
			}

			await messages(page).getByText("Noted.").waitFor({ timeout: 15_000 });
			await poll(async () => composer(page).inputValue()).toBe("");
			await expect(unsentNotice(page).count()).resolves.toBe(0);
			await expect(messages(page).getByText(STEER).count()).resolves.toBe(1);
		},
		60_000,
	);
});

describe("a discard that fails", () => {
	const losingDiscards = async (page: Page) => {
		const { open: fail, opened } = gate();
		await page.route("**/unsent/discard", async (route) => {
			await opened;
			await route.abort();
		});
		return { fail };
	};

	it("gives the text back after what was typed since, which a send meanwhile leaves on the bot", async () => {
		const { page, accountId, workspaceId, botId } = await stopWithOneQueued();
		const discards = await losingDiscards(page);
		const asked = page.waitForRequest("**/unsent/discard");
		await composer(page).fill("");
		await asked;
		await expect(unsentNotice(page).count()).resolves.toBe(0);

		await replyToNextWorkersAiTurn({ deltas: ["Linked."], account: accountId });
		await send(page, LATER);
		await messages(page).getByText("Linked.").waitFor({ timeout: 15_000 });
		await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([STEER]);

		await composer(page).fill("Then post it.");
		discards.fail();
		await poll(async () => composer(page).inputValue()).toBe(`Then post it.\n${STEER}`);
		await unsentNotice(page).waitFor();

		await page.unroute("**/unsent/discard");
		await composer(page).fill("");
		await poll(() => keptUnsent(page, workspaceId, botId)).toEqual([]);
		await expect(composer(page).inputValue()).resolves.toBe("");
		await expect(unsentNotice(page).count()).resolves.toBe(0);
	}, 60_000);

	it("keeps what was typed since even when it reads the same", async () => {
		const { page } = await stopWithOneQueued();
		const discards = await losingDiscards(page);
		const asked = page.waitForRequest("**/unsent/discard");
		await composer(page).fill("");
		await asked;
		await composer(page).fill(STEER);
		discards.fail();
		await unsentNotice(page).waitFor();
		await poll(async () => composer(page).inputValue()).toBe(`${STEER}\n${STEER}`);
	}, 60_000);

	it("gives a refused send back whole", async () => {
		const { page, workspaceId, botId } = await stopWithOneQueued();
		await page.route("**/turns", (route) =>
			route.fulfill({ status: 409, json: { error: "Busy" } }),
		);
		const edited = `${STEER} Keep the lockfile.`;
		await composer(page).fill(edited);
		await composer(page).press("Enter");
		await unsentNotice(page).waitFor();
		await poll(async () => composer(page).inputValue()).toBe(edited);

		const discards = await losingDiscards(page);
		discards.fail();
		const asked = page.waitForRequest("**/unsent/discard");
		await composer(page).fill("");
		await asked;
		await poll(async () => composer(page).inputValue()).toBe(edited);
		await unsentNotice(page).waitFor();
		await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([STEER]);
	}, 60_000);

	it("gives nothing back that the bot turns out to have taken before the discard", async () => {
		const { page, accountId, workspaceId, botId } = await stopWithOneQueued();
		const link = await cuttable(page);
		await page.reload();
		await poll(async () => composer(page).inputValue()).toBe(STEER);
		await replyToNextWorkersAiTurn({ deltas: ["Noted."], account: accountId });
		await page.route("**/turns", async (route) => {
			await route.fetch();
			await route.abort();
		});
		await link.cut();
		await composer(page).press("Enter");
		await unsentNotice(page).waitFor();
		await poll(async () => composer(page).inputValue()).toBe(STEER);
		await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([]);

		const discards = await losingDiscards(page);
		const asked = page.waitForRequest("**/unsent/discard");
		const failed = page.waitForEvent("requestfailed", (request) =>
			request.url().endsWith("/unsent/discard"),
		);
		await composer(page).fill("");
		await asked;
		link.restore();
		await messages(page).getByText("Noted.").waitFor({ timeout: 15_000 });
		discards.fail();
		await failed;
		await new Promise((done) => setTimeout(done, 1_000));
		await expect(composer(page).inputValue()).resolves.toBe("");
		await expect(unsentNotice(page).count()).resolves.toBe(0);
	}, 60_000);

	it("brings back the notice it was dismissed from, with the text still in the field", async () => {
		const { page, workspaceId, botId } = await stopWithOneQueued();
		const discards = await losingDiscards(page);
		const dismiss = unsentNotice(page).getByRole("button", { name: "Dismiss" });
		await dismiss.click();
		await unsentNotice(page).waitFor({ state: "detached" });
		discards.fail();
		await unsentNotice(page).waitFor();
		await expect(composer(page).inputValue()).resolves.toBe(STEER);

		await page.unroute("**/unsent/discard");
		await dismiss.click();
		await poll(() => keptUnsent(page, workspaceId, botId)).toEqual([]);
		await poll(async () => composer(page).inputValue()).toBe("");
		await page.reload();
		await messages(page).getByText("Starting.").waitFor();
		await expect(composer(page).inputValue()).resolves.toBe("");
		await expect(unsentNotice(page).count()).resolves.toBe(0);
		await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([]);
	}, 60_000);
});

describe("what Stop gave back, discarded while the page shows another bot", () => {
	it("leaves the field once the page is back on the bot", async () => {
		const { page, context, workspaceId, botId } = await stopWithOneQueued();
		const researcher = await addSpecialist(context, workspaceId);
		await page.reload();
		await poll(async () => composer(page).inputValue()).toBe(STEER);
		const [kept] = ((await botStored(context, workspaceId, botId)).unsent ?? []) as Queued[];

		await page.locator(`[data-bot="${researcher}"]`).click();
		await page.getByRole("textbox", { name: "Message Researcher" }).waitFor();
		const discarded = await context.request.post(`${botPath(workspaceId, botId)}/unsent/discard`, {
			data: { ids: [kept?.id] },
		});
		expect(discarded.status()).toBe(204);

		await page.getByText("Chief of Staff").first().click();
		await poll(async () => composer(page).inputValue()).toBe("");
		await expect(unsentNotice(page).count()).resolves.toBe(0);
	}, 60_000);
});

describe("what Stop gave back, with a group thread open", () => {
	it("shows no notice there, so nothing in the thread discards it", async () => {
		const { page, context, workspaceId, botId } = await stopWithOneQueued();
		await unsentNotice(page).waitFor();
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const made = await context.request.post(at(workspaceId, "/threads"), {
			data: { operation: crypto.randomUUID(), members: [writer], name: "Launch" },
		});
		expect(made.status()).toBe(201);
		const thread = (await made.json()) as GroupThreadRecord;
		await page.reload();
		await poll(async () => composer(page).inputValue()).toBe(STEER);

		await page
			.getByRole("button", { name: `${thread.name ?? "Launch"}, with Writer`, exact: true })
			.click();
		await page.getByRole("textbox", { name: "Message Launch" }).waitFor();
		await expect(unsentNotice(page).count()).resolves.toBe(0);
		await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([STEER]);
	}, 60_000);
});

describe("a Stop asked again while its turn still ends", () => {
	it("gives back only what waited before the first Stop, and keeps what came after", async () => {
		const { context, workspaceId, botId } = await owner();
		const credential = await chatgptCredential({ expired: true });
		const imported = await context.request.post("/api/models/chatgpt", { data: { credential } });
		expect(imported.status()).toBe(204);
		await planNextRefresh({ hold: true });
		const path = botPath(workspaceId, botId);
		const key = crypto.randomUUID();
		const turn = context.request.post(`${path}/turns`, { data: { message: ASK, key } });
		await poll(() => chatgptRefreshes(credential.refresh).then((all) => all.length)).toBe(1);
		const queue = (message: string) => context.request.post(`${path}/turns`, { data: { message } });
		const stop = () => context.request.post(`${path}/stop`, { data: { turn: key } });
		const backFrom = async (answer: Awaited<ReturnType<typeof stop>>) =>
			((await answer.json()) as { unsent: Queued[] }).unsent.map(({ message }) => message);

		try {
			expect((await queue(STEER)).status()).toBe(202);
			await expect(stop().then(backFrom)).resolves.toEqual([STEER]);
			expect((await queue(LATER)).status()).toBe(202);
			await expect(stop().then(backFrom)).resolves.toEqual([STEER]);

			const stored = await botStored(context, workspaceId, botId);
			expect(((stored.queue ?? []) as Queued[]).map(({ message }) => message)).toEqual([LATER]);
			expect(((stored.unsent ?? []) as Queued[]).map(({ message }) => message)).toEqual([STEER]);
			await writeBotStored(context, workspaceId, botId, { queue: [] });
		} finally {
			await releaseRefresh();
		}
		await expect((await turn).text()).resolves.toContain('"status":"stopped"');
	}, 60_000);
});

describe("Stop sent while the turn waits for its model", () => {
	it.each([false, true])(
		"stops the turn known only by its key (refresh fails: %s)",
		async (fail) => {
			const { context, workspaceId, botId } = await owner();
			const credential = await chatgptCredential({ expired: true });
			const imported = await context.request.post("/api/models/chatgpt", { data: { credential } });
			expect(imported.status()).toBe(204);
			await planNextRefresh({ hold: true, fail });

			const key = crypto.randomUUID();
			const turn = context.request.post(`${botPath(workspaceId, botId)}/turns`, {
				data: { message: ASK, key },
			});
			await poll(() => chatgptRefreshes(credential.refresh).then((all) => all.length)).toBe(1);
			try {
				const stopped = await context.request.post(`${botPath(workspaceId, botId)}/stop`, {
					data: { turn: key },
				});
				expect(stopped.status()).toBe(200);
			} finally {
				await releaseRefresh();
			}

			await expect((await turn).text()).resolves.toContain('"status":"stopped"');
			const stored = await botStored(context, workspaceId, botId);
			expect(stored.queue ?? []).toEqual([]);
			const turns = Object.entries(stored).flatMap(([name, value]) =>
				name.startsWith("turn:") ? [value as Turn] : [],
			);
			expect(turns.map(({ status }) => status)).toEqual(["stopped"]);
		},
		60_000,
	);
});

describe("Stop sent before the included model starts to answer", () => {
	it("ends the turn at once, and leaves the late answer out of the next one", async () => {
		const signedIn = await ownerWithIncluded();
		const { context, accountId, workspaceId, botId } = signedIn;
		await replyToNextWorkersAiTurn({
			deltas: ["Too late."],
			holdHeaders: true,
			account: accountId,
		});
		const key = crypto.randomUUID();
		const turn = context.request.post(`${botPath(workspaceId, botId)}/turns`, {
			data: { message: ASK, key },
		});
		await poll(async () => (await workersAiConversations(accountId)).length).toBe(1);

		const stopped = await context.request.post(`${botPath(workspaceId, botId)}/stop`, {
			data: { turn: key },
		});
		expect(stopped.status()).toBe(200);
		const kept = () => keptBy(signedIn);
		await poll(async () => (await kept()).turns.map(({ status }) => status)).toEqual(["stopped"]);
		expect((await kept()).turns[0]?.interruption).toBeUndefined();
		const stored = await botStored(context, workspaceId, botId);
		expect(stored).not.toHaveProperty("unfinished");
		expect(stored).not.toHaveProperty("unrecorded");

		await releaseWorkersAiTurn(accountId);
		await expect((await turn).text()).resolves.toContain('"status":"stopped"');
		await replyToNextWorkersAiTurn({ deltas: ["Linked."], account: accountId });
		const next = await post(context, workspaceId, botId, LATER);
		expect(streamedReply(next.body)).toBe("Linked.");
		expect((await kept()).turns.map(({ reply, status }) => [reply, status])).toEqual([
			["", "stopped"],
			["Linked.", "completed"],
		]);
		await expect(workersAiConversations(accountId)).resolves.toHaveLength(2);
	}, 60_000);
});

async function startingTurn(ask: string, plan: { fail?: boolean } = {}) {
	const signedIn = await owner();
	const credential = await chatgptCredential({ expired: true });
	const imported = await signedIn.context.request.post("/api/models/chatgpt", {
		data: { credential },
	});
	expect(imported.status()).toBe(204);
	await planNextRefresh({ hold: true, ...plan });
	const path = botPath(signedIn.workspaceId, signedIn.botId);
	const key = crypto.randomUUID();
	const turn = signedIn.context.request.post(`${path}/turns`, { data: { message: ask, key } });
	await poll(() => chatgptRefreshes(credential.refresh).then((all) => all.length)).toBe(1);
	const post = (message: string, steer = false) =>
		signedIn.context.request.post(`${path}/turns`, { data: { message, steer } });
	return { ...signedIn, path, key, turn, post };
}

async function keptBy({ context, workspaceId, botId }: Awaited<ReturnType<typeof owner>>) {
	const stored = await botStored(context, workspaceId, botId);
	const turns = Object.entries(stored)
		.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
		.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
	return {
		turns,
		queue: (stored.queue as Queued[] | undefined) ?? [],
		unsent: (stored.unsent as Queued[] | undefined) ?? [],
	};
}

describe("a message steered while its turn starts", () => {
	it("reaches that turn once it has its model, and runs no turn of its own", async () => {
		const ask = `${ASK} ${crypto.randomUUID()}`;
		const steer = `${STEER} ${crypto.randomUUID()}`;
		const later = `${LATER} ${crypto.randomUUID()}`;
		const signedIn = await startingTurn(ask);
		try {
			expect((await signedIn.post(steer, true)).status()).toBe(202);
			expect((await signedIn.post(later, true)).status()).toBe(202);
			const { queue } = await keptBy(signedIn);
			expect(queue).toEqual([
				expect.objectContaining({ message: steer, steering: expect.any(String) }),
				expect.objectContaining({ message: later, steering: queue[0]?.steering }),
			]);
		} finally {
			await releaseRefresh();
		}

		await expect((await signedIn.turn).text()).resolves.toContain('"status":"completed"');
		const { turns, queue } = await keptBy(signedIn);
		expect(queue).toEqual([]);
		expect(turns).toHaveLength(1);
		expect(turns[0]).toMatchObject({
			message: ask,
			status: "completed",
			pair: { connectionId: "chatgpt" },
			steered: [
				expect.objectContaining({ message: steer }),
				expect.objectContaining({ message: later }),
			],
		});
		const asked = (await chatgptRequests()).filter(({ said }) =>
			said.some(({ text }) => text.includes(ask)),
		);
		const last = asked.at(-1)?.said.map(({ text }) => text) ?? [];
		expect([
			saying(asked.at(-1)?.said ?? [], steer),
			saying(asked.at(-1)?.said ?? [], later),
		]).toEqual([1, 1]);
		expect(last.findIndex((text) => text.includes(steer))).toBeLessThan(
			last.findIndex((text) => text.includes(later)),
		);
		expect(asked.every(({ said }) => saying(said, steer) <= 1 && saying(said, later) <= 1)).toBe(
			true,
		);
	}, 60_000);

	it("waits in order behind it when its turn gets no model", async () => {
		const ask = `${ASK} ${crypto.randomUUID()}`;
		const steer = `${STEER} ${crypto.randomUUID()}`;
		const signedIn = await startingTurn(ask, { fail: true });
		try {
			expect((await signedIn.post(steer, true)).status()).toBe(202);
		} finally {
			await releaseRefresh();
		}

		expect((await signedIn.turn).status()).toBe(202);
		const { turns, queue } = await keptBy(signedIn);
		expect(turns).toEqual([]);
		expect(queue.map(({ message, steering }) => ({ message, steering }))).toEqual([
			{ message: ask, steering: undefined },
			{ message: steer, steering: undefined },
		]);
		await writeBotStored(signedIn.context, signedIn.workspaceId, signedIn.botId, { queue: [] });
	}, 60_000);

	it("goes back to the field with Stop, and never reaches the model", async () => {
		const ask = `${ASK} ${crypto.randomUUID()}`;
		const steer = `${STEER} ${crypto.randomUUID()}`;
		const signedIn = await startingTurn(ask);
		const stop = () =>
			signedIn.context.request.post(`${signedIn.path}/stop`, { data: { turn: signedIn.key } });
		try {
			expect((await signedIn.post(steer, true)).status()).toBe(202);
			const stopped = await stop();
			expect(stopped.status()).toBe(200);
			const { unsent } = (await stopped.json()) as { unsent: Queued[] };
			expect(unsent.map(({ message, steering }) => ({ message, steering }))).toEqual([
				{ message: steer, steering: undefined },
			]);
		} finally {
			await releaseRefresh();
		}

		await expect((await signedIn.turn).text()).resolves.toContain('"status":"stopped"');
		const { turns, queue, unsent } = await keptBy(signedIn);
		expect(turns.map(({ status, steered }) => ({ status, steered }))).toEqual([
			{ status: "stopped", steered: undefined },
		]);
		expect(queue).toEqual([]);
		expect(unsent.map(({ message }) => message)).toEqual([steer]);
		const asked = (await chatgptRequests()).filter(({ said }) =>
			said.some(({ text }) => text.includes(steer) || text.includes(ask)),
		);
		expect(asked).toEqual([]);
	}, 60_000);
});

describe("a Stop asked again after another page started a turn", () => {
	it("stops only the turn the owner saw, and leaves the new one running", async () => {
		const { page, accountId, workspaceId, botId } = await setUp();
		await replyToNextWorkersAiTurn({ deltas: ["Starting."], hold: true, account: accountId });
		await replyToNextWorkersAiTurn({ deltas: ["Second turn."], hold: true, account: accountId });

		await send(page, ASK);
		await messages(page).getByText("Starting.").waitFor();

		let stops = 0;
		await page.route("**/stop", async (route) => {
			stops += 1;
			if (stops > 1) return route.continue();
			await route.fetch();
			await poll(async () => (await storedOf(page, workspaceId, botId)).turns[0]?.status).toBe(
				"stopped",
			);
			void post(page.context(), workspaceId, botId, LATER).catch(() => null);
			await poll(async () => (await storedOf(page, workspaceId, botId)).turns[1]?.status).toBe(
				"running",
			);
			await route.abort();
		});
		const retried = page.waitForResponse(
			(response) => response.url().endsWith("/stop") && response.status() === 200,
			{ timeout: 30_000 },
		);
		await page.getByRole("button", { name: "Stop", exact: true }).click();
		await retried;
		expect(stops).toBe(2);

		await expect(storedOf(page, workspaceId, botId)).resolves.toMatchObject({
			turns: [
				{ message: ASK, status: "stopped" },
				{ message: LATER, status: "running" },
			],
		});
		await releaseWorkersAiTurn(accountId);
		await poll(async () => (await storedOf(page, workspaceId, botId)).turns[1]).toMatchObject({
			reply: "Second turn.",
			status: "completed",
		});
	}, 60_000);
});

describe("Stop after the bot read a steered message", () => {
	it("leaves it in the turn and gives nothing back", async () => {
		const { page, accountId, workspaceId, botId } = await setUp();
		await replyToNextWorkersAiTurn({
			deltas: ["Starting."],
			calls: [{ name: "current_time" }],
			hold: true,
			account: accountId,
		});
		await replyToNextWorkersAiTurn({ deltas: [" Switching."], hold: true, account: accountId });

		await send(page, ASK);
		await messages(page).getByText("Starting.").waitFor();
		await steer(page, STEER);
		await messages(page).getByText(STEER).waitFor();
		await releaseWorkersAiTurn(accountId);
		await poll(async () => (await workersAiConversations(accountId)).length).toBe(2);

		await page.getByRole("button", { name: "Stop", exact: true }).click();
		await poll(async () => (await storedOf(page, workspaceId, botId)).turns[0]?.status).toBe(
			"stopped",
		);
		const { turns, queue } = await storedOf(page, workspaceId, botId);
		expect(queue).toEqual([]);
		expect(turns[0]?.steered).toEqual([expect.objectContaining({ message: STEER })]);
		await expect(keptUnsent(page, workspaceId, botId)).resolves.toEqual([]);
		await expect(composer(page).inputValue()).resolves.toBe("");
		await expect(page.getByText(/stopped before reading/).count()).resolves.toBe(0);

		await page.reload();
		await messages(page).getByText(STEERED).waitFor();
		await expect(composer(page).inputValue()).resolves.toBe("");
		await releaseWorkersAiTurn(accountId);
	}, 60_000);
});

describe("a steered message Stop kept before an eviction cut it short", () => {
	it("goes back to the owner only once the restarted bot knows it never read it", async () => {
		const { page, accountId, workspaceId, botId } = await setUp();
		await replyToNextWorkersAiTurn({ deltas: ["Done."], account: accountId });
		await send(page, ASK);
		await messages(page).getByText("Done.").waitFor({ timeout: 15_000 });
		await poll(async () => (await storedOf(page, workspaceId, botId)).turns[0]?.status).toBe(
			"completed",
		);
		const [turn] = (await storedOf(page, workspaceId, botId)).turns;
		const kept = { id: crypto.randomUUID(), message: STEER, queuedAt: new Date().toISOString() };
		await writeBotStored(page.context(), workspaceId, botId, {
			unsent: [{ ...kept, steering: turn?.id }],
		});

		const asked = await page
			.context()
			.request.post(`${botPath(workspaceId, botId)}/stop`, { data: { turn: turn?.id } });
		expect(asked.status()).toBe(200);
		await expect(asked.json()).resolves.toEqual({ unsent: [] });

		await evictBot(page.context(), workspaceId, botId);
		await page.reload();
		await messages(page).getByText("Done.").waitFor();
		await poll(async () => composer(page).inputValue()).toBe(STEER);
		const stored = await botStored(page.context(), workspaceId, botId);
		expect(stored.unsent).toEqual([kept]);
		expect((await storedOf(page, workspaceId, botId)).turns[0]?.steered).toBeUndefined();
	}, 60_000);
});

describe("an owner's message while the bot list misses the bot", () => {
	it("reaches the team timeline at once when the bot already looked its workspace up", async () => {
		const { page, accountId, workspaceId } = await setUp();
		await replyToNextWorkersAiTurn({ deltas: ["Ready."], account: accountId });
		await replyToNextWorkersAiTurn({ deltas: ["Noted."], account: accountId });
		await send(page, LATER);
		await messages(page).getByText("Ready.").waitFor({ timeout: 15_000 });
		await poll(() => saidOnTimeline(page, workspaceId)).toEqual([LATER]);
		const damaged = await page.context().request.delete(at(workspaceId, "/__test/bot-list"));
		expect(damaged.status()).toBe(204);

		await send(page, ASK);
		await messages(page).getByText("Noted.").waitFor({ timeout: 15_000 });
		await expect(saidOnTimeline(page, workspaceId)).resolves.toEqual([LATER, ASK]);
	}, 60_000);

	it("reaches the team timeline at once when the bot found its workspace before an eviction", async () => {
		const { context, accountId, workspaceId, botId } = await ownerWithIncluded();
		const page = await context.newPage();
		await replyToNextWorkersAiTurn({ deltas: ["Ready."], account: accountId });
		await replyToNextWorkersAiTurn({ deltas: ["Noted."], account: accountId });
		await post(context, workspaceId, botId, LATER);
		await poll(() => saidOnTimeline(page, workspaceId)).toEqual([LATER]);
		await evictBot(context, workspaceId, botId);
		const damaged = await context.request.delete(at(workspaceId, "/__test/bot-list"));
		expect(damaged.status()).toBe(204);

		const { body } = await post(context, workspaceId, botId, ASK);
		expect(streamedReply(body)).toBe("Noted.");
		await expect(saidOnTimeline(page, workspaceId)).resolves.toEqual([LATER, ASK]);
	}, 60_000);

	it("reaches the team timeline once the list is repaired, when the bot never found its workspace", async () => {
		const { context, accountId, workspaceId, botId } = await ownerWithIncluded();
		const page = await context.newPage();
		await replyToNextWorkersAiTurn({ deltas: ["Noted."], account: accountId });
		const damaged = await context.request.delete(at(workspaceId, "/__test/bot-list"));
		expect(damaged.status()).toBe(204);
		await evictBot(context, workspaceId, botId);

		const { body } = await post(context, workspaceId, botId, ASK);
		expect(streamedReply(body)).toBe("Noted.");
		await expect(saidOnTimeline(page, workspaceId)).resolves.toEqual([]);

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
		const models = (await openCodeRequests(key)).slice(1).map(({ model }) => model);
		expect(models).toEqual(["deepseek-v4.1-flash", "deepseek-v4.1-flash"]);
	}, 60_000);
});
