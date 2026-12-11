// The shared computer runs the feasibility image under local Docker, which withholds NET_ADMIN,
// so the fence never applies here. The filter still decides every request Chrome makes, and
// that is what these tests read. Proving the fence is left to the deployed stage (#47).
import { execFile } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import type { BrowserContext, Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import {
	COMPUTER_CHECKPOINT_SECONDS,
	COMPUTER_IDLE_SECONDS,
	COMPUTER_LIFETIME_SECONDS,
} from "../auth/setup.ts";
import { continueWithGitHub, gitHubUser, keepSignedIn, newVisitor, open } from "../auth/visitor.ts";
import { messages, owner as modelOwner, post, streamedReply } from "../models/owner.ts";
import {
	replyToNextWorkersAiTurn,
	useIncluded,
	workersAiConversations,
} from "../models/workers-ai.ts";
import {
	holdInput,
	inputClosed,
	keepWatching,
	settledScreen,
	takeOverInput,
	typeAddress,
	watchScreen,
} from "./screen.ts";

const run = promisify(execFile);

interface ScreenHold {
	generation: number;
	holder: "bot" | "owner";
	ready: boolean;
}

interface ComputerStatus {
	computer: "stopped" | "running";
	starting?: true;
	screen: ScreenHold & { input?: "unopened" | "open" | "disconnected" | "restarted" };
	policy?: { workspaceId: string; hosts: string[]; everySite: boolean } | null;
	deadline?: string | null;
	isolation?: { checkedAt: string; policy: boolean; fence: boolean } | null;
	siteSessions: { savedAt: string; sites: string[] } | null;
	files: { savedAt: string; bytes: number } | null;
}

interface Decision {
	workspace: string;
	host: string;
	decision: "allow" | "deny";
	method: string;
	screen: number | "load";
}

/** A visitor signed in with GitHub who has opened their personal workspace. */
async function owner(user = gitHubUser()) {
	const visitor = await newVisitor();
	await continueWithGitHub(visitor.page, user);
	keepSignedIn(visitor.context);
	const opened = await visitor.context.request.post("/api/workspaces/open");
	expect(opened.status()).toBe(200);
	const body = (await opened.json()) as {
		workspaceId: string;
		chiefOfStaff: unknown;
		computer: string;
	};
	return { ...visitor, ...body, user };
}

const at = (workspaceId: string, path: string) => `/api/workspaces/${workspaceId}${path}`;

async function start(
	context: BrowserContext,
	workspaceId: string,
	headers: Record<string, string> = {},
) {
	const response = await context.request.post(at(workspaceId, "/computer/start"), {
		headers,
		timeout: 180_000,
	});
	expect(response.status(), await response.text()).toBe(200);
	return (await response.json()) as ComputerStatus & { reused: boolean };
}

async function stop(context: BrowserContext, workspaceId: string) {
	const response = await context.request.post(at(workspaceId, "/computer/stop"));
	expect(response.status()).toBe(200);
	return (await response.json()) as ComputerStatus;
}

async function status(context: BrowserContext, workspaceId: string) {
	const response = await context.request.get(at(workspaceId, "/computer"));
	expect(response.status()).toBe(200);
	return (await response.json()) as ComputerStatus;
}

async function replaceHosts(context: BrowserContext, workspaceId: string, hosts: string[]) {
	const response = await context.request.put(at(workspaceId, "/hosts"), { data: { hosts } });
	expect(response.status(), await response.text()).toBe(200);
	return ((await response.json()) as { hosts: string[] }).hosts;
}

/** Asks the owner's running computer to load `https://<host>/` through its filter. */
async function reach(context: BrowserContext, workspaceId: string, host: unknown) {
	const response = await context.request.post(at(workspaceId, "/computer/reach"), {
		data: { host },
		timeout: 60_000,
	});
	return { status: response.status(), body: (await response.json()) as unknown };
}

/** Test stage only: a request to the running instance's control port, which counts as use. */
function control(context: BrowserContext, workspaceId: string, path: string, method = "GET") {
	return context.request.fetch(at(workspaceId, `/__test/computer/control${path}`), { method });
}

/**
 * The page the screen's browser shows now, as its DevTools report it. A computer just started may
 * not have its browser up yet, so a 503 is asked again for up to a minute.
 */
async function onScreen(context: BrowserContext, workspaceId: string) {
	let response = await control(context, workspaceId, "/page");
	for (const until = Date.now() + 60_000; response.status() === 503 && Date.now() < until;) {
		await sleep(1000);
		response = await control(context, workspaceId, "/page");
	}
	expect(response.status(), await response.text()).toBe(200);
	return (await response.json()) as { url: string; title: string };
}

/** Has the bot's next model reply call `use_screen` with `action`. */
function useScreen(action: Record<string, unknown>) {
	return replyToNextWorkersAiTurn({ calls: [{ name: "use_screen", arguments: action }] });
}

/** What the tools answered the model, in order, in the account's last request. */
async function toolResults(accountId: string) {
	const last = (await workersAiConversations(accountId)).at(-1) ?? [];
	return last.filter((said) => said.role === "tool").map((said) => said.text);
}

/**
 * Dark pixels on the live view the bot panel draws, scaled down as the owner sees it; -1 until it
 * draws one.
 */
function panelDarkPixels(page: Page) {
	return page
		.getByRole("img", { name: "Ditto’s screen, live" })
		.evaluate((screen) => {
			const canvas = screen.querySelector("canvas");
			const context = canvas?.getContext("2d");
			if (!canvas || !context || canvas.width === 0) return -1;
			const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
			let dark = 0;
			let drawn = 0;
			for (let at = 0; at < data.length; at += 4) {
				// Transparent pixels are canvas the stream hasn't drawn on yet.
				if ((data[at + 3] ?? 0) === 0) continue;
				drawn++;
				if ((data[at] ?? 255) < 128 && (data[at + 1] ?? 255) < 128 && (data[at + 2] ?? 255) < 128) {
					dark++;
				}
			}
			return drawn === 0 ? -1 : dark;
		})
		.catch(() => -1);
}

/** Reads the running filter's actual decisions, in order. */
async function decisions(context: BrowserContext, workspaceId: string): Promise<Decision[]> {
	const response = await control(context, workspaceId, "/decisions");
	expect(response.status()).toBe(200);
	return (await response.text())
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line) as Decision);
}

