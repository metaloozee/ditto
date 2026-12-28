import { setTimeout } from "node:timers/promises";

import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Fact } from "../../src/bot-rpc.ts";
import { actionText } from "../../src/lib/actions.ts";
import type { ActionApproval, BlockedSite, DeskAction, TaskView } from "../../src/workspace-rpc.ts";
import { open } from "../auth/visitor.ts";
import { at } from "../models/computer.ts";
import {
	addSpecialist,
	botPath,
	botStored,
	deleteBot,
	failNext,
	owner,
	pauseErase,
	post,
	streamedReply,
} from "../models/owner.ts";
import {
	releaseWorkersAiTurn,
	replyToNextTurnOf,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
	workersAiConversations,
} from "../models/workers-ai.ts";
import { appAccess, connected, plan } from "./connect-app.ts";
import { fenced } from "./fence.ts";

const ERASED = { error: expect.stringContaining("This bot was deleted.") };
const EMPTIED = { error: "This bot was deleted. Its storage holds: erased" };

const poll = <T>(read: () => Promise<T>) => expect.poll(read, { timeout: 20_000 });

async function setUp() {
	const signedIn = await owner();
	const { context, workspaceId, accountId } = signedIn;
	onTestFinished(() => retireWorkersAiAccount(accountId));
	await scopeWorkersAiAccount(accountId);
	await useIncluded(context);
	const writer = await addSpecialist(context, workspaceId, "Writer");

	const get = async (path: string): Promise<unknown> => {
		const response = await context.request.get(at(workspaceId, path));
		return response.ok() ? response.json() : response.status();
	};
	const put = async (path: string, data: unknown) => {
		const response = await context.request.put(at(workspaceId, path), { data });
		expect(response.status(), await response.text()).toBe(204);
	};
	return {
		...signedIn,
		writer,
		get,
		instance: (answers: Record<string, unknown> = {}) =>
			put("/__test/computer/synthetic", { isolation: fenced(workspaceId), ...answers }),
		failNext: (hook: "tell-fails" | "listing-fails", count: number) =>
			put(`/__test/${hook}`, { count }),
		computer: async (change: "start" | "stop") => {
			const response = await context.request.post(at(workspaceId, `/computer/${change}`));
			expect(response.status(), await response.text()).toBe(200);
			return (await response.json()) as { files: { bot: string }[] };
		},
		backup: async (bot: string) => {
			const response = await context.request.get(at(workspaceId, `/files/home/${bot}.tar.gz`));
			return response.ok() ? response.text() : response.status();
		},
		kept: async (prefix: string) =>
			(await get(`/__test/computer/stored?prefix=${prefix}`)) as Record<string, unknown>,
		late: (bot: string) => get(`/__test/late/${bot}`),
		listed: async () =>
			((await get("/bots")) as { bots: { name: string }[] }).bots.map(({ name }) => name).sort(),
		says: (bot: string, reply: Parameters<typeof replyToNextTurnOf>[1]) =>
			replyToNextTurnOf(bot, reply, accountId),
		tell: (bot: string, message: string) => post(context, workspaceId, bot, message),
		remove: (bot: string, shown?: string[]) => deleteBot(context, workspaceId, bot, shown),
	};
}

type Setup = Awaited<ReturnType<typeof setUp>>;

async function assign({ context, workspaceId, botId }: Setup, title: string) {
	const answer = await context.request.post(at(workspaceId, "/__test/orders/assign"), {
		data: {
			requester: botId,
			order: { operation: crypto.randomUUID(), bot: "Writer", title, brief: title },
			turn: { id: crypto.randomUUID(), message: title },
		},
	});
	const { assigned } = (await answer.json()) as { assigned?: { id: string } };
	if (!assigned) throw new Error(`Not assigned: ${await answer.text()}`);
	return assigned.id;
}

async function joinBot({ context, workspaceId, writer }: Setup) {
	const page = await context.newPage();
	await page.goto("/");
	const closed = page.evaluate(
		(path) =>
			new Promise((resolve) => {
				const socket = new WebSocket(new URL(path, location.href.replace(/^http/, "ws")));
				socket.addEventListener("message", () => console.log("joined"), { once: true });
				socket.addEventListener("close", () => resolve("closed"));
			}),
		`${botPath(workspaceId, writer)}/socket`,
	);
	await page.waitForEvent("console", (message) => message.text() === "joined");
	return { closed };
}

