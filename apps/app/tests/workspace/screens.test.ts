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

async function team(): Promise<Owner> {
	const signedIn = await owner();
	const { accountId, context, workspaceId } = signedIn;
	await scopeWorkersAiAccount(accountId);
	onTestFinished(() => retireWorkersAiAccount(accountId));
	await useIncluded(context);
	const writer = await addSpecialist(context, workspaceId, "Writer");
	return { ...signedIn, writer };
}

async function setUp(screens?: number): Promise<Owner> {
	const signedIn = await team();
	const { context, workspaceId } = signedIn;
	if (screens) await limitTo(signedIn, screens);
	onTestFinished(() => stop(context, workspaceId));
	const started = await context.request.post(at(workspaceId, "/computer/start"), {
		timeout: 180_000,
	});
	expect(started.status(), await started.text()).toBe(200);
	return signedIn;
}

async function limitTo({ context, workspaceId }: Owner, limit: number) {
	const set = await context.request.put(at(workspaceId, "/__test/computer/screen-limit"), {
		data: { limit },
	});
	expect(set.status()).toBe(204);
}

async function synthetic({ context, workspaceId }: Owner, keptRunning = false) {
	const scripted = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
		data: { isolation: fenced(workspaceId), keptRunning },
	});
	expect(scripted.status()).toBe(204);
}

async function setUpSynthetic(screens?: number): Promise<Owner> {
	const signedIn = await team();
	const { context, workspaceId } = signedIn;
	if (screens) await limitTo(signedIn, screens);
	await synthetic(signedIn);
	await start(context, workspaceId);
	onTestFinished(() => stop(context, workspaceId));
	return signedIn;
}

async function act(
	{ context, workspaceId }: Owner,
	bot: string,
	turn: string,
	action: Record<string, unknown>,
	lastAsk = false,
) {
	const answer = await context.request.post(at(workspaceId, "/__test/computer/screen"), {
		data: { bot, turn, action, lastAsk },
		timeout: 60_000,
	});
	expect(answer.status(), await answer.text()).toBe(200);
	return (await answer.json()) as ActedOnScreen;
}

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

