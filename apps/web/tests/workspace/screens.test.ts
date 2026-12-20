// The screen `use_screen` acts on (#130): its own display, held by one bot at a time. It mostly
// runs the image under local Docker. A test acts as a bot in some turn through the stage's hook, or scripts
// a bot's model where the bot's own waiting and giving back are what it tests.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { BrowserContext, Page } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { ActedOnScreen, ComputerStatus } from "../../src/workspace-rpc.ts";
import type { ModelReply } from "../auth/fake-model.ts";
import { SCREEN_WAIT_SECONDS } from "../auth/setup.ts";
import { at, start, stop } from "../models/computer.ts";
import { addSpecialist, botPath, botStored, owner, post } from "../models/owner.ts";
import {
	replyToNextTurnOf,
	replyToNextWorkersAiTurn,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
	workersAiConversations,
} from "../models/workers-ai.ts";
import { fenced } from "./fence.ts";
import { containerOf, probeScreen } from "./screen.ts";

const run = promisify(execFile);

type Owner = Awaited<ReturnType<typeof owner>> & { writer: string };

const poll = <T>(read: () => Promise<T>) => expect.poll(read, { timeout: 20_000 });

/** An owner with a Writer beside Ditto, on the included model. */
async function team(): Promise<Owner> {
	const signedIn = await owner();
	const { accountId, context, workspaceId } = signedIn;
	await scopeWorkersAiAccount(accountId);
	onTestFinished(() => retireWorkersAiAccount(accountId));
	await useIncluded(context);
	const writer = await addSpecialist(context, workspaceId, "Writer");
	return { ...signedIn, writer };
}

/** A team whose computer runs. */
async function setUp(): Promise<Owner> {
	const signedIn = await team();
	const { context, workspaceId } = signedIn;
	onTestFinished(() => stop(context, workspaceId));
	const started = await context.request.post(at(workspaceId, "/computer/start"), {
		timeout: 180_000,
	});
	expect(started.status(), await started.text()).toBe(200);
	return signedIn;
}

/** What happens when `bot` takes `action` on its screen in its turn `turn`. */
async function act(
	{ context, workspaceId }: Owner,
	bot: string,
	turn: string,
	action: Record<string, unknown>,
) {
	const answer = await context.request.post(at(workspaceId, "/__test/computer/screen"), {
		data: { bot, turn, action },
		timeout: 60_000,
	});
	expect(answer.status(), await answer.text()).toBe(200);
	return (await answer.json()) as ActedOnScreen;
}

/** `bot`'s turn `turn` ends. */
async function endTurn({ context, workspaceId }: Owner, bot: string, turn: string) {
	const ended = await context.request.post(at(workspaceId, "/__test/computer/screen"), {
		data: { bot, turn },
	});
	expect(ended.status()).toBe(204);
}

async function passMinutes({ context, workspaceId }: Owner, minutes: number) {
	const passed = await context.request.post(at(workspaceId, "/__test/computer/pass-time"), {
		data: { ms: minutes * 60_000 },
	});
	expect(passed.status()).toBe(204);
}