/** Opens `url` on another screen of the instance and returns the filter's decision for its host. */
async function visit(context: BrowserContext, workspaceId: string, url: string) {
	const host = new URL(url).hostname;
	const opened = await control(
		context,
		workspaceId,
		`/screens?url=${encodeURIComponent(url)}`,
		"POST",
	);
	expect(opened.status()).toBe(200);
	const deadline = Date.now() + 60_000;
	while (Date.now() < deadline) {
		const decided = (await decisions(context, workspaceId)).find(
			(decision) => decision.host === host,
		);
		if (decided) return decided;
		await sleep(500);
	}
	throw new Error(`The filter never decided ${host}`);
}

/** The owner takes over the running computer's screen; answers once it is ready for them. */
async function takeOver(context: BrowserContext, workspaceId: string) {
	const response = await context.request.post(at(workspaceId, "/computer/take-over"), {
		timeout: 180_000,
	});
	expect(response.status(), await response.text()).toBe(200);
	return (await response.json()) as ScreenHold;
}

async function handBack(context: BrowserContext, workspaceId: string, generation: number) {
	const response = await context.request.post(at(workspaceId, "/computer/hand-back"), {
		data: { generation },
		timeout: 60_000,
	});
	return { status: response.status(), body: (await response.json()) as unknown };
}

/** The local Docker container running `workspaceId`'s computer, found by the workspace it names. */
async function containerOf(workspaceId: string) {
	const { stdout } = await run("docker", ["ps", "-q"]);
	for (const id of stdout.split("\n").filter(Boolean)) {
		const env = await run("docker", [
			"inspect",
			"--format",
			"{{range .Config.Env}}{{println .}}{{end}}",
			id,
		]).catch(() => ({ stdout: "" }));
		if (env.stdout.split("\n").includes(`WORKSPACE_ID=${workspaceId}`)) return id;
	}
	throw new Error(`No container runs ${workspaceId}`);
}

/** Runs `script` in `container` as the user bots' shell commands run as, answering its output. */
async function asShell(container: string, script: string) {
	const { stdout } = await run("docker", ["exec", "-u", "shell", container, "sh", "-c", script]);
	return stdout;
}

/**
 * Starts what another bot's shell command could leave running on the computer: a process of the
 * shell user that looks at the screen five times a second, counting each look it got.
 */
async function startShellWatcher(container: string) {
	const looks =
		"while :; do xdotool getmouselocation >/dev/null && echo >>/tmp/looks; sleep 0.2; done";
	await run("docker", [
		"exec",
		"-d",
		"-u",
		"shell",
		"-e",
		"DISPLAY=:0",
		container,
		"sh",
		"-c",
		looks,
	]);
}

/** How many times the shell user's watcher has looked at the screen. */
async function shellLooks(container: string) {
	const { stdout } = await run("docker", [
		"exec",
		container,
		"sh",
		"-c",
		"cat /tmp/looks 2>/dev/null | wc -l",
	]);
	return Number(stdout.trim());
}

/** Polls the status, which never touches the instance, until it reports stopped. */
async function stoppedWithin(context: BrowserContext, workspaceId: string, seconds: number) {
	const deadline = Date.now() + seconds * 1000;
	while (Date.now() < deadline) {
		if ((await status(context, workspaceId)).computer === "stopped") return Date.now();
		await sleep(1000);
	}
	throw new Error(`Still running after ${seconds} s`);
}

/** How often the bot panel reads the computer's status. */
const STATUS_POLL_SECONDS = 5;

/**
 * A reach the filter let through: an allow, and whatever the live site answered, since its own
 * status (a 502 when it is down) isn't the filter's.
 */
const LET_THROUGH = { decision: "allow", status: expect.any(Number) };