async function running({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/computer"));
	const status = (await response.json()) as ComputerStatus;
	return status.computer === "running" ? status : null;
}
const holders = async (signedIn: Owner) => (await running(signedIn))?.screens ?? null;
const waiting = async (signedIn: Owner) => (await running(signedIn))?.waiting ?? null;

async function serveForm({ workspaceId }: Owner) {
	const page =
		"<title>Empty</title><input style='position:fixed;inset:0;width:600px;height:300px' oninput='document.title=this.value;document.body.style.background=this.value'>";
	const server = `
import http.server, time
class Form(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/image":
            time.sleep(8)
            return self.send_error(404)
        if self.path != "/slow":
            return super().do_GET()
        self.send_response(200)
        self.send_header("content-type", "text/html")
        self.end_headers()
        self.wfile.write(b"<title>Slow</title><img src=/image>")
http.server.ThreadingHTTPServer(("127.0.0.1", 4180), Form).serve_forever()
`;
	const container = await containerOf(workspaceId);
	const shell = (script: string, ...flags: string[]) =>
		run("docker", ["exec", ...flags, "-u", "shell", container, "sh", "-c", script]);
	await shell(
		`mkdir -p /tmp/form && echo ${Buffer.from(page).toString("base64")} | base64 -d >/tmp/form/index.html && echo ${Buffer.from(server).toString("base64")} | base64 -d >/tmp/serve-form.py`,
	);
	await shell("cd /tmp/form && exec python3 /tmp/serve-form.py", "-d");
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

const usesScreen = (signedIn: Owner, bot: string, action: Record<string, unknown>) =>
	replies(signedIn, bot, { calls: [{ name: "use_screen", arguments: action }] });

async function turnFor({ context, workspaceId }: Owner, bot: string, message: string) {
	const stored = await botStored(context, workspaceId, bot);
	return Object.entries(stored)
		.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
		.find((turn) => turn.message === message);
}

async function toolResults({ accountId }: Owner) {
	const last = (await workersAiConversations(accountId)).at(-1) ?? [];
	return last.filter((said) => said.role === "tool").map((said) => said.text);
}

describe("with a limit of one screen", () => {
	it("keeps each bot's page from the other, and the shared browser from both", async () => {
		const signedIn = await setUp(1);
		const { context, workspaceId, botId: ditto, writer } = signedIn;
		const url = await serveForm(signedIn);
		const shared = async () => {
			const shown = await context.request.get(at(workspaceId, "/__test/computer/control/page"));
			return (await shown.json()) as unknown;
		};
		const before = await shared();

		await expect(act(signedIn, ditto, "t1", type("Ada"))).resolves.toEqual({
			refused: "read-first",
		});
		await expect(act(signedIn, ditto, "t1", NAVIGATE(url))).resolves.toMatchObject({ url });
		await act(signedIn, ditto, "t1", INTO_FORM);
		await act(signedIn, ditto, "t1", type("Ada"));
		expect(await holders(signedIn)).toEqual([{ screen: 1, bot: { id: ditto, name: "Ditto" } }]);

		await expect(act(signedIn, writer, "w1", type("Grace"))).resolves.toEqual({
			refused: "busy",
			detail: "Ditto is using the only one.",
		});

		await endTurn(signedIn, ditto, "t1");
		expect(await holders(signedIn)).toEqual([]);
		await act(signedIn, ditto, "t2", type(" L"));
		await expect(act(signedIn, ditto, "t2", READ)).resolves.toMatchObject({ title: "Ada L" });

		await endTurn(signedIn, ditto, "t1");
		expect(await holders(signedIn)).toHaveLength(1);
		await endTurn(signedIn, ditto, "t2");

		await expect(act(signedIn, writer, "w1", type("Grace"))).resolves.toEqual({
			refused: "read-first",
		});
		await expect(act(signedIn, writer, "w1", READ)).resolves.toMatchObject({ url: "about:blank" });
		expect(await holders(signedIn)).toEqual([
			{ screen: 1, bot: { id: writer, name: "Writer" }, after: { bot: ditto, why: "released" } },
		]);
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
		const signedIn = await setUpSynthetic(1);
		const { context, workspaceId, botId: ditto, writer } = signedIn;
		await act(signedIn, ditto, "t1", READ);
		await passMinutes(signedIn, 4);
		expect((await context.request.post(at(workspaceId, "/__test/evict"))).status()).toBe(204);
		await synthetic(signedIn, true);

		expect(await holders(signedIn)).toMatchObject([{ bot: { id: ditto } }]);
		await expect(act(signedIn, writer, "w1", READ)).resolves.toMatchObject({ refused: "busy" });
		await passMinutes(signedIn, 2);
		expect(await holders(signedIn)).toMatchObject([{ bot: { id: ditto } }]);
		await expect(act(signedIn, writer, "w1", READ)).resolves.toMatchObject({ url: "about:blank" });
		expect(await holders(signedIn)).toMatchObject([
			{ bot: { id: writer }, after: { bot: ditto, why: "idle" } },
		]);
		await expect(act(signedIn, ditto, "t1", READ)).resolves.toMatchObject({ refused: "busy" });
	});

	it("keeps a late action of the bot's earlier turn off the screen its next turn holds", async () => {
		const signedIn = await setUpSynthetic(1);
		const { botId: ditto } = signedIn;
		await act(signedIn, ditto, "t1", READ);
		await expect(act(signedIn, ditto, "t2", READ)).resolves.not.toHaveProperty("refused");

		for (const action of [INTO_FORM, NAVIGATE("https://example.com/"), READ]) {
			await expect(act(signedIn, ditto, "t1", action)).resolves.toEqual({ refused: "read-first" });
		}
		await expect(act(signedIn, ditto, "t2", INTO_FORM)).resolves.not.toHaveProperty("refused");
		await expect(
			act(signedIn, ditto, "t3", NAVIGATE("https://example.com/")),
		).resolves.not.toHaveProperty("refused");
		await expect(act(signedIn, ditto, "t1", READ)).resolves.toEqual({ refused: "read-first" });
		await expect(act(signedIn, ditto, "t3", INTO_FORM)).resolves.not.toHaveProperty("refused");
	});
});

describe("two bots on screens at once", () => {
	it("gives each its own, starts the second only when both are needed, and shows each live", async () => {
		const signedIn = await setUp();
		const { context, workspaceId, botId: ditto, writer } = signedIn;
		const url = await serveForm(signedIn);
		const started = async () => {
			const shown = await context.request.get(at(workspaceId, "/__test/computer/control/screens"));
			return ((await shown.json()) as { display: number }[]).map(({ display }) => display);
		};
		await act(signedIn, ditto, "t1", READ);
		await endTurn(signedIn, ditto, "t1");
		await act(signedIn, writer, "w1", NAVIGATE(url));
		expect(await started()).toEqual([1]);
		await act(signedIn, ditto, "t2", NAVIGATE(url));
		expect(await started()).toEqual([1, 2]);
		expect(await holders(signedIn)).toMatchObject([
			{ screen: 1, bot: { id: writer } },
			{ screen: 2, bot: { id: ditto } },
		]);

		await Promise.all([
			act(signedIn, writer, "w1", INTO_FORM),
			act(signedIn, ditto, "t2", INTO_FORM),
		]);
		await Promise.all([
			act(signedIn, writer, "w1", type("red")),
			act(signedIn, ditto, "t2", type("lime")),
		]);
		await expect(act(signedIn, writer, "w1", READ)).resolves.toMatchObject({ title: "red" });
		await expect(act(signedIn, ditto, "t2", READ)).resolves.toMatchObject({ title: "lime" });

		const page = await context.newPage();
		await page.goto("/?panel=computer", { waitUntil: "networkidle" });
		const colour = (whose: string) => async () =>
			page
				.getByRole("img", { name: `${whose}’s screen, live` })
				.locator("canvas")
				.evaluate((canvas: HTMLCanvasElement) => [
					...(canvas.getContext("2d")?.getImageData(900, 650, 1, 1).data ?? []),
				]);
		await poll(colour("Ditto")).toEqual([0, 255, 0, 255]);
		await page
			.getByRole("button", { name: /Writer/ })
			.first()
			.click();
		await poll(colour("Writer")).toEqual([255, 0, 0, 255]);

		let slow = true;
		const loading = act(signedIn, writer, "w1", NAVIGATE(`${url}slow`)).finally(() => {
			slow = false;
		});
		await poll(async () => {
			const shown = await context.request.get(
				at(workspaceId, "/__test/computer/control/page?screen=1"),
			);
			return ((await shown.json()) as { title?: string }).title;
		}).toBe("Slow");
		await expect(act(signedIn, ditto, "t2", READ)).resolves.toMatchObject({ title: "lime" });
		expect(slow).toBe(true);
		await loading;

		const stranger = await owner();
		const theirs = await stranger.context.newPage();
		await theirs.goto("/", { waitUntil: "networkidle" });
		for (const screen of [1, 2]) {
			await expect(probeScreen(page, workspaceId, screen)).resolves.toMatchObject({ width: 1280 });
			await expect(probeScreen(theirs, workspaceId, screen)).rejects.toThrow(/closed/);
		}
	}, 300_000);

	it("gives two bots that ask at the same moment one each", async () => {
		const signedIn = await setUpSynthetic();
		const { botId: ditto, writer } = signedIn;
		await Promise.all([act(signedIn, ditto, "t1", READ), act(signedIn, writer, "w1", READ)]);
		const held = (await holders(signedIn)) ?? [];
		expect(held.map(({ screen }) => screen)).toEqual([1, 2]);
		expect(new Set(held.map(({ bot }) => bot.id))).toEqual(new Set([ditto, writer]));
	}, 60_000);

	it("has a third wait, named with the bots it waits for, and get the first that comes free", async () => {
		const signedIn = await setUpSynthetic();
		const { context, workspaceId, botId: ditto, writer } = signedIn;
		const analyst = await addSpecialist(context, workspaceId, "Analyst");
		await act(signedIn, ditto, "t1", READ);
		await act(signedIn, writer, "w1", READ);
		await usesScreen(signedIn, "Analyst", { action: "read" });
		await replies(signedIn, "Analyst", { deltas: ["Seen."] });
		const answered = post(context, workspaceId, analyst, "Look at the page");
		await poll(() => waiting(signedIn)).toEqual([
			{
				bot: { id: analyst, name: "Analyst" },
				holders: [
					{ id: ditto, name: "Ditto" },
					{ id: writer, name: "Writer" },
				],
				waited: expect.any(Number),
				gaveUp: false,
			},
		]);
		await endTurn(signedIn, writer, "w1");
		expect((await answered).body).toContain("Seen.");
		expect(await toolResults(signedIn)).toEqual([expect.stringContaining("about:blank")]);
		expect(await waiting(signedIn)).toEqual([]);
		await poll(() => holders(signedIn)).toMatchObject([{ screen: 1, bot: { id: ditto } }]);
	}, 120_000);
});

describe("a bot waiting for the screen", () => {
	it("gets it once it's free, without asking its model, and gives it back when its turn pauses", async () => {
		const signedIn = await setUp(1);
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
		const signedIn = await setUp(1);
		const { context, workspaceId, botId: ditto, writer } = signedIn;
		await act(signedIn, writer, "w1", READ);
		await usesScreen(signedIn, "Ditto", { action: "read" });
		await replies(signedIn, "Ditto", { deltas: ["I'll do without."] });
		const asked = Date.now();
		const { body } = await post(context, workspaceId, ditto, "Look at the page");
		expect(Date.now() - asked).toBeGreaterThan(SCREEN_WAIT_SECONDS * 1000);
		expect(body).toContain("I'll do without.");
		expect(await toolResults(signedIn)).toEqual([expect.stringMatching(/no screen came free/i)]);
		expect(await waiting(signedIn)).toMatchObject([{ bot: { id: ditto }, gaveUp: true }]);
		expect(await holders(signedIn)).toMatchObject([{ bot: { id: writer } }]);

		await endTurn(signedIn, writer, "w1");
		await usesScreen(signedIn, "Ditto", { action: "read" });
		await replies(signedIn, "Ditto", { deltas: ["Seen."] });
		await post(context, workspaceId, ditto, "Try again");
		expect((await toolResults(signedIn)).at(-1)).toContain("about:blank");
		await poll(() => holders(signedIn)).toEqual([]);
	}, 240_000);

	it("stops waiting when the owner presses Stop, and takes no screen after", async () => {
		const signedIn = await setUp(1);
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
		await poll(() => waiting(signedIn)).toEqual([]);
		await endTurn(signedIn, writer, "w1");
		await new Promise((resolve) => setTimeout(resolve, 4_000));
		expect(await holders(signedIn)).toEqual([]);
		expect(await workersAiConversations(accountId)).toHaveLength(1);
	}, 240_000);

	it("stops waiting when the owner cancels its task", async () => {
		const signedIn = await setUp(1);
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
		await live(page, "The shared browser").waitFor();
		await page.getByText("Shared browser · watching only").waitFor();
		expect(streams.at(-1)).toBe("?screen=0");

		await act(signedIn, ditto, "t1", READ);
		await live(page, "Ditto’s screen").waitFor();
		await page.getByText("Ditto’s screen · watching only").waitFor();
		expect(streams.at(-1)).toBe("?screen=1");

		await endTurn(signedIn, ditto, "t1");
		await live(page, "The shared browser").waitFor();
		await act(signedIn, writer, "w1", READ);
		await live(page, "The shared browser").waitFor();
		await page
			.getByRole("button", { name: /Launch/ })
			.first()
			.click();
		await live(page, "Writer’s screen").waitFor();
	}, 240_000);

	it("leaves a screen that went to another bot, and follows it only when asked", async () => {
		const signedIn = await setUpSynthetic(1);
		const { context, botId: ditto, writer } = signedIn;
		await act(signedIn, ditto, "t1", READ);
		const { page } = await panel(context);
		await live(page, "Ditto’s screen").waitFor();
		await passMinutes(signedIn, 6);
		await act(signedIn, writer, "w1", READ);
		const said = page.getByRole("status");
		await said.getByText("Writer has this screen now").waitFor();
		await said.getByText("Ditto hadn’t used it for 5 minutes.").waitFor();
		await live(page, "Ditto’s screen").waitFor({ state: "detached" });
		await page.getByRole("button", { name: "Watch Writer" }).click();
		await live(page, "Writer’s screen").waitFor();
		await expect.poll(() => said.getByText("Writer has this screen now").count()).toBe(0);
	}, 120_000);

	it("says whom a waiting bot waits for, until it gets a screen or goes on without", async () => {
		const signedIn = await setUpSynthetic();
		const { context, workspaceId, botId: ditto, writer } = signedIn;
		const analyst = await addSpecialist(context, workspaceId, "Analyst");
		await act(signedIn, writer, "w1", READ);
		await act(signedIn, analyst, "a1", READ);
		const { page } = await panel(context);
		await live(page, "The shared browser").waitFor();
		const said = page.getByRole("status");
		const waits = said.getByText("Ditto is waiting for a screen");

		await act(signedIn, ditto, "t1", READ);
		await waits.waitFor();
		await said.getByText("Writer and Analyst are using them all.").waitFor();
		await act(signedIn, ditto, "t1", READ, true);
		await said.getByText("Ditto carried on without one.").waitFor();
		await page.getByRole("button", { name: "Shared browser" }).click();
		await live(page, "The shared browser").waitFor();

		await act(signedIn, ditto, "t2", READ);
		await waits.waitFor();
		await endTurn(signedIn, analyst, "a1");
		await act(signedIn, ditto, "t2", READ);
		await live(page, "Ditto’s screen").waitFor();
		await expect.poll(() => waits.count()).toBe(0);
	}, 120_000);

	it("lets the owner pick among a thread's members on screens or waiting, and stays with that bot", async () => {
		const signedIn = await setUpSynthetic();
		const { context, workspaceId, botId: ditto, writer } = signedIn;
		const analyst = await addSpecialist(context, workspaceId, "Analyst");
		const created = await context.request.post(at(workspaceId, "/threads"), {
			data: { operation: crypto.randomUUID(), members: [writer, analyst], name: "Launch" },
		});
		expect(created.status()).toBe(201);
		await act(signedIn, ditto, "t1", READ);
		await act(signedIn, analyst, "a1", READ);
		const { page } = await panel(context);
		await page
			.getByRole("button", { name: /Launch/ })
			.first()
			.click();
		await live(page, "Analyst’s screen").waitFor();
		const dock = page.getByRole("group", { name: "Whose screen" });
		expect(await dock.count()).toBe(0);

		await act(signedIn, writer, "w1", READ);
		await dock.getByRole("button", { name: "Writer, waiting for a screen" }).click();
		const said = page.getByRole("status");
		await said.getByText("Ditto and Analyst are using them all.").waitFor();

		await endTurn(signedIn, ditto, "t1");
		await act(signedIn, writer, "w1", READ);
		await live(page, "Writer’s screen").waitFor();
		await dock.getByRole("button", { name: "Analyst’s screen" }).click();
		await live(page, "Analyst’s screen").waitFor();
	}, 120_000);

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
		await expect(probeScreen(page, workspaceId, 3)).rejects.toThrow(/closed/);
	}, 240_000);
});