/** The bots that hold a screen, as the owner's page reads them. */
async function holders({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/computer"));
	const status = (await response.json()) as ComputerStatus;
	return status.computer === "running" ? status.screens : null;
}

/** Serves a form from the computer, whose title is what was typed into it, at the answered address. */
async function serveForm({ workspaceId }: Owner) {
	const page =
		"<title>Empty</title><input style='position:fixed;inset:0;width:600px;height:300px' oninput='document.title=this.value'>";
	const container = await containerOf(workspaceId);
	const shell = (script: string, ...flags: string[]) =>
		run("docker", ["exec", ...flags, "-u", "shell", container, "sh", "-c", script]);
	await shell(
		`mkdir -p /tmp/form && echo ${Buffer.from(page).toString("base64")} | base64 -d >/tmp/form/index.html`,
	);
	await shell("exec python3 -m http.server 4180 --bind 127.0.0.1 -d /tmp/form", "-d");
	const url = "http://127.0.0.1:4180/";
	await shell(`curl -s --retry 10 --retry-connrefused ${url}`);
	return url;
}

const NAVIGATE = (url: string) => ({ kind: "navigate", url });
const READ = { kind: "read" };
const INTO_FORM = { kind: "click", x: 200, y: 200 };
const type = (text: string) => ({ kind: "type", text });

const replies = ({ accountId }: Owner, bot: string, reply: ModelReply) =>
	replyToNextTurnOf(bot, reply, accountId);

/** Scripts `bot`'s model to take `action` on its screen next. */
const usesScreen = (signedIn: Owner, bot: string, action: Record<string, unknown>) =>
	replies(signedIn, bot, { calls: [{ name: "use_screen", arguments: action }] });

async function turnFor({ context, workspaceId }: Owner, bot: string, message: string) {
	const stored = await botStored(context, workspaceId, bot);
	return Object.entries(stored)
		.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
		.find((turn) => turn.message === message);
}

/** What the tools answered the model, in order, in the account's last request. */
async function toolResults({ accountId }: Owner) {
	const last = (await workersAiConversations(accountId)).at(-1) ?? [];
	return last.filter((said) => said.role === "tool").map((said) => said.text);
}

describe("one bot on the screen at a time", () => {
	it("keeps each bot's page from the other, and the shared browser from both", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId: ditto, writer } = signedIn;
		const url = await serveForm(signedIn);
		const shared = async () => {
			const shown = await context.request.get(at(workspaceId, "/__test/computer/control/page"));
			return (await shown.json()) as unknown;
		};
		const before = await shared();

		// A screen nobody looked at yet takes no input.
		await expect(act(signedIn, ditto, "t1", type("Ada"))).resolves.toEqual({
			refused: "read-first",
		});
		await expect(act(signedIn, ditto, "t1", NAVIGATE(url))).resolves.toMatchObject({ url });
		await act(signedIn, ditto, "t1", INTO_FORM);
		await act(signedIn, ditto, "t1", type("Ada"));
		expect(await holders(signedIn)).toEqual([{ screen: 1, bot: { id: ditto, name: "Ditto" } }]);

		await expect(act(signedIn, writer, "w1", type("Grace"))).resolves.toEqual({
			refused: "busy",
			detail: "Ditto is using it.",
		});

		// Given back and not taken, its page is still there for the same bot.
		await endTurn(signedIn, ditto, "t1");
		expect(await holders(signedIn)).toEqual([]);
		await act(signedIn, ditto, "t2", type(" L"));
		await expect(act(signedIn, ditto, "t2", READ)).resolves.toMatchObject({ title: "Ada L" });

		// The turn before can't give back what the next one holds.
		await endTurn(signedIn, ditto, "t1");
		expect(await holders(signedIn)).toHaveLength(1);
		await endTurn(signedIn, ditto, "t2");

		// Another bot starts on a blank page, and the first one's late input never reaches it.
		await expect(act(signedIn, writer, "w1", type("Grace"))).resolves.toEqual({
			refused: "read-first",
		});
		await expect(act(signedIn, writer, "w1", READ)).resolves.toMatchObject({ url: "about:blank" });
		await act(signedIn, writer, "w1", NAVIGATE(url));
		await act(signedIn, writer, "w1", INTO_FORM);
		await expect(act(signedIn, ditto, "t2", type("late"))).resolves.toMatchObject({
			refused: "busy",
		});
		await act(signedIn, writer, "w1", type("Grace"));
		await expect(act(signedIn, writer, "w1", READ)).resolves.toMatchObject({ title: "Grace" });

		expect(await shared()).toEqual(before);
	}, 240_000);

	it("lets another bot take it after five minutes without an action, across a restart", async () => {
		// A synthetic computer: local Docker stops a real one with its Workspace object.
		const signedIn = await team();
		const { context, workspaceId, botId: ditto, writer } = signedIn;
		const synthetic = async (keptRunning: boolean) => {
			const scripted = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
				data: { isolation: fenced(workspaceId), keptRunning },
			});
			expect(scripted.status()).toBe(204);
		};
		await synthetic(false);
		await start(context, workspaceId);
		onTestFinished(() => stop(context, workspaceId));
		await act(signedIn, ditto, "t1", READ);
		await passMinutes(signedIn, 4);
		expect((await context.request.post(at(workspaceId, "/__test/evict"))).status()).toBe(204);
		await synthetic(true);

		expect(await holders(signedIn)).toMatchObject([{ bot: { id: ditto } }]);
		await expect(act(signedIn, writer, "w1", READ)).resolves.toMatchObject({ refused: "busy" });
		await passMinutes(signedIn, 2);
		// Nobody asked, so nobody took it.
		expect(await holders(signedIn)).toMatchObject([{ bot: { id: ditto } }]);
		await expect(act(signedIn, writer, "w1", READ)).resolves.toMatchObject({ url: "about:blank" });
		expect(await holders(signedIn)).toMatchObject([{ bot: { id: writer } }]);
		await expect(act(signedIn, ditto, "t1", READ)).resolves.toMatchObject({ refused: "busy" });
	});
});

