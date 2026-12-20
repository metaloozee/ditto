// Deleting a specialist (#133): its private data goes, through an interruption too, and doesn't
// come back; what the team keeps stays. The shared computer is the synthetic instance.
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Fact } from "../../src/bot-rpc.ts";
import type { TaskView } from "../../src/workspace-rpc.ts";
import { at } from "../models/computer.ts";
import {
	addSpecialist,
	botPath,
	botStored,
	deleteBot,
	owner,
	post,
	streamedReply,
} from "../models/owner.ts";
import {
	releaseWorkersAiTurn,
	replyToNextTurnOf,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
} from "../models/workers-ai.ts";
import { fenced } from "./fence.ts";

const ERASED = { error: expect.stringContaining("This bot was deleted.") };

const poll = <T>(read: () => Promise<T>) => expect.poll(read, { timeout: 20_000 });

/** An owner on the included model, with Writer on the team and a synthetic computer. */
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
		/** `bot`'s backup, or the status that says there is none. */
		backup: async (bot: string) => {
			const response = await context.request.get(at(workspaceId, `/files/home/${bot}.tar.gz`));
			return response.ok() ? response.text() : response.status();
		},
		/** Everything the Workspace keeps under `prefix`. */
		kept: async (prefix: string) =>
			(await get(`/__test/computer/stored?prefix=${prefix}`)) as Record<string, unknown>,
		/** What a call to the bot's object that was already past the gateway answers. */
		late: (bot: string) => get(`/__test/late/${bot}`),
		listed: async () =>
			((await get("/bots")) as { bots: { name: string }[] }).bots.map(({ name }) => name).sort(),
		says: (bot: string, reply: Parameters<typeof replyToNextTurnOf>[1]) =>
			replyToNextTurnOf(bot, reply, accountId),
		tell: (bot: string, message: string) => post(context, workspaceId, bot, message),
		remove: (bot: string) => deleteBot(context, workspaceId, bot),
	};
}

type Setup = Awaited<ReturnType<typeof setUp>>;

/** Ditto hands Writer a task. */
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
		expect(await get(`/bots/${writer}/deletion`)).toEqual({ files: 0 });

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
		// Its membership is over already, whatever is left to clean up.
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
			// The stop's backup holds the line until the computer's lifetime ends.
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

			// A folder on a running computer goes too, and no later backup has it.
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

	it("leaves no screen held, so another bot takes it at once", async () => {
		const setup = await setUp();
		const { context, workspaceId, botId, writer } = setup;
		const read = async (bot: string) => {
			const answer = await context.request.post(at(workspaceId, "/__test/computer/screen"), {
				data: { bot, turn: "turn-on-screen", action: { kind: "read" } },
			});
			return (await answer.json()) as Record<string, unknown>;
		};
		const one = await context.request.put(at(workspaceId, "/__test/computer/screen-limit"), {
			data: { limit: 1 },
		});
		expect(one.status()).toBe(204);
		await setup.instance();
		await setup.computer("start");
		try {
			expect(await read(writer)).not.toHaveProperty("refused");
			expect(await read(botId)).toMatchObject({ refused: "busy" });
			expect((await setup.remove(writer)).status).toBe(200);
			expect(await read(botId)).not.toHaveProperty("refused");
		} finally {
			await setup.computer("stop");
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

	it("is refused while the bot replies, has a message waiting or a command running, and says which", async () => {
		const setup = await setUp();
		const { context, workspaceId, accountId, writer, says, tell, remove, instance } = setup;
		const its = (...why: string[]) => ({
			status: 409,
			body: {
				error: "Writer still has work.",
				unfinished: { why, in: { id: writer, name: "Writer" } },
			},
		});
		await says("Writer", { deltas: ["On it."], hold: true });
		const replying = tell(writer, "Draft it");
		const deletion = () => setup.get(`/bots/${writer}/deletion`);
		await poll(deletion).toMatchObject({ unfinished: { why: ["Replying to you"] } });
		expect(await remove(writer)).toEqual(its("Replying to you"));
		expect((await tell(writer, "And shorten it")).status).toBe(202);
		expect(await remove(writer)).toEqual(its("Replying to you", "A message waiting for its reply"));
		await says("Writer", { deltas: ["Shortened."] });
		await releaseWorkersAiTurn(accountId);
		await replying;
		await poll(deletion).toEqual({ files: 0 });

		await instance({ runsOn: true });
		await setup.computer("start");
		try {
			const run = await context.request.post(at(workspaceId, "/__test/computer/action"), {
				data: {
					bot: writer,
					task: "turn-left-running",
					action: { kind: "shell", command: "sleep 600" },
					verdict: "allow",
				},
			});
			expect(await run.json()).toHaveProperty("ran");
			expect(await remove(writer)).toEqual(its("Running a command"));
		} finally {
			await setup.computer("stop");
		}
		// The command ended with its computer, and nobody settles how outside a task (#122).
		expect((await remove(writer)).status).toBe(200);
		expect(await setup.kept("dispatch:")).toEqual({});
		expect(await setup.kept("job:")).toEqual({});
	}, 60_000);

	it("is refused while a task tree the bot has a part in is unfinished, and keeps the task once it is over", async () => {
		const setup = await setUp();
		const { context, workspaceId, accountId, botId, writer, says, remove } = setup;
		await says("Writer", { deltas: ["Drafting."], hold: true });
		const task = await assign(setup, "Draft the post");
		expect(await remove(writer)).toEqual({
			status: 409,
			body: {
				error: "Writer still has work.",
				unfinished: { why: ["Draft the post"], in: { id: botId, name: "Ditto" } },
			},
		});
		const cancelled = await context.request.post(at(workspaceId, `/tasks/${task}/cancel`));
		expect(cancelled.status()).toBe(200);
		await releaseWorkersAiTurn(accountId);
		await poll(async () => (await remove(writer)).status).toBe(200);

		const { tasks } = (await setup.get("/tasks")) as { tasks: TaskView[] };
		expect(tasks).toMatchObject([
			{ id: task, state: "cancelled", bot: { id: writer, name: "Writer" } },
		]);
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
		expect(await get(`/bots/${writer}/deletion`)).toEqual({ files: 1 });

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