describe("the owner's power switch", () => {
	const power = (page: Page) => page.getByRole("switch", { name: "Shared computer" });
	const computer = async ({ context, workspaceId }: Owner) =>
		(await (await context.request.get(at(workspaceId, "/computer"))).json()) as ComputerStatus;
	const openPanel = async ({ context }: Owner) => {
		const page = await context.newPage();
		await page.goto("/?panel=computer", { waitUntil: "networkidle" });
		return page;
	};

	it("starts nothing by being open, turns the computer on and off, and follows a bot's start", async () => {
		const signedIn = await team();
		await synthetic(signedIn);
		onTestFinished(() => stop(signedIn.context, signedIn.workspaceId));
		const page = await openPanel(signedIn);
		await page.getByText("Stopped", { exact: true }).waitFor();
		expect(await power(page).isChecked()).toBe(false);
		expect(await computer(signedIn)).toMatchObject({ computer: "stopped" });

		await power(page).click();
		await page.getByText("Running", { exact: true }).waitFor();
		expect(await power(page).isChecked()).toBe(true);
		expect(await computer(signedIn)).toMatchObject({ computer: "running" });

		await power(page).click();
		await page.getByText("Stopped", { exact: true }).waitFor();
		expect(await computer(signedIn)).toMatchObject({ computer: "stopped" });

		await act(signedIn, signedIn.botId, "t1", READ);
		await page.getByText("Running", { exact: true }).waitFor();
		expect(await power(page).isChecked()).toBe(true);
	});

	it.each([
		{ on: "desktop", viewport: { width: 1280, height: 800 } },
		{ on: "a phone", viewport: { width: 320, height: 700 } },
	])("asks before it cuts a bot's work short on $on", async ({ viewport }) => {
		const signedIn = await setUpSynthetic();
		await act(signedIn, signedIn.botId, "t1", READ);
		const page = await openPanel(signedIn);
		await page.setViewportSize(viewport);
		await power(page).click();
		const asks = page.getByRole("dialog", { name: "Stop the computer?" });
		await asks.getByText("A bot is using it.").waitFor();
		expect(await computer(signedIn)).toMatchObject({ computer: "running" });

		await asks.getByRole("button", { name: "Keep it running" }).click();
		await asks.waitFor({ state: "hidden" });
		expect(await power(page).isChecked()).toBe(true);
		expect(await computer(signedIn)).toMatchObject({ computer: "running" });

		await power(page).click();
		await asks.getByRole("button", { name: "Stop computer" }).click();
		await page.getByText("Stopped", { exact: true }).waitFor();
		expect(await computer(signedIn)).toMatchObject({ computer: "stopped" });
	});

	it("asks before it deletes files that can't be backed up", async () => {
		const signedIn = await team();
		const { context, workspaceId, botId } = signedIn;
		await synthetic(signedIn);
		onTestFinished(() => stop(context, workspaceId));
		await start(context, workspaceId);
		const scripted = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
			data: {
				isolation: fenced(workspaceId),
				workingFiles: { [botId]: "draft" },
				failsRestores: { [botId]: 100 },
			},
		});
		expect(scripted.status(), await scripted.text()).toBe(204);
		await stop(context, workspaceId);
		await start(context, workspaceId);
		const page = await openPanel(signedIn);
		await power(page).click();
		const asks = page.getByRole("dialog", { name: "Stop the computer?" });
		await asks.getByText("aren’t backed up").waitFor();
		expect(await asks.getByText("A bot is using it.").count()).toBe(0);
		await asks.getByRole("button", { name: "Stop computer" }).click();
		await page.getByText("Stopped", { exact: true }).waitFor();
	});

	it("asks before it stops when the backup fails", async () => {
		const signedIn = await setUpSynthetic();
		const { context, workspaceId, botId } = signedIn;
		const scripted = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
			data: {
				isolation: fenced(workspaceId),
				workingFiles: { [botId]: "plan 2" },
				failsBackups: [botId],
			},
		});
		expect(scripted.status()).toBe(204);
		const page = await openPanel(signedIn);
		await power(page).click();
		const asks = page.getByRole("dialog", { name: "Stop the computer?" });
		await asks.getByText("aren’t backed up").waitFor();
		expect(await computer(signedIn)).toMatchObject({ computer: "running" });
	});

	it("takes no other action while a retry runs, even if the failed one was slow to settle", async () => {
		const signedIn = await team();
		const { context, workspaceId } = signedIn;
		await synthetic(signedIn);
		onTestFinished(() => stop(context, workspaceId));
		const page = await openPanel(signedIn);
		let release = () => {};
		const released = new Promise<void>((resolve) => (release = resolve));
		let starts = 0;
		await page.route(at(workspaceId, "/computer/start"), async (route) => {
			if (++starts === 1) return route.fulfill({ status: 502, json: { error: "No instance" } });
			await released;
			return route.continue();
		});
		await page.route(at(workspaceId, "/computer"), async (route) => {
			await new Promise((resolve) => setTimeout(resolve, 1_000));
			await route.continue();
		});
		await power(page).click();
		await page.getByRole("button", { name: "Try again" }).click();
		await expect.poll(() => starts).toBe(2);
		await page.waitForTimeout(1_500);
		expect(await page.getByText("Starting…", { exact: true }).isVisible()).toBe(true);
		expect(await power(page).getAttribute("aria-disabled")).toBe("true");
		release();
		await page.getByText("Running", { exact: true }).waitFor();
	});

	it("says a start it didn't make is starting until the files are back", async () => {
		const signedIn = await team();
		const { context, workspaceId, botId } = signedIn;
		const script = async (data: Record<string, unknown>) => {
			const scripted = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
				data: { isolation: fenced(workspaceId), ...data },
			});
			expect(scripted.status(), await scripted.text()).toBe(204);
		};
		await script({});
		onTestFinished(() => stop(context, workspaceId));
		await start(context, workspaceId);
		await script({ workingFiles: { [botId]: "draft" }, holdsRestores: true });
		await stop(context, workspaceId);
		const starting = start(context, workspaceId);
		await poll(() => computer(signedIn)).toMatchObject({ computer: "running", starting: true });
		const page = await openPanel(signedIn);
		await page.getByText("Starting…", { exact: true }).waitFor();
		expect(await power(page).getAttribute("aria-disabled")).toBe("true");

		await script({});
		await starting;
		await page.getByText("Running", { exact: true }).waitFor();
		expect(await power(page).getAttribute("aria-disabled")).toBeNull();
	});

	it("asks when a bot starts work while the files are being backed up", async () => {
		const signedIn = await setUpSynthetic();
		const { context, workspaceId, botId } = signedIn;
		const hold = async (holdsBackups: boolean) => {
			const scripted = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
				data: { isolation: fenced(workspaceId), holdsBackups },
			});
			expect(scripted.status()).toBe(204);
		};
		const page = await openPanel(signedIn);
		await hold(true);
		await power(page).click();
		await page.getByText("Stopping…", { exact: true }).waitFor();
		await act(signedIn, botId, "t1", READ);
		await hold(false);
		const asks = page.getByRole("dialog", { name: "Stop the computer?" });
		await asks.getByText("A bot is using it.").waitFor();
		expect(await computer(signedIn)).toMatchObject({ computer: "running" });
	});

	it("goes back and offers a retry when the computer doesn't start", async () => {
		const signedIn = await team();
		await synthetic(signedIn);
		onTestFinished(() => stop(signedIn.context, signedIn.workspaceId));
		const page = await openPanel(signedIn);
		await page.route(
			at(signedIn.workspaceId, "/computer/start"),
			(route) => route.fulfill({ status: 502, json: { error: "No instance" } }),
			{ times: 1 },
		);
		await power(page).click();
		await page.getByText("Couldn’t start the computer").waitFor();
		await page.getByText("Stopped", { exact: true }).waitFor();
		expect(await power(page).isChecked()).toBe(false);

		await page.getByRole("button", { name: "Try again" }).click();
		await page.getByText("Running", { exact: true }).waitFor();
	});
});