describe("a bot waiting for the screen", () => {
	it("gets it once it's free, without asking its model, and gives it back when its turn pauses", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId: ditto, writer, accountId } = signedIn;
		await act(signedIn, writer, "w1", READ);
		await usesScreen(signedIn, "Ditto", { action: "read" });
		await replies(signedIn, "Ditto", {
			calls: [{ name: "shell", arguments: { command: "rm -rf build" } }],
		});
		await replyToNextWorkersAiTurn({ deltas: ["Not sure."], account: accountId });
		const message = "Look at the page, then clear the build";
		const answered = post(context, workspaceId, ditto, message);

		await poll(async () => (await workersAiConversations(accountId)).length).toBe(1);
		// Longer than it takes to ask again.
		await new Promise((resolve) => setTimeout(resolve, 4_000));
		expect(await workersAiConversations(accountId)).toHaveLength(1);
		expect(await holders(signedIn)).toMatchObject([{ bot: { id: writer } }]);

		await endTurn(signedIn, writer, "w1");
		await poll(async () => (await turnFor(signedIn, ditto, message))?.status).toBe("paused");
		await answered;
		const asked = (await workersAiConversations(accountId))[1] ?? [];
		expect(asked.find(({ role }) => role === "tool")?.text).toContain("about:blank");
		await poll(() => holders(signedIn)).toEqual([]);
	}, 240_000);

	it("is told none came free in time, goes on, and gives back the next one when its turn ends", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId: ditto, writer } = signedIn;
		await act(signedIn, writer, "w1", READ);
		await usesScreen(signedIn, "Ditto", { action: "read" });
		await replies(signedIn, "Ditto", { deltas: ["I'll do without."] });
		const asked = Date.now();
		const { body } = await post(context, workspaceId, ditto, "Look at the page");
		expect(Date.now() - asked).toBeGreaterThan(SCREEN_WAIT_SECONDS * 1000);
		expect(body).toContain("I'll do without.");
		expect(await toolResults(signedIn)).toEqual([expect.stringMatching(/no screen came free/i)]);
		expect(await holders(signedIn)).toMatchObject([{ bot: { id: writer } }]);

		await endTurn(signedIn, writer, "w1");
		await usesScreen(signedIn, "Ditto", { action: "read" });
		await replies(signedIn, "Ditto", { deltas: ["Seen."] });
		await post(context, workspaceId, ditto, "Try again");
		expect((await toolResults(signedIn)).at(-1)).toContain("about:blank");
		await poll(() => holders(signedIn)).toEqual([]);
	}, 240_000);

	it("stops waiting when the owner presses Stop, and takes no screen after", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId: ditto, writer, accountId } = signedIn;
		await act(signedIn, writer, "w1", READ);
		await usesScreen(signedIn, "Ditto", { action: "read" });
		const message = "Look at the page";
		const answered = post(context, workspaceId, ditto, message);
		await poll(async () => (await workersAiConversations(accountId)).length).toBe(1);
		await poll(async () => (await turnFor(signedIn, ditto, message))?.status).toBe("running");

		const turn = (await turnFor(signedIn, ditto, message))?.id;
		const stopped = await context.request.post(`${botPath(workspaceId, ditto)}/stop`, {
			data: { turn },
		});
		expect(stopped.status()).toBe(200);
		await answered;
		expect((await turnFor(signedIn, ditto, message))?.status).toBe("stopped");
		await endTurn(signedIn, writer, "w1");
		// Longer than it takes to ask again.
		await new Promise((resolve) => setTimeout(resolve, 4_000));
		expect(await holders(signedIn)).toEqual([]);
		expect(await workersAiConversations(accountId)).toHaveLength(1);
	}, 240_000);

	it("stops waiting when the owner cancels its task", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId: ditto, writer, accountId } = signedIn;
		await act(signedIn, ditto, "t1", READ);
		await usesScreen(signedIn, "Writer", { action: "read" });
		const assigned = await context.request.post(at(workspaceId, "/__test/orders/assign"), {
			data: {
				requester: ditto,
				order: { operation: crypto.randomUUID(), bot: "Writer", title: "Look", brief: "Look." },
				turn: { id: "turn-of-the-owner", message: "Look at the page" },
			},
		});
		const { assigned: task } = (await assigned.json()) as { assigned: { id: string } };
		await poll(async () => (await workersAiConversations(accountId)).length).toBe(1);

		const cancelled = await context.request.post(at(workspaceId, `/tasks/${task.id}/cancel`));
		expect(cancelled.status()).toBe(200);
		const statuses = async () =>
			Object.entries(await botStored(context, workspaceId, writer)).flatMap(([name, value]) =>
				name.startsWith("turn:") ? [(value as Turn).status] : [],
			);
		await poll(statuses).toEqual(["stopped"]);
		await endTurn(signedIn, ditto, "t1");
		await expect(act(signedIn, writer, "w2", READ)).resolves.toMatchObject({ url: "about:blank" });
		expect(await workersAiConversations(accountId)).toHaveLength(1);
	}, 240_000);
});