describe("the shared computer", () => {
	it("stays stopped on open, runs on an explicit start, and reuses the instance on a second start", async () => {
		const { context, workspaceId, computer } = await owner();
		expect(computer).toBe("stopped");
		await expect(status(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });

		try {
			await expect(start(context, workspaceId)).resolves.toMatchObject({
				computer: "running",
				reused: false,
			});
			await expect(status(context, workspaceId)).resolves.toMatchObject({ computer: "running" });
			await expect(start(context, workspaceId)).resolves.toMatchObject({
				computer: "running",
				reused: true,
			});
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("sets and reads its main screen's cookies for the Workspace object, which an unverified computer never keeps past its disk", async () => {
		const { context, workspaceId } = await owner();
		const cookies = at(workspaceId, "/__test/computer/cookies");
		const read = async () => {
			const response = await context.request.get(cookies);
			expect(response.status(), await response.text()).toBe(200);
			return (await response.json()) as { name: string; value: string; domain: string }[];
		};
		const sid = {
			name: "sid",
			value: "signed-in-6620",
			domain: ".example.com",
			path: "/",
			secure: true,
			httpOnly: true,
			expires: Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60,
		};
		try {
			await start(context, workspaceId);
			const set = await context.request.put(cookies, { data: [sid] });
			expect(set.status(), await set.text()).toBe(204);
			await expect(read()).resolves.toContainEqual(
				expect.objectContaining({ name: "sid", value: "signed-in-6620", domain: ".example.com" }),
			);

			// Local Docker never passes the fence, so nothing is restored or saved: the cookie goes
			// with the instance's disk.
			await expect(stop(context, workspaceId)).resolves.toMatchObject({ siteSessions: null });
			await start(context, workspaceId);
			const after = await read();
			expect(after.some((cookie) => cookie.name === "sid")).toBe(false);
		} finally {
			await stop(context, workspaceId);
		}
	}, 420_000);

	it("brings its working files back byte for byte on the next start's fresh disk, apart from site sessions", async () => {
		const { context, workspaceId } = await owner();
		try {
			await start(context, workspaceId);
			const first = await containerOf(workspaceId);
			const files = "/work/bot-files/notes.txt /work/bot-files/blob /home/shell/.kept";
			await asShell(
				first,
				"mkdir -p /work/bot-files && printf 'draft 6620\\n' >/work/bot-files/notes.txt" +
					" && head -c 300000 /dev/urandom >/work/bot-files/blob && echo kept >/home/shell/.kept",
			);
			const written = await asShell(first, `sha256sum ${files}`);

			// An orderly stop backs them up; the site sessions, never verified here, stay unkept.
			const stopped = await stop(context, workspaceId);
			expect(stopped).toMatchObject({ siteSessions: null, files: { bytes: expect.any(Number) } });
			expect(stopped.files?.bytes).toBeGreaterThan(300_000);
			// The backup is the owner's file in R2, and no one else's.
			const backup = at(workspaceId, "/files/home/backup.tar.gz");
			const kept = await context.request.get(backup);
			expect(kept.status()).toBe(200);
			expect(kept.headers()["content-type"]).toBe("application/gzip");
			expect((await kept.body()).length).toBe(stopped.files?.bytes);
			const stranger = await owner();
			expect((await stranger.context.request.get(backup)).status()).toBe(404);

			await start(context, workspaceId);
			const second = await containerOf(workspaceId);
			expect(second).not.toBe(first);
			await expect(asShell(second, `sha256sum ${files}`)).resolves.toBe(written);
			await expect(asShell(second, "cat /work/bot-files/notes.txt")).resolves.toBe("draft 6620\n");
			await expect(status(context, workspaceId)).resolves.toMatchObject({ siteSessions: null });
		} finally {
			await stop(context, workspaceId);
		}
	}, 420_000);

	it("keeps a write cut off by an abrupt loss up to its last checkpoint, and no further back", async () => {
		const { context, workspaceId } = await owner();
		try {
			const started = Date.now();
			await start(context, workspaceId);
			const lost = await containerOf(workspaceId);
			// A bot's command still writing: a numbered line with the time, ten times a second.
			await run("docker", [
				"exec",
				"-d",
				"-u",
				"shell",
				lost,
				"sh",
				"-c",
				"mkdir -p /work/bot-writer && i=0 && while :; do i=$((i+1));" +
					' echo "$i $(date +%s%3N)" >>/work/bot-writer/log; sleep 0.1; done',
			]);
			// Past two checkpoints, so the write has been backed up while it ran.
			await sleep((2 * COMPUTER_CHECKPOINT_SECONDS + 5) * 1000);
			const checkpoint = (await status(context, workspaceId)).files;
			expect(checkpoint).not.toBeNull();
			expect(Date.parse(checkpoint?.savedAt ?? "")).toBeGreaterThan(started);

			// The object and its instance go together, with nothing saved on the way.
			const lastWritten = (await asShell(lost, "tail -n 1 /work/bot-writer/log")).trim();
			await context.request.post(at(workspaceId, "/__test/evict"));
			await run("docker", ["kill", lost]);
			await stoppedWithin(context, workspaceId, 60);
			const savedAt = Date.parse((await status(context, workspaceId)).files?.savedAt ?? "");

			await start(context, workspaceId);
			const recovered = await asShell(await containerOf(workspaceId), "cat /work/bot-writer/log");
			// Every line up to the cut, in order, and at most the last one half written.
			const lines = recovered.split("\n").filter(Boolean);
			const whole = lines.filter((line) => /^\d+ \d{13}$/.test(line));
			expect(whole.length).toBeGreaterThan(0);
			expect(lines.length - whole.length).toBeLessThanOrEqual(1);
			expect(whole.map((line) => Number(line.split(" ")[0]))).toEqual(
				whole.map((_, index) => index + 1),
			);
			const timeOf = (line: string) => Number(line.split(" ")[1]);
			const lastKept = timeOf(whole.at(-1) ?? "");
			// Nothing written before the last checkpoint read the files is lost.
			expect(lastKept).toBeGreaterThanOrEqual(savedAt - 200);
			const window = timeOf(lastWritten) - lastKept;
			console.log(
				`#90 checkpoint loss window: ${window} ms lost of a write, checkpoints every ${COMPUTER_CHECKPOINT_SECONDS} s`,
			);
			expect(window).toBeLessThanOrEqual((COMPUTER_CHECKPOINT_SECONDS + 5) * 1000);
		} finally {
			await stop(context, workspaceId);
		}
	}, 420_000);

	it("starts under the server-resolved workspace ID with an empty list, so every host is denied", async () => {
		const { context, workspaceId } = await owner();
		await expect(
			context.request.get(at(workspaceId, "/hosts")).then((r) => r.json()),
		).resolves.toEqual({ hosts: [], everySite: false });

		try {
			const started = await start(context, workspaceId, {
				"x-ditto-workspace-id": "ws-forged-by-the-client",
			});
			expect(started.policy).toEqual({ workspaceId, hosts: [], everySite: false });

			const isolation = (await (await control(context, workspaceId, "/isolation")).json()) as {
				workspace: string;
			};
			expect(isolation.workspace).toBe(workspaceId);
			await expect(visit(context, workspaceId, "https://example.com/")).resolves.toMatchObject({
				workspace: workspaceId,
				decision: "deny",
			});
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("enforces a replaced list from the next start without a rebuild, and keeps its state across a stop", async () => {
		const { context, workspaceId, chiefOfStaff } = await owner();
		await expect(
			replaceHosts(context, workspaceId, ["Example.com", "example.com"]),
		).resolves.toEqual(["example.com"]);
		const refused = await context.request.put(at(workspaceId, "/hosts"), {
			data: { hosts: ["*.example.com"] },
		});
		expect(refused.status()).toBe(400);

		try {
			const started = await start(context, workspaceId);
			expect(started.policy).toEqual({ workspaceId, hosts: ["example.com"], everySite: false });
			// The image reports this workspace and its list, but local Docker leaves it unfenced.
			expect(started).toMatchObject({
				isolation: { policy: true, fence: false },
				privateSessions: { available: false, reason: "fence-absent" },
			});
			await expect(visit(context, workspaceId, "https://example.com/")).resolves.toMatchObject({
				decision: "allow",
			});
			await expect(visit(context, workspaceId, "https://example.org/")).resolves.toMatchObject({
				decision: "deny",
			});
		} finally {
			await expect(stop(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });
		}

		await expect(status(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });
		expect((await control(context, workspaceId, "/isolation")).status()).toBe(409);
		await expect(
			context.request.get(at(workspaceId, "/hosts")).then((r) => r.json()),
		).resolves.toEqual({ hosts: ["example.com"], everySite: false });
		const reopened = await context.request.post("/api/workspaces/open");
		await expect(reopened.json()).resolves.toMatchObject({ chiefOfStaff, computer: "stopped" });
	}, 240_000);

	it("reaches a host for its owner and reports the filter's decision, leaving the list alone", async () => {
		const { context, workspaceId } = await owner();
		await replaceHosts(context, workspaceId, ["example.com"]);
		try {
			await start(context, workspaceId);

			await expect(reach(context, workspaceId, "example.com")).resolves.toMatchObject({
				status: 200,
				body: { host: "example.com", ...LET_THROUGH },
			});
			await expect(reach(context, workspaceId, "example.org")).resolves.toMatchObject({
				status: 200,
				body: { host: "example.org", decision: "deny" },
			});
			await expect(
				context.request.get(at(workspaceId, "/hosts")).then((r) => r.json()),
			).resolves.toEqual({ hosts: ["example.com"], everySite: false });
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	// example.com is the host reached: example.org and example.net answer this client with a 403.
	it("reaches an added site and is denied a removed one without a restart", async () => {
		const { context, workspaceId } = await owner();
		await replaceHosts(context, workspaceId, ["example.org"]);
		try {
			const started = await start(context, workspaceId);
			await expect(reach(context, workspaceId, "example.com")).resolves.toMatchObject({
				body: { decision: "deny" },
			});

			await replaceHosts(context, workspaceId, ["example.org", "example.com"]);
			const added = await status(context, workspaceId);
			// The same instance, re-checked: its deadline stands and its filter confirmed the list.
			expect(added).toMatchObject({
				deadline: started.deadline,
				policy: { hosts: ["example.org", "example.com"], everySite: false },
				isolation: { policy: true, fence: false },
			});
			expect(Date.parse(added.isolation?.checkedAt ?? "")).toBeGreaterThan(
				Date.parse(started.isolation?.checkedAt ?? ""),
			);
			await expect(reach(context, workspaceId, "example.com")).resolves.toMatchObject({
				body: LET_THROUGH,
			});

			await replaceHosts(context, workspaceId, ["example.org"]);
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				deadline: started.deadline,
				policy: { hosts: ["example.org"] },
				isolation: { policy: true },
			});
			await expect(reach(context, workspaceId, "example.com")).resolves.toMatchObject({
				body: { decision: "deny" },
			});
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("reaches any site while every site is allowed, and only the list once it comes back", async () => {
		const { context, workspaceId } = await owner();
		await replaceHosts(context, workspaceId, ["example.org"]);
		const everySite = async (on: boolean) => {
			const response = await context.request.put(at(workspaceId, "/every-site"), {
				data: { everySite: on },
			});
			expect(response.status(), await response.text()).toBe(200);
		};
		try {
			await start(context, workspaceId);
			await everySite(true);
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				policy: { hosts: ["example.org"], everySite: true },
				isolation: { policy: true },
			});
			await expect(reach(context, workspaceId, "example.com")).resolves.toMatchObject({
				body: LET_THROUGH,
			});

			await everySite(false);
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				policy: { everySite: false },
				isolation: { policy: true },
			});
			await expect(reach(context, workspaceId, "example.com")).resolves.toMatchObject({
				body: { decision: "deny" },
			});
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("records a blocked page load, retries when the owner allows it in chat, and blocks it again after Undo", async () => {
		const { page, context, workspaceId, chiefOfStaff } = await owner();
		const host = "example.org";
		const botId = (chiefOfStaff as { id: string }).id;
		await useIncluded(context);
		await replaceHosts(context, workspaceId, ["example.com"]);
		try {
			const started = await start(context, workspaceId);
			// The allowed page loads; the refused one pauses the turn for the owner (#51).
			for (const url of ["https://example.com/", `https://${host}/`]) {
				await replyToNextWorkersAiTurn({ calls: [{ name: "open_page", arguments: { url } }] });
			}
			const turn = await post(context, workspaceId, botId, "Open both pages.");
			expect(streamedReply(turn.body)).toBe("");
			const turnId = /"turnId":"([^"]+)"/.exec(turn.body)?.[1];

			const response = await context.request.get(at(workspaceId, "/blocked-sites"));
			const { sites } = (await response.json()) as {
				sites: { task: string; host: string; kind: string }[];
			};
			// Chromium's own traffic may be refused meanwhile, but it is the screen's, not the load's.
			expect(sites.filter((site) => site.kind === "navigation")).toEqual([
				{
					task: turnId,
					bot: botId,
					host,
					kind: "navigation",
					screen: "load",
					status: "pending",
					firstAt: expect.any(String),
					lastAt: expect.any(String),
				},
			]);
			expect(sites.map((site) => site.host)).not.toContain("example.com");

			const hostDecisions = async () =>
				(await decisions(context, workspaceId))
					.filter(
						(entry) => entry.host === host && entry.screen === "load" && entry.method === "GET",
					)
					.map(({ decision }) => decision);
			expect(await hostDecisions()).toEqual(["deny"]);

			await open(page, "/");
			const card = page.getByRole("region", { name: `Site request for ${host}` });
			await expect.poll(() => card.count()).toBe(1);
			const resumed = "I can carry on with both pages.";
			await replyToNextWorkersAiTurn({ deltas: [resumed] });
			await card.getByRole("button", { name: `Allow ${host}` }).click();
			await expect.poll(() => messages(page).textContent(), { timeout: 30_000 }).toContain(resumed);
			expect(await card.textContent()).toContain(`${host} allowed`);
			expect(await hostDecisions()).toEqual(["deny", "allow"]);

			await card.getByRole("button", { name: "Undo" }).click();
			await expect.poll(() => card.textContent()).toContain("Waiting for you");
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				deadline: started.deadline,
				policy: { hosts: ["example.com"], everySite: false },
			});
			await expect(reach(context, workspaceId, host)).resolves.toMatchObject({
				body: { decision: "deny" },
			});
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("streams the running screen to its owner, whose view drops every key and click a modified client sends", async () => {
		const { page, context, workspaceId } = await owner();
		await replaceHosts(context, workspaceId, ["example.com"]);
		try {
			await start(context, workspaceId);
			const before = await settledScreen(page, workspaceId);
			expect(before).toMatchObject({ width: 1280, height: 800 });

			await watchScreen(page, workspaceId, [
				{ kind: "click", x: 400, y: 300 },
				...typeAddress("https://example.com/"),
			]);
			// Long enough for Chrome to have opened the page, had the input landed.
			await sleep(3000);
			await expect(onScreen(context, workspaceId)).resolves.toMatchObject({
				url: "about:blank",
			});
			// Chrome repaints its blank page now and then, so only what's drawn on it is compared.
			await expect(watchScreen(page, workspaceId)).resolves.toMatchObject({
				darkInPage: before.darkInPage,
			});
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("leaves a page the filter refused on the bot's screen, and tells the bot why", async () => {
		const { context, workspaceId, botId, accountId } = await modelOwner();
		await useIncluded(context);
		await replaceHosts(context, workspaceId, ["example.com"]);
		try {
			await start(context, workspaceId);
			await onScreen(context, workspaceId);
			await useScreen({ action: "navigate", url: "https://example.org/" });
			await useScreen({ action: "read" });
			await replyToNextWorkersAiTurn({ deltas: ["It was blocked."] });
			await post(context, workspaceId, botId, "Open example.org.");

			const [navigated, read] = await toolResults(accountId);
			expect(navigated).toMatch(/filter/i);
			expect(read).not.toMatch(/outside the web/);
			expect(read).toMatch(/egress filter/);
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);
	it("shows the owner a bot opening a page on its screen, and gives the bot what the page reads", async () => {
		const { page, context, workspaceId, botId, accountId } = await modelOwner();
		await useIncluded(context);
		await replaceHosts(context, workspaceId, ["example.com"]);
		try {
			await start(context, workspaceId);
			const before = await settledScreen(page, workspaceId);
			await open(page, "/?panel=computer");
			await expect.poll(() => panelDarkPixels(page)).toBeGreaterThanOrEqual(0);
			await expect.poll(() => page.getByRole("status").getByText("Watching only").count()).toBe(1);
			const watchedBefore = await panelDarkPixels(page);

			await useScreen({ action: "navigate", url: "https://example.com/" });
			await useScreen({ action: "read" });
			await replyToNextWorkersAiTurn({ deltas: ["It reads Example Domain."] });
			const turn = await post(context, workspaceId, botId, "Open example.com and read it.");
			expect(streamedReply(turn.body)).toBe("It reads Example Domain.");

			await expect(onScreen(context, workspaceId)).resolves.toEqual({
				url: "https://example.com/",
				title: "Example Domain",
			});
			const after = await watchScreen(page, workspaceId);
			expect(after.pageArea).not.toBe(before.pageArea);
			expect(after.darkInPage).toBeGreaterThan(before.darkInPage);
			// The owner's open panel shows it too, without being asked to.
			await expect.poll(() => panelDarkPixels(page)).toBeGreaterThan(watchedBefore);
			const [opened, read] = await toolResults(accountId);
			expect(opened).toContain("https://example.com/");
			expect(read).toMatch(/This domain is for use in/);
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("closes a page outside the web that a bot reaches through the address bar, before it reads it", async () => {
		const { context, workspaceId, botId, accountId } = await modelOwner();
		await useIncluded(context);
		try {
			await start(context, workspaceId);
			await onScreen(context, workspaceId);

			// Chromium's address bar, on the toolbar under the tab strip.
			await useScreen({ action: "click", x: 400, y: 58 });
			await useScreen({ action: "type", text: "file:///etc/hostname" });
			await useScreen({ action: "key", key: "Return" });
			await useScreen({ action: "read" });
			await replyToNextWorkersAiTurn({ deltas: ["Done."] });
			await post(context, workspaceId, botId, "Open the file.");

			const answers = await toolResults(accountId);
			expect(answers[2]).toMatch(/outside the web/);
			expect(answers[3]).toContain("about:blank");
			await expect(onScreen(context, workspaceId)).resolves.toMatchObject({
				url: "about:blank",
			});
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("tells the bot its screen action can't run on a stopped computer, without starting it", async () => {
		const { context, workspaceId, botId, accountId } = await modelOwner();
		await useIncluded(context);

		await useScreen({ action: "read" });
		await replyToNextWorkersAiTurn({ deltas: ["Done."] });
		await post(context, workspaceId, botId, "Read your screen.");

		const [answer] = await toolResults(accountId);
		expect(answer).toMatch(/stopped/i);
		await expect(status(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });
	});

	it("stays running while a bot works on its screen past the idle timeout", async () => {
		const { context, workspaceId, botId } = await modelOwner();
		await useIncluded(context);
		try {
			const started = Date.now();
			await start(context, workspaceId);
			// A turn about every third of the idle timeout, for longer than it.
			while (Date.now() - started < (COMPUTER_IDLE_SECONDS + 10) * 1000) {
				await useScreen({ action: "scroll", direction: "down" });
				await replyToNextWorkersAiTurn({ deltas: ["Scrolled."] });
				const turn = await post(context, workspaceId, botId, "Scroll down.");
				expect(streamedReply(turn.body)).toBe("Scrolled.");
				await sleep((COMPUTER_IDLE_SECONDS / 3) * 1000);
			}
			await expect(status(context, workspaceId)).resolves.toMatchObject({ computer: "running" });
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("gives the screen to its owner alone during take-over, and back to the bots only on hand-back", async () => {
		const { page, context, workspaceId } = await owner();
		await replaceHosts(context, workspaceId, ["example.com"]);
		try {
			await start(context, workspaceId);
			await onScreen(context, workspaceId);
			const before = await settledScreen(page, workspaceId);
			const container = await containerOf(workspaceId);
			await startShellWatcher(container);
			await expect.poll(() => shellLooks(container)).toBeGreaterThan(2);

			const taken = await takeOver(context, workspaceId);
			expect(taken).toEqual({ generation: 1, holder: "owner", ready: true });
			// Once ready, the other bot's shell is suspended, so it sees nothing more...
			const looked = await shellLooks(container);
			await sleep(1500);
			expect(await shellLooks(container)).toBe(looked);
			// ...and the bots' DevTools is closed to them.
			expect((await control(context, workspaceId, "/page")).status()).toBe(503);

			// The owner's own input lands on the display.
			await takeOverInput(page, workspaceId, 1, typeAddress("https://example.com/"));
			await expect
				.poll(async () => (await watchScreen(page, workspaceId)).pageArea, { timeout: 20_000 })
				.not.toBe(before.pageArea);
			// No take-over but the one held now has input, and only through its first socket.
			await expect(takeOverInput(page, workspaceId, 0, [])).rejects.toThrow(/upgrade refused/);
			await expect(takeOverInput(page, workspaceId, 1, [])).rejects.toThrow(/upgrade refused/);

			// Reclaimed, it has a socket again.
			await expect(takeOver(context, workspaceId)).resolves.toEqual({
				generation: 2,
				holder: "owner",
				ready: true,
			});
			await holdInput(page, workspaceId, 2);
			await expect(handBack(context, workspaceId, 1)).resolves.toMatchObject({ status: 409 });
			await expect(handBack(context, workspaceId, 2)).resolves.toEqual({
				status: 200,
				body: { generation: 3, holder: "bot", ready: true },
			});
			// The tab that had control loses its input, and can't get it back with the old take-over.
			await expect.poll(() => inputClosed(page)).toBe(4001);
			await expect(takeOverInput(page, workspaceId, 2, [])).rejects.toThrow(/upgrade refused/);
			await expect(handBack(context, workspaceId, 2)).resolves.toMatchObject({ status: 409 });

			// The bots have the screen the owner left, and the shell runs on.
			await expect(onScreen(context, workspaceId)).resolves.toMatchObject({
				url: "https://example.com/",
			});
			await expect.poll(() => shellLooks(container)).toBeGreaterThan(looked);
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				screen: { generation: 3, holder: "bot" },
			});
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("lets its owner take over from the bot panel, type on the real screen, and hand it back", async () => {
		const { page, context, workspaceId } = await owner();
		await replaceHosts(context, workspaceId, ["example.com"]);
		try {
			await start(context, workspaceId);
			await onScreen(context, workspaceId);
			await open(page, "/?panel=computer");
			const bar = page.getByRole("status");
			await expect.poll(() => bar.getByText("Watching only").count()).toBe(1);
			await expect.poll(() => panelDarkPixels(page)).toBeGreaterThanOrEqual(0);

			await page.getByRole("button", { name: "Take over" }).click();
			await expect
				.poll(() => bar.getByText("You have control").count(), { timeout: 30_000 })
				.toBe(1);
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				screen: { generation: 1, holder: "owner", ready: true },
			});
			// The screen now takes this page's keys, through the take-over's own socket.
			await expect.poll(() => panelDarkPixels(page)).toBeGreaterThanOrEqual(0);
			await page.getByRole("img", { name: "Ditto’s screen, live" }).locator("canvas").click();
			await page.keyboard.press("Control+l");
			// As a person types: Chrome takes a moment to focus the address bar.
			await sleep(500);
			await page.keyboard.type("https://example.com/", { delay: 40 });
			await page.keyboard.press("Enter");
			await sleep(3000);

			await page.getByRole("button", { name: "Hand back" }).click();
			await expect.poll(() => bar.getByText("Watching only").count(), { timeout: 30_000 }).toBe(1);
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				screen: { generation: 2, holder: "bot" },
			});
			await expect(onScreen(context, workspaceId)).resolves.toMatchObject({
				url: "https://example.com/",
			});
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("moves control between its owner's devices from the bot panel, and back to the bots only on hand-back", async () => {
		const laptop = await owner();
		const phone = await owner(laptop.user);
		const { workspaceId } = laptop;
		await replaceHosts(laptop.context, workspaceId, ["example.com"]);
		try {
			await start(laptop.context, workspaceId);
			await onScreen(laptop.context, workspaceId);
			await open(laptop.page, "/?panel=computer");
			await open(phone.page, "/?panel=computer");
			const said = (page: Page, text: string) =>
				expect
					.poll(() => page.getByRole("status").getByText(text).count(), { timeout: 30_000 })
					.toBe(1);

			await laptop.page.getByRole("button", { name: "Take over" }).click();
			await said(laptop.page, "You have control");
			await said(phone.page, "In control on another device");

			await phone.page.getByRole("button", { name: "Take control here" }).click();
			await said(phone.page, "You have control");
			// The laptop's socket closed with the reclaim, so it can only take control back.
			await said(laptop.page, "In control on another device");
			await expect
				.poll(async () => (await status(laptop.context, workspaceId)).screen)
				.toMatchObject({ generation: 2, holder: "owner", input: "open" });

			// The phone drops its connection: the take-over waits for a device to reclaim it.
			await phone.page.reload();
			await said(laptop.page, "This page lost its connection");
			await said(phone.page, "This page lost its connection");
			await expect(status(laptop.context, workspaceId)).resolves.toMatchObject({
				screen: { generation: 2, holder: "owner", input: "disconnected" },
			});
			// The phone's reloaded page can't use the spent take-over either.
			await sleep(STATUS_POLL_SECONDS * 1000);
			await said(phone.page, "This page lost its connection");

			await laptop.page.getByRole("button", { name: "Take control here" }).click();
			await said(laptop.page, "You have control");
			await laptop.page.getByRole("button", { name: "Hand back" }).click();
			await said(laptop.page, "Watching only");
			await said(phone.page, "Watching only");
			await expect(status(laptop.context, workspaceId)).resolves.toMatchObject({
				screen: { generation: 4, holder: "bot" },
			});
		} finally {
			await stop(laptop.context, workspaceId);
		}
	}, 240_000);

	it("lets its owner reclaim a take-over their tab lost from another device, and refuses the old tab's input", async () => {
		const laptop = await owner();
		const phone = await owner(laptop.user);
		const { workspaceId } = laptop;
		expect(phone.workspaceId).toBe(workspaceId);
		await replaceHosts(laptop.context, workspaceId, ["example.com"]);
		try {
			await start(laptop.context, workspaceId);
			await onScreen(laptop.context, workspaceId);
			const { generation } = await takeOver(laptop.context, workspaceId);

			// Midway through the address, the laptop's tab drops its connection...
			await takeOverInput(
				laptop.page,
				workspaceId,
				generation,
				typeAddress("https://exam").slice(0, -1),
			);
			// ...and its input rights go with it.
			await expect(takeOverInput(laptop.page, workspaceId, generation, [])).rejects.toThrow(
				/upgrade refused/,
			);
			await expect(status(phone.context, workspaceId)).resolves.toMatchObject({
				screen: { generation, holder: "owner", ready: true, input: "disconnected" },
			});

			// The phone reclaims it under a new take-over, and only its socket has input.
			const onPhone = await takeOver(phone.context, workspaceId);
			expect(onPhone).toEqual({ generation: generation + 1, holder: "owner", ready: true });
			await holdInput(phone.page, workspaceId, onPhone.generation);
			await expect(status(laptop.context, workspaceId)).resolves.toMatchObject({
				screen: { generation: onPhone.generation, holder: "owner", input: "open" },
			});
			await expect(takeOverInput(laptop.page, workspaceId, generation, [])).rejects.toThrow(
				/upgrade refused/,
			);
			await expect(handBack(laptop.context, workspaceId, generation)).resolves.toMatchObject({
				status: 409,
			});

			// Back on the laptop, reclaiming again closes the phone's socket in turn.
			const onLaptop = await takeOver(laptop.context, workspaceId);
			expect(onLaptop.generation).toBe(onPhone.generation + 1);
			await expect.poll(() => inputClosed(phone.page)).toBe(4001);
			await expect(takeOverInput(phone.page, workspaceId, onPhone.generation, [])).rejects.toThrow(
				/upgrade refused/,
			);
			// The rest of the address lands after what the lost tab typed: the screen kept it.
			await takeOverInput(
				laptop.page,
				workspaceId,
				onLaptop.generation,
				typeAddress("ple.com/").slice(1),
			);

			await expect(handBack(phone.context, workspaceId, onPhone.generation)).resolves.toMatchObject(
				{
					status: 409,
				},
			);
			await expect(status(phone.context, workspaceId)).resolves.toMatchObject({
				screen: { holder: "owner" },
			});
			await expect(handBack(laptop.context, workspaceId, onLaptop.generation)).resolves.toEqual({
				status: 200,
				body: { generation: onLaptop.generation + 1, holder: "bot", ready: true },
			});
			await expect(onScreen(laptop.context, workspaceId)).resolves.toMatchObject({
				url: "https://example.com/",
			});
		} finally {
			await stop(laptop.context, workspaceId);
		}
	}, 240_000);

	it("keeps a take-over and the turn waiting on it through the Workspace's restart, until the owner reclaims it from another device and hands it back", async () => {
		const laptop = await modelOwner();
		const { context, page, workspaceId, botId, accountId } = laptop;
		await useIncluded(context);
		await replaceHosts(context, workspaceId, ["example.com"]);
		try {
			await start(context, workspaceId);
			await onScreen(context, workspaceId);
			const { generation } = await takeOver(context, workspaceId);
			await holdInput(page, workspaceId, generation);
			await useScreen({ action: "click", x: 400, y: 300 });
			const paused = await post(context, workspaceId, botId, "Click the button.");
			expect(streamedReply(paused.body)).toBe("");
			const asked = (await workersAiConversations(accountId)).length;

			const phone = await modelOwner({ user: laptop.user });
			// The object and its instance go together, as when Cloudflare moves the object: the
			// instance ends while no object watches it.
			const container = await containerOf(workspaceId);
			const evicted = await context.request.post(at(workspaceId, "/__test/evict"));
			expect(evicted.status()).toBe(204);
			await run("docker", ["kill", container]);
			// From the object's first answer on, the computer is restarting under the take-over, never
			// just stopped.
			const after = await status(context, workspaceId);
			expect(after.computer === "running" || after.starting === true, JSON.stringify(after)).toBe(
				true,
			);
			// The laptop's socket ended with the object, and so did its input.
			await expect.poll(() => inputClosed(page)).not.toBeNull();
			expect(after.screen).toMatchObject({ generation, holder: "owner" });
			expect(["disconnected", "restarted"]).toContain(after.screen.input);
			await expect(handBack(context, workspaceId, generation - 1)).resolves.toMatchObject({
				status: 409,
			});

			// The phone reclaims it at once, waiting out the restart rather than refused by it.
			const reclaimed = await takeOver(phone.context, workspaceId);
			await expect(takeOverInput(page, workspaceId, generation, [])).rejects.toThrow(
				/upgrade refused/,
			);
			expect(reclaimed).toEqual({ generation: generation + 1, holder: "owner", ready: true });
			await expect
				.poll(
					() =>
						watchScreen(phone.page, workspaceId).then(
							(frame) => frame.width,
							() => 0,
						),
					{
						timeout: 60_000,
					},
				)
				.toBe(1280);
			await takeOverInput(
				phone.page,
				workspaceId,
				reclaimed.generation,
				typeAddress("https://example.com/"),
			);
			await sleep(3000);
			// Nothing but the hand-back resumes the waiting turn.
			const requests = (await workersAiConversations(accountId)).length;
			expect(requests).toBe(asked);
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				screen: { holder: "owner" },
			});

			await useScreen({ action: "read" });
			await replyToNextWorkersAiTurn({ deltas: ["The screen shows Example Domain."] });
			await expect(
				handBack(phone.context, workspaceId, reclaimed.generation),
			).resolves.toMatchObject({
				status: 200,
			});
			await expect
				.poll(async () => (await workersAiConversations(accountId)).length, { timeout: 30_000 })
				.toBe(requests + 2);
			const told = (await workersAiConversations(accountId))[requests]
				?.filter((said) => said.role === "user")
				.at(-1)?.text;
			expect(told).toMatch(/handed your screen back/);
			expect(told).toContain("Click the button.");
			expect((await toolResults(accountId)).at(-1)).toContain(
				"The screen shows https://example.com/",
			);
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("restarts a taken-over computer at its lifetime deadline with its screen rebuilt, keeping the take-over and the waiting turn", async () => {
		const laptop = await modelOwner();
		const { context, page, workspaceId, botId, accountId } = laptop;
		await useIncluded(context);
		await replaceHosts(context, workspaceId, ["example.com"]);
		try {
			const started = await start(context, workspaceId);
			await onScreen(context, workspaceId);
			const { generation } = await takeOver(context, workspaceId);
			await holdInput(page, workspaceId, generation);
			await useScreen({ action: "click", x: 400, y: 300 });
			const paused = await post(context, workspaceId, botId, "Click the button.");
			expect(streamedReply(paused.body)).toBe("");
			const asked = (await workersAiConversations(accountId)).length;

			// A new instance, under a new deadline, in place of the one the deadline ended.
			await expect
				.poll(async () => (await status(context, workspaceId)).deadline ?? started.deadline, {
					timeout: (COMPUTER_LIFETIME_SECONDS + 120) * 1000,
					interval: 2000,
				})
				.not.toBe(started.deadline);
			await expect
				.poll(async () => (await status(context, workspaceId)).computer, { timeout: 120_000 })
				.toBe("running");
			await expect.poll(() => inputClosed(page)).not.toBeNull();
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				screen: { generation, holder: "owner", ready: true, input: "restarted" },
			});
			await expect(takeOverInput(page, workspaceId, generation, [])).rejects.toThrow(
				/upgrade refused/,
			);
			// The display is back once the new instance draws it, and the bots' DevTools stays closed.
			await expect
				.poll(
					() =>
						watchScreen(page, workspaceId).then(
							(frame) => frame.width,
							() => 0,
						),
					{
						timeout: 60_000,
					},
				)
				.toBe(1280);
			expect((await control(context, workspaceId, "/page")).status()).toBe(503);
			expect((await workersAiConversations(accountId)).length).toBe(asked);

			const phone = await modelOwner({ user: laptop.user });
			const reclaimed = await takeOver(phone.context, workspaceId);
			expect(reclaimed).toEqual({ generation: generation + 1, holder: "owner", ready: true });
			await takeOverInput(
				phone.page,
				workspaceId,
				reclaimed.generation,
				typeAddress("https://example.com/"),
			);
			await sleep(3000);

			await useScreen({ action: "read" });
			await replyToNextWorkersAiTurn({ deltas: ["The screen shows Example Domain."] });
			await expect(
				handBack(phone.context, workspaceId, reclaimed.generation),
			).resolves.toMatchObject({
				status: 200,
			});
			await expect
				.poll(async () => (await workersAiConversations(accountId)).length, { timeout: 30_000 })
				.toBe(asked + 2);
			expect((await toolResults(accountId)).at(-1)).toContain(
				"The screen shows https://example.com/",
			);
		} finally {
			await stop(context, workspaceId);
		}
	}, 420_000);

	it("holds the computer past the idle timeout while its owner has taken it over", async () => {
		const { context, workspaceId } = await owner();
		try {
			await start(context, workspaceId);
			await takeOver(context, workspaceId);
			await sleep((COMPUTER_IDLE_SECONDS + 10) * 1000);
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				computer: "running",
				screen: { holder: "owner" },
			});
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("pauses a bot's screen work during take-over, lets model-only work run, and has it read the page the owner left before acting", async () => {
		const { page, context, workspaceId, botId, accountId } = await modelOwner();
		await useIncluded(context);
		await replaceHosts(context, workspaceId, ["example.com"]);
		try {
			await start(context, workspaceId);
			await onScreen(context, workspaceId);
			const { generation } = await takeOver(context, workspaceId);

			await replyToNextWorkersAiTurn({ calls: [{ name: "test_screenshot", arguments: {} }] });
			await useScreen({ action: "click", x: 400, y: 300 });
			const paused = await post(context, workspaceId, botId, "Click the button.");
			expect(streamedReply(paused.body)).toBe("");
			// The run ends on the refused click, so the model last saw the screenshot's answer.
			const [shot] = await toolResults(accountId);
			expect(shot).toMatch(/no screenshot/i);
			const asked = (await workersAiConversations(accountId)).at(-1) ?? [];
			expect(asked.filter((said) => (said.images ?? 0) > 0)).toEqual([]);

			// Work that needs no screen carries on meanwhile.
			await replyToNextWorkersAiTurn({ deltas: ["Here is the plan."] });
			const planned = await post(context, workspaceId, botId, "Plan the rest.");
			expect(streamedReply(planned.body)).toBe("Here is the plan.");
			// The owner leaves the screen on another page than the bot last saw.
			await takeOverInput(page, workspaceId, generation, typeAddress("https://example.com/"));

			// After hand-back the paused task carries on, and its first click is refused unread.
			await useScreen({ action: "click", x: 400, y: 300 });
			await useScreen({ action: "read" });
			await replyToNextWorkersAiTurn({ deltas: ["The screen shows Example Domain."] });
			const requests = (await workersAiConversations(accountId)).length;
			await expect(handBack(context, workspaceId, generation)).resolves.toMatchObject({
				status: 200,
			});
			await expect
				.poll(async () => (await workersAiConversations(accountId)).length, { timeout: 30_000 })
				.toBe(requests + 3);
			const resumed = await workersAiConversations(accountId);
			const told = resumed[requests]?.filter((said) => said.role === "user").at(-1)?.text;
			expect(told).toMatch(/handed your screen back/);
			expect(told).toContain("Click the button.");
			const [clicked, readFirst, read] = (await toolResults(accountId)).slice(-3);
			expect(clicked).toMatch(/taken over/i);
			expect(readFirst).toMatch(/read the screen first/i);
			expect(read).toContain("The screen shows https://example.com/");
			expect(read).toMatch(/This domain is for use in/);
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("refuses to reach a host that isn't exact, or while the computer is stopped", async () => {
		const { context, workspaceId } = await owner();
		for (const host of ["*.example.com", "https://example.com/", "example.com/x", 42, undefined]) {
			const refused = await reach(context, workspaceId, host);
			expect(refused.status, JSON.stringify(host)).toBe(400);
		}

		await expect(reach(context, workspaceId, "example.com")).resolves.toMatchObject({
			status: 409,
		});
		await expect(status(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });
	});

	it("stops after the idle timeout when nothing uses it, though its owner keeps watching", async () => {
		const { page, context, workspaceId } = await owner();
		try {
			await start(context, workspaceId);
			const idleSince = Date.now();
			await keepWatching(page, workspaceId);

			const stoppedAt = await stoppedWithin(context, workspaceId, COMPUTER_IDLE_SECONDS + 30);

			expect(stoppedAt - idleSince).toBeGreaterThanOrEqual((COMPUTER_IDLE_SECONDS - 2) * 1000);
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("is destroyed at the lifetime deadline scheduled at start, however busy it is", async () => {
		const { context, workspaceId } = await owner();
		try {
			const before = Date.now();
			const started = await start(context, workspaceId);
			const deadline = Date.parse(started.deadline ?? "");
			expect(deadline - before).toBeGreaterThanOrEqual((COMPUTER_LIFETIME_SECONDS - 2) * 1000);
			expect(deadline - Date.now()).toBeLessThanOrEqual(COMPUTER_LIFETIME_SECONDS * 1000);

			// Use it more often than the idle timeout, and the short test session, so only the deadline
			// can stop it.
			while (Date.now() < deadline - 2000) {
				expect((await control(context, workspaceId, "/memory")).status()).toBe(200);
				await sleep(2000);
			}
			const stoppedAt = await stoppedWithin(context, workspaceId, 30);

			expect(stoppedAt).toBeGreaterThanOrEqual(deadline - 1000);
		} finally {
			await stop(context, workspaceId);
		}
	}, 300_000);

	it("refuses another account's start, stop, list change and reach at the gateway", async () => {
		const alice = await owner();
		const bob = await owner();
		const probe = async () => {
			const answer = await alice.context.request.get(at(alice.workspaceId, "/"));
			expect(answer.status()).toBe(200);
			return ((await answer.json()) as { requests: number }).requests;
		};
		const before = await probe();

		const attempts = [
			bob.context.request.post(at(alice.workspaceId, "/computer/start")),
			bob.context.request.post(at(alice.workspaceId, "/computer/stop")),
			bob.context.request.put(at(alice.workspaceId, "/hosts"), {
				data: { hosts: ["example.com"] },
			}),
			bob.context.request.put(at(alice.workspaceId, "/every-site"), {
				data: { everySite: true },
			}),
			bob.context.request.post(at(alice.workspaceId, "/computer/reach"), {
				data: { host: "example.com" },
			}),
		];
		for (const attempt of await Promise.all(attempts)) expect(attempt.status()).toBe(404);

		await expect(probe()).resolves.toBe(before + 1);
		await expect(status(alice.context, alice.workspaceId)).resolves.toMatchObject({
			computer: "stopped",
		});
		await expect(
			alice.context.request.get(at(alice.workspaceId, "/hosts")).then((r) => r.json()),
		).resolves.toEqual({ hosts: [], everySite: false });
	});
});