async function deskFrame({ context, workspaceId }: Setup) {
	const page = await context.newPage();
	try {
		await page.goto("/");
		const frame = await page.evaluate(
			(path) =>
				new Promise<string>((resolve) => {
					const socket = new WebSocket(new URL(path, location.href.replace(/^http/, "ws")));
					socket.addEventListener("message", ({ data }) => {
						resolve(String(data));
						socket.close();
					});
				}),
			at(workspaceId, "/desk"),
		);
		return JSON.parse(frame) as {
			deleted: { id: string }[];
			requests: { approval: ActionApproval }[];
			sites: { site: BlockedSite }[];
			tasks: TaskView[];
			actions: DeskAction[];
		};
	} finally {
		await page.close();
	}
}

describe("deleting a specialist", () => {
	it("deletes its conversation, memory and row, refuses every route to it, and changes nothing twice", async () => {
		const setup = await setUp();
		const { context, workspaceId, botId, writer, get, says, tell, remove } = setup;
		await says("Writer", {
			calls: [{ name: "remember", arguments: { text: "The owner likes short drafts." } }],
		});
		await says("Writer", { deltas: ["Noted."] });
		await tell(writer, "I like short drafts.");
		const before = await botStored(context, workspaceId, writer);
		expect(JSON.stringify(before)).toContain("I like short drafts.");
		expect(await get(`/bots/${writer}/deletion`)).toEqual({ files: 0, work: [] });

		const { closed } = await joinBot(setup);

		const deleted = { status: 200, body: { deleted: { id: writer, name: "Writer" } } };
		expect(await remove(writer)).toEqual(deleted);
		expect(await closed).toBe("closed");
		expect(await setup.late(writer)).toEqual(ERASED);
		expect(await setup.listed()).toEqual(["Ditto"]);
		expect(await get("/__test/members")).toEqual([{ id: botId, name: "Ditto" }]);
		for (const path of ["history", "memory", "model", "turns", "site-requests", "deletion"]) {
			expect(await get(`/bots/${writer}/${path}`), path).toBe(404);
		}
		expect((await tell(writer, "Still there?")).status).toBe(404);
		expect(await remove(writer)).toEqual(deleted);
		expect((await remove("bot-unknown")).status).toBe(404);
		expect(await setup.late(writer)).toEqual(ERASED);
	}, 60_000);

	it("removes a specialist deleted in another tab while Ditto stays open", async () => {
		const { context, writer, remove } = await setUp();
		const page = await context.newPage();
		await open(page, "/");
		const row = page.getByRole("button", { name: /^Writer/ });
		await row.waitFor();
		expect((await remove(writer)).status).toBe(200);
		await row.waitFor({ state: "detached", timeout: 5000 });
		expect(await page.getByRole("textbox", { name: "Message Ditto" }).isVisible()).toBe(true);
	});

	it("returns to Ditto when another tab deletes the specialist in view", async () => {
		const { context, writer, remove } = await setUp();
		const page = await context.newPage();
		await page.routeWebSocket(/\/desk$/, () => {});
		await open(page, "/");
		await page
			.getByRole("button", { name: /^Writer/ })
			.first()
			.click();
		await page.getByRole("textbox", { name: "Message Writer" }).waitFor();
		expect((await remove(writer)).status).toBe(200);
		await page.getByRole("textbox", { name: "Message Ditto" }).waitFor({ timeout: 5000 });
		expect(await page.getByRole("button", { name: /^Writer/ }).count()).toBe(0);
	});

	it("never deletes Ditto, nor another owner's bot", async () => {
		const { botId, writer, workspaceId, remove, get } = await setUp();
		expect(await remove(botId)).toEqual({
			status: 409,
			body: { error: "Ditto can't be deleted." },
		});
		const stranger = await owner();
		expect((await deleteBot(stranger.context, workspaceId, writer)).status).toBe(404);
		expect((await deleteBot(stranger.context, stranger.workspaceId, writer)).status).toBe(404);
		expect(await get("/__test/members")).toHaveLength(2);
	});

	it("finishes the cleanup after it fails and the Workspace restarts", async () => {
		const setup = await setUp();
		const { context, workspaceId, writer, instance, computer, late, listed } = setup;
		await instance();
		await computer("start");
		await instance({ workingFiles: { [writer]: "draft" } });
		await computer("stop");
		expect(await setup.backup(writer)).toBe("draft");

		await setup.failNext("listing-fails", 1);
		await setup.failNext("tell-fails", 1);
		expect((await setup.remove(writer)).status).toBe(200);
		expect((await setup.tell(writer, "Still there?")).status).toBe(404);
		expect(await late(writer)).not.toEqual(ERASED);
		expect(await listed()).toEqual(["Ditto", "Writer"]);
		const evicted = await context.request.post(at(workspaceId, "/__test/evict"));
		expect(evicted.status()).toBe(204);

		await poll(() => late(writer)).toEqual(ERASED);
		await poll(listed).toEqual(["Ditto"]);
		await poll(() => setup.backup(writer)).toBe(404);
		await poll(() => setup.kept("deletedBot:")).toMatchObject({
			[`deletedBot:${writer}`]: { name: "Writer", left: [] },
		});
	}, 60_000);

	it("ends its app access in the write that deletes it, before any cleanup works, and keeps Ditto's", async () => {
		const setup = await setUp();
		const { context, workspaceId, botId, writer, kept } = setup;
		const github = await connected(context, "octo-work");
		onTestFinished(() => plan({}));
		await plan({ repositories: { "acme/web": 1 } });
		const access = appAccess(context, workspaceId);
		for (const bot of [botId, writer]) {
			expect(await access.turn(github, bot, true)).toBe(204);
			expect(await access.choose(github, bot, "acme/web")).toBe(204);
			expect(await access.check(bot, github)).toEqual({ may: "send" });
		}

		await setup.failNext("listing-fails", 1);
		await setup.failNext("tell-fails", 1);
		expect((await setup.remove(writer)).status).toBe(200);
		expect(await setup.late(writer)).not.toEqual(ERASED);
		const onlyDittos = [{ bot: botId, connection: github, on: true, repositories: ["acme/web"] }];
		const holds = async () => {
			expect(await access.check(writer, github)).toEqual({ refused: "not-a-member" });
			expect(Object.keys(await kept("appAccess:"))).toEqual([`appAccess:${botId}:${github}`]);
			expect(await access.all()).toEqual(onlyDittos);
			expect(await access.check(botId, github)).toEqual({ may: "send" });
		};
		await holds();
		const evicted = await context.request.post(at(workspaceId, "/__test/evict"));
		expect(evicted.status()).toBe(204);
		await holds();
		expect(await access.turn(github, writer, true)).toBe(404);
		await poll(() => setup.late(writer)).toEqual(ERASED);
		await holds();
	}, 60_000);

	it("restores files without bringing back app access switched off since the backup", async () => {
		const setup = await setUp();
		const { context, workspaceId, writer, instance, computer, get, kept } = setup;
		const github = await connected(context, "octo-work");
		onTestFinished(() => plan({}));
		const access = appAccess(context, workspaceId);
		await access.turn(github, writer, true);
		try {
			await instance();
			await computer("start");
			await instance({ workingFiles: { [writer]: "draft" } });
			await computer("stop");
			expect(await setup.backup(writer)).toBe("draft");
			await access.turn(github, writer, false);
			const before = await kept("appAccess:");

			await instance({ workingFiles: {} });
			await computer("start");
			expect(await get("/__test/computer/control/working-files")).toEqual({ [writer]: "draft" });
			expect(await access.check(writer, github)).toEqual({ refused: "off" });
			expect(await kept("appAccess:")).toEqual(before);
		} finally {
			await computer("stop");
		}
	}, 60_000);

	it("removes its folder and backup while the computer runs, behind a backup under way, and restores only the others'", async () => {
		const setup = await setUp();
		const { botId, writer, get, instance, computer, backup } = setup;
		try {
			await instance();
			await computer("start");
			const workingFiles = { [botId]: "plan", [writer]: "draft 1" };
			await instance({ workingFiles });
			await computer("stop");
			await computer("start");
			await instance({
				workingFiles: { ...workingFiles, [writer]: "draft 2" },
				holdsBackups: true,
			});
			const due = await setup.context.request.post(
				at(setup.workspaceId, "/__test/computer/expire-lifetime?in=4"),
			);
			expect(due.status()).toBe(204);
			const stopping = computer("stop");
			expect((await setup.remove(writer)).status).toBe(200);
			await stopping;
			await poll(() => backup(writer)).toBe(404);

			await instance();
			await computer("start");
			const folders = () => get("/__test/computer/control/working-files");
			expect(await folders()).toEqual({ [botId]: "plan" });

			const analyst = await addSpecialist(setup.context, setup.workspaceId, "Analyst");
			await instance({ workingFiles: { [botId]: "plan", [analyst]: "numbers" } });
			expect((await setup.remove(analyst)).status).toBe(200);
			await poll(folders).toEqual({ [botId]: "plan" });
			expect((await computer("stop")).files.map(({ bot }) => bot)).toEqual([botId]);
			expect(await backup(analyst)).toBe(404);
		} finally {
			await computer("stop");
		}
	}, 60_000);

	it("refuses every call the bot could still make, and keeps nothing of them", async () => {
		const setup = await setUp();
		const { context, workspaceId, botId, writer, kept } = setup;
		const thread = await context.request.post(at(workspaceId, "/threads"), {
			data: { operation: "thread", members: [writer] },
		});
		const { id: threadId } = (await thread.json()) as { id: string };
		expect((await setup.remove(writer)).status).toBe(200);
		const before = await kept("");

		const saidAt = new Date().toISOString();
		const turn = "turn-late";
		const own = { id: turn, message: "Go on" };
		const shell = { kind: "shell", command: "ls" };
		const fact = {
			source: { kind: "message", turnId: turn, at: saidAt },
			versions: [{ text: "Late", at: saidAt }],
		};
		const notMember = { refused: expect.stringContaining("not a member") };
		const refused = { refused: "not-a-member" };
		const calls: [string, unknown[], unknown][] = [
			["team", [writer], null],
			[
				"createBot",
				[
					{ bot: writer, turn: own },
					{ operation: "o", name: "Late" },
				],
				{
					refused: "Only Ditto creates bots.",
				},
			],
			[
				"assign",
				[writer, { operation: "o", bot: "Ditto", title: "T", brief: "B" }, own],
				notMember,
			],
			[
				"assign",
				[botId, { operation: "o", bot: "Writer", title: "T", brief: "B" }, own],
				{
					refused: "There is no bot named Writer on the team.",
				},
			],
			["retryTask", [writer, "task-late"], notMember],
			["taskStarted", [writer, turn], null],
			["proposeResult", [writer, { operation: "o", turn, text: "Late" }], null],
			["recordMessage", [writer, { id: turn, text: "Late", at: saidAt }], null],
			["replyInThread", [writer, { thread: threadId, turn, text: "Late" }], null],
			["threadPostLive", [writer, turn], false],
			["threadPostStarted", [writer, turn], false],
			["threadPostReleased", [writer, turn], null],
			["endedWithoutResult", [writer, turn], null],
			["readResultFile", [writer, turn, "draft.md"], notMember],
			["judge", [writer, { turn, accept: true }], notMember],
			["tasksOf", [writer], []],
			["openPage", [writer, turn, "https://example.com/"], refused],
			["act", [writer, turn, { kind: "read" }], refused],
			["giveBackScreen", [writer, turn], null],
			["gated", [writer, turn, shell, "allow"], refused],
			["sent", [writer, turn, "call"], null],
			["uncertainIn", [writer, turn], null],
			["job", [writer, "0".repeat(32)], null],
			["publish", [writer, turn, "draft.md"], refused],
			["siteRequests", [writer], []],
			["approvalsOf", [writer], []],
			["sharedPreferences", [writer], []],
			["share", [writer, fact, turn, "fact"], notMember],
		];
		for (const [call, args, expected] of calls) {
			const response = await context.request.post(at(workspaceId, "/__test/call"), {
				data: { call, args },
			});
			expect(response.status(), call).toBe(200);
			expect(await response.json(), call).toEqual({ answer: expected });
		}
		const keys = (stored: Record<string, unknown>) =>
			Object.keys(stored).filter((key) => !key.startsWith("__"));
		expect(keys(await kept(""))).toEqual(keys(before));
	}, 60_000);

	it("names the task trees it cancels, deletes only once told of all of them, and keeps them cancelled", async () => {
		const setup = await setUp();
		const { context, workspaceId, accountId, writer, says } = setup;
		await says("Writer", { deltas: ["Drafting."], hold: true });
		const task = await assign(setup, "Draft the post");
		await poll(() => workersAiConversations(accountId)).toHaveLength(1);
		const work = [{ id: task, title: "Draft the post", others: [] }];
		expect(await setup.get(`/bots/${writer}/deletion`)).toEqual({ files: 0, work });
		for (const data of [
			"{",
			{},
			{ shown: "task" },
			{ shown: [task, 123] },
			{ shown: ["task-invalid"] },
		]) {
			const answer = await context.request.delete(botPath(workspaceId, writer), { data });
			expect(answer.status()).toBe(400);
		}

		expect(await setup.remove(writer)).toEqual({
			status: 409,
			body: { error: "Writer has new work.", work },
		});
		expect((await setup.remove(writer, [task])).status).toBe(200);
		await releaseWorkersAiTurn(accountId);
		const cancelled = [{ id: task, state: "cancelled", bot: { id: writer, name: "Writer" } }];
		expect(((await setup.get("/tasks")) as { tasks: TaskView[] }).tasks).toMatchObject(cancelled);

		const evicted = await context.request.post(at(workspaceId, "/__test/evict"));
		expect(evicted.status()).toBe(204);
		expect(((await setup.get("/tasks")) as { tasks: TaskView[] }).tasks).toMatchObject(cancelled);
		expect(await setup.late(writer)).toEqual(ERASED);
	}, 60_000);

	it("stops its own turns, in its conversation and a group thread, and nothing they did comes back", async () => {
		const setup = await setUp();
		const { context, workspaceId, accountId, writer, says, tell } = setup;
		const thread = await context.request.post(at(workspaceId, "/threads"), {
			data: { operation: "thread", members: [writer] },
		});
		const { id: threadId } = (await thread.json()) as { id: string };
		await says("Writer", { deltas: ["Drafting."], hold: true });
		const replying = tell(writer, "Draft it").catch(() => null);
		await poll(async () => JSON.stringify(await botStored(context, workspaceId, writer))).toContain(
			'"status":"running"',
		);
		expect((await tell(writer, "And shorten it")).status).toBe(202);
		const posted = await context.request.post(at(workspaceId, `/threads/${threadId}/messages`), {
			data: { operation: crypto.randomUUID(), text: "Writer, draft it in here" },
		});
		expect(posted.status()).toBe(201);

		const [late, deleted] = await Promise.all([
			tell(writer, "One more thing"),
			setup.remove(writer),
		]);
		expect(deleted.status).toBe(200);
		expect([202, 404]).toContain(late.status);
		await releaseWorkersAiTurn(accountId);
		await replying;
		expect(await setup.late(writer)).toEqual(ERASED);
		expect(await setup.get(`/bots/${writer}/history`)).toBe(404);
		const asked = (await workersAiConversations(accountId)).flat().map(({ text }) => text);
		for (const message of ["And shorten it", "draft it in here", "One more thing"]) {
			expect(
				asked.filter((text) => text.includes(message)),
				message,
			).toEqual([]);
		}
		const read = await context.request.get(at(workspaceId, `/threads/${threadId}`));
		const { entries } = (await read.json()) as { entries: { kind: string; text?: string }[] };
		expect(entries.filter(({ kind }) => kind === "message").map(({ text }) => text)).toEqual([
			"Writer, draft it in here",
		]);
	}, 60_000);

	it.each([
		{
			ending: "finishes",
			reply: { resume: ["Done."] },
			end: ({ accountId }: Setup) => releaseWorkersAiTurn(accountId),
		},
		{
			ending: "fails",
			reply: { breaks: true },
			end: ({ accountId }: Setup) => releaseWorkersAiTurn(accountId),
		},
		{
			ending: "is stopped",
			reply: {},
			end: async ({ context, workspaceId, writer }: Setup, turn: string) => {
				const stopped = await context.request.post(at(workspaceId, `/__test/late/${writer}`), {
					data: { stop: turn },
				});
				expect(stopped.status()).toBe(204);
			},
		},
	])(
		"keeps nothing of a reply that $ending while its storage is emptied",
		async ({ reply, end }) => {
			const setup = await setUp();
			const { context, workspaceId, accountId, writer, says, tell } = setup;
			await says("Writer", { ...reply, hold: true });
			const replying = tell(writer, "Draft it").catch(() => null);
			await poll(() => workersAiConversations(accountId)).toHaveLength(1);
			const stored = Object.keys(await botStored(context, workspaceId, writer));
			const turn = stored.find((key) => key.startsWith("turn:"))?.slice("turn:".length) ?? "";
			const { closed } = await joinBot(setup);
			await pauseErase(context, workspaceId, writer, 3_000);

			const removing = setup.remove(writer);
			await closed;
			await setTimeout(500);
			await end(setup, turn);
			expect((await removing).status).toBe(200);
			await replying;
			expect(await setup.late(writer)).toEqual(EMPTIED);
		},
		60_000,
	);

	it("empties its storage again after an erase is interrupted during a reply", async () => {
		const setup = await setUp();
		const { context, workspaceId, accountId, writer, says, tell } = setup;
		await says("Writer", { deltas: ["Drafting."], hold: true });
		const replying = tell(writer, "Draft it").catch(() => null);
		await poll(() => workersAiConversations(accountId)).toHaveLength(1);
		await failNext(context, workspaceId, writer, { erases: 1 });

		expect((await setup.remove(writer)).status).toBe(200);
		expect(await setup.kept("deletedBot:")).toMatchObject({
			[`deletedBot:${writer}`]: { left: expect.arrayContaining(["object"]) },
		});
		await releaseWorkersAiTurn(accountId);
		await replying;
		await poll(() => setup.late(writer)).toEqual(EMPTIED);
	}, 60_000);

	it("stops its commands, and one still being sent once the computer answers", async () => {
		const setup = await setUp();
		const { context, workspaceId, writer, instance } = setup;
		const run = (command: string) =>
			context.request.post(at(workspaceId, "/__test/computer/action"), {
				data: {
					bot: writer,
					task: "turn-own",
					action: { kind: "shell", command },
					verdict: "allow",
				},
			});
		const jobs = async () =>
			((await setup.get("/__test/computer/control/jobs")) as { state: string; output: string }[])
				.map(({ state, output }) => [output.trim(), state])
				.sort(([a = ""], [b = ""]) => a.localeCompare(b));
		await instance({ runsOn: true });
		await setup.computer("start");
		try {
			expect(await (await run("sleep 600")).json()).toHaveProperty("ran");
			await instance({ runsOn: true, holdsAnswer: true });
			const sending = run("sleep 700");
			await poll(jobs).toEqual([
				["ran: sleep 600", "running"],
				["ran: sleep 700", "running"],
			]);

			expect((await setup.remove(writer)).status).toBe(200);
			await poll(jobs).toEqual([
				["ran: sleep 600", "killed"],
				["ran: sleep 700", "running"],
			]);
			const released = await context.request.post(
				at(workspaceId, "/__test/computer/release-answer"),
			);
			expect(released.status()).toBe(204);
			expect((await sending).status()).toBe(200);
			await poll(jobs).toEqual([
				["ran: sleep 600", "killed"],
				["ran: sleep 700", "killed"],
			]);
			await poll(() => setup.kept("dispatch:")).toEqual({});
			expect(await setup.kept("job:")).toEqual({});
		} finally {
			await setup.computer("stop");
		}
	}, 60_000);

	it("withdraws its approvals, site requests and uncertain actions from the Desk, and runs no approval the owner gave", async () => {
		const setup = await setUp();
		const { context, workspaceId, writer, says, instance } = setup;
		const blocked = "blocked.example";
		await instance({ blocks: [{ host: blocked, kind: "navigation" }] });
		await setup.computer("start");
		try {
			await says("Writer", { deltas: ["Deploying."], hold: true });
			const task = await assign(setup, "Deploy the site");
			const turns = Object.entries(await setup.kept("taskTurn:"));
			const turn = turns.find(([, of]) => of === task)?.[0].slice("taskTurn:".length) ?? "";
			const gated = async (command: string, verdict: string, inTurn = turn) => {
				const answer = await context.request.post(at(workspaceId, "/__test/computer/action"), {
					data: { bot: writer, task: inTurn, action: { kind: "shell", command }, verdict },
				});
				return (await answer.json()) as { approval?: ActionApproval; refused?: string };
			};
			const { approval } = await gated("./deploy.sh", "ask");
			const approved = await context.request.post(at(workspaceId, `/approvals/${approval?.id}`), {
				data: { decision: "approve", digest: approval?.digest },
			});
			expect(approved.status(), await approved.text()).toBe(200);
			await instance({ blocks: [{ host: blocked, kind: "navigation" }], losesReply: "unrecorded" });
			expect(await gated("curl -X POST https://forms.example/quote", "allow")).toMatchObject({
				refused: "uncertain",
			});
			await instance({ blocks: [{ host: blocked, kind: "navigation" }], losesReply: "unrecorded" });
			expect(await gated("./notify.sh", "allow", "turn-own")).toMatchObject({
				refused: "uncertain",
			});
			expect(await gated("rm -rf build", "ask", "turn-own")).toMatchObject({
				refused: "needs-approval",
			});
			const page = await context.request.post(at(workspaceId, "/__test/call"), {
				data: { call: "openPage", args: [writer, "turn-own", `https://${blocked}/`] },
			});
			expect(page.status()).toBe(200);

			const before = await deskFrame(setup);
			expect(before.tasks.map(({ id }) => id)).toEqual([task]);
			expect(before.actions).toMatchObject([
				{ bot: writer, action: { command: "./notify.sh", outcome: "unknown" } },
			]);
			expect(before.sites.map(({ site }) => site.host)).toEqual([blocked]);
			expect(before.requests.map(({ approval }) => approval.status).sort()).toEqual([
				"approved",
				"pending",
			]);

			expect((await setup.remove(writer, [task])).status).toBe(200);
			const after = await deskFrame(setup);
			expect(after.deleted.map(({ id }) => id)).toEqual([writer]);
			expect(after.tasks).toEqual([]);
			expect(after.actions).toEqual([]);
			expect(after.sites).toEqual([]);
			expect(after.requests.map(({ approval }) => approval.status)).toEqual(["withdrawn"]);
			const call = await context.request.post(at(workspaceId, "/__test/call"), {
				data: { call: "gated", args: [writer, turn, { kind: "shell", command: "./deploy.sh" }] },
			});
			expect(await call.json()).toEqual({ answer: { refused: "not-a-member" } });
			const shells = (await setup.get("/__test/computer/control/shells")) as string[];
			expect(shells).toEqual(["curl -X POST https://forms.example/quote", "./notify.sh"]);
		} finally {
			await setup.computer("stop");
		}
	}, 60_000);

	it("withdraws only its own uncertain actions from a task another bot worked on too", async () => {
		const setup = await setUp();
		const { context, workspaceId, writer, says, instance } = setup;
		const editor = await addSpecialist(context, workspaceId, "Editor");
		await instance();
		await setup.computer("start");
		try {
			await says("Writer", { deltas: ["Deploying."], hold: true });
			await says("Editor", { deltas: ["Editing."], hold: true });
			const task = await assign(setup, "Deploy the site");
			const turnOn = async (of: string) =>
				Object.entries(await setup.kept("taskTurn:"))
					.find(([, kept]) => kept === of)?.[0]
					.slice("taskTurn:".length) ?? "";
			const handed = await context.request.post(at(workspaceId, "/__test/orders/assign"), {
				data: {
					requester: writer,
					order: { operation: crypto.randomUUID(), bot: "Editor", title: "Edit", brief: "Edit" },
					turn: { id: await turnOn(task), task, message: "Edit" },
				},
			});
			const { assigned } = (await handed.json()) as { assigned?: { id: string } };
			expect(assigned).toBeDefined();
			const uncertain = async (bot: string, turn: string, command: string) => {
				await instance({ losesReply: "unrecorded" });
				const answer = await context.request.post(at(workspaceId, "/__test/computer/action"), {
					data: { bot, task: turn, action: { kind: "shell", command }, verdict: "allow" },
				});
				expect(await answer.json()).toMatchObject({ refused: "uncertain" });
			};
			await uncertain(writer, await turnOn(task), "./deploy.sh");
			await uncertain(editor, await turnOn(assigned?.id ?? ""), "./edit.sh");
			const unknown = (tasks: TaskView[]) =>
				tasks.flatMap(({ actions }) =>
					actions.filter(({ outcome }) => outcome === "unknown").map(actionText),
				);
			expect(unknown((await deskFrame(setup)).tasks).sort()).toEqual(["./deploy.sh", "./edit.sh"]);

			expect((await setup.remove(writer, [task])).status).toBe(200);
			expect(unknown((await deskFrame(setup)).tasks)).toEqual(["./edit.sh"]);
		} finally {
			await setup.computer("stop");
		}
	}, 60_000);

	it("gives back its screen, to a bot that waits for it", async () => {
		const setup = await setUp();
		const { context, workspaceId, botId, writer, says } = setup;
		const one = await context.request.put(at(workspaceId, "/__test/computer/screen-limit"), {
			data: { limit: 1 },
		});
		expect(one.status()).toBe(204);
		await setup.instance();
		await setup.computer("start");
		try {
			const held = await context.request.post(at(workspaceId, "/__test/computer/screen"), {
				data: { bot: writer, turn: "turn-on-screen", action: { kind: "read" } },
			});
			expect(await held.json()).not.toHaveProperty("refused");
			await says("Ditto", { calls: [{ name: "use_screen", arguments: { action: "read" } }] });
			await says("Ditto", { deltas: ["Seen."] });
			const answered = setup.tell(botId, "Look at the page");
			const status = async () =>
				(await setup.get("/computer")) as {
					waiting?: { bot: { name: string } }[];
					screens?: { bot: { name: string } }[];
				};
			await poll(async () => (await status()).waiting?.map(({ bot }) => bot.name)).toEqual([
				"Ditto",
			]);

			expect((await setup.remove(writer)).status).toBe(200);
			expect(streamedReply((await answered).body)).toBe("Seen.");
			const last = (await workersAiConversations(setup.accountId)).at(-1) ?? [];
			const read = last.filter(({ role }) => role === "tool").map(({ text }) => text);
			expect(read).toEqual([expect.stringContaining("about:blank")]);
			expect(await status()).toMatchObject({ screens: [], waiting: [] });
		} finally {
			await setup.computer("stop");
		}
	}, 60_000);

	it("keeps its published files and what it shared, under its name", async () => {
		const setup = await setUp();
		const { context, workspaceId, writer, says, tell, get, instance } = setup;
		await instance({ onDisk: { "report.csv": "a,b\n" } });
		const text = "Updates stay under 150 words.";
		await says("Writer", { calls: [{ name: "remember", arguments: { text } }] });
		await says("Writer", { calls: [{ name: "share_with_team", arguments: { text } }] });
		await says("Writer", { calls: [{ name: "publish_file", arguments: { path: "report.csv" } }] });
		await says("Writer", { deltas: ["Published."] });
		try {
			const turn = await tell(writer, "Keep updates under 150 words, for every bot, and publish.");
			expect(streamedReply(turn.body)).toBe("Published.");
		} finally {
			await setup.computer("stop");
		}
		const published = Object.values(await botStored(context, workspaceId, writer)).flatMap(
			(each) => (each as { publications?: { link: string }[] } | null)?.publications ?? [],
		);
		const link = published[0]?.link ?? "";
		expect(await get(`/bots/${writer}/deletion`)).toEqual({ files: 1, work: [] });

		expect((await setup.remove(writer)).status).toBe(200);
		expect(await (await context.request.get(link)).text()).toBe("a,b\n");
		expect(await get("/files")).toMatchObject({
			files: [{ link, name: "report.csv", bot: { name: "Writer", deleted: true } }],
		});
		const { facts } = (await get("/profile")) as { facts: Fact[] };
		expect(facts).toMatchObject([
			{ versions: [{ text }], shared: { by: { id: writer, name: "Writer" } } },
		]);
	}, 60_000);
});