describe("the live view", () => {
	const live = (page: Page, whose: string) => page.getByRole("img", { name: `${whose}, live` });

	async function panel(context: BrowserContext) {
		const page = await context.newPage();
		const streams: string[] = [];
		page.on("websocket", (socket) => {
			const url = new URL(socket.url());
			if (url.pathname.endsWith("/computer/screen")) streams.push(url.search);
		});
		await page.goto("/?panel=computer", { waitUntil: "networkidle" });
		return { page, streams };
	}

	it("shows the screen while the bot in view or a thread's member holds it, else the shared browser", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId: ditto, writer } = signedIn;
		const created = await context.request.post(at(workspaceId, "/threads"), {
			data: { operation: crypto.randomUUID(), members: [writer], name: "Launch" },
		});
		expect(created.status()).toBe(201);
		const { page, streams } = await panel(context);
		await live(page, "The shared browser").getByText("Watching only").waitFor();
		expect(streams.at(-1)).toBe("?screen=0");

		await act(signedIn, ditto, "t1", READ);
		await live(page, "Ditto’s screen").getByText("Watching only").waitFor();
		expect(streams.at(-1)).toBe("?screen=1");

		// The Writer takes it over: Ditto's conversation leaves it, and the Writer's thread shows it.
		await endTurn(signedIn, ditto, "t1");
		await act(signedIn, writer, "w1", READ);
		await live(page, "The shared browser").waitFor();
		await page
			.getByRole("button", { name: /Launch/ })
			.first()
			.click();
		await live(page, "Writer’s screen").waitFor();
	}, 240_000);

	it("streams the second screen view-only, and no screen there isn't", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId: ditto } = signedIn;
		await act(signedIn, ditto, "t1", READ);
		const container = await containerOf(workspaceId);
		const pointer = async (...args: string[]) =>
			(await run("docker", ["exec", "-e", "DISPLAY=:1", container, "xdotool", ...args])).stdout;
		await pointer("mousemove", "100", "100");
		const page = await context.newPage();
		await page.goto(at(workspaceId, "/computer"));
		const used = async () => {
			const stored = await context.request.get(
				at(workspaceId, "/__test/computer/stored?prefix=screen:"),
			);
			return (await stored.json()) as unknown;
		};
		const before = await used();

		await expect(probeScreen(page, workspaceId, 1)).resolves.toEqual({ width: 1280, height: 800 });
		expect(await pointer("getmouselocation")).toMatch(/^x:100 y:100 /);
		expect(await used()).toEqual(before);
		await expect(probeScreen(page, workspaceId, 2)).rejects.toThrow(/closed/);
	}, 240_000);
});
