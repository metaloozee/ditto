// The shared computer runs the feasibility image under local Docker, which withholds NET_ADMIN,
// so the fence never applies here. The filter still decides every request Chrome makes, and
// that is what these tests read. Proving the fence is left to the deployed stage (#47).
import { execFile } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import type { BrowserContext, Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { TaskView } from "../../src/workspace-rpc.ts";
import {
	COMPUTER_CHECKPOINT_SECONDS,
	COMPUTER_IDLE_SECONDS,
	COMPUTER_LIFETIME_SECONDS,
} from "../auth/setup.ts";
import { continueWithGitHub, gitHubUser, keepSignedIn, newVisitor, open } from "../auth/visitor.ts";
import {
	addSpecialist,
	botPath,
	messages,
	owner as modelOwner,
	post,
	streamedReply,
} from "../models/owner.ts";
import {
	replyToNextTurnOf,
	replyToNextWorkersAiTurn,
	useIncluded,
	workersAiConversations,
} from "../models/workers-ai.ts";
import { keepWatching, settledScreen, typeAddress, watchScreen } from "./screen.ts";

const run = promisify(execFile);

interface ComputerStatus {
	computer: "stopped" | "running";
	policy?: { workspaceId: string; hosts: string[]; everySite: boolean } | null;
	deadline?: string | null;
	isolation?: { checkedAt: string; policy: boolean; fence: boolean } | null;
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

/** The local Docker container running `workspaceId`'s computer, found by the workspace it names. */
async function containerOf(workspaceId: string) {
	const { stdout } = await run("docker", [
		"ps",
		"-q",
		"--filter",
		"name=workerd-ditto-app-test-Workspace-[0-9a-f]+$",
	]);
	for (const id of stdout.split("\n").filter(Boolean)) {
		const env = await run("docker", [
			"inspect",
			"--format",
			'{{range .Config.Env}}{{if eq (index (split . "=") 0) "WORKSPACE_ID"}}{{println .}}{{end}}{{end}}',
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

/** Polls the status, which never touches the instance, until it reports stopped. */
async function stoppedWithin(context: BrowserContext, workspaceId: string, seconds: number) {
	const deadline = Date.now() + seconds * 1000;
	while (Date.now() < deadline) {
		if ((await status(context, workspaceId)).computer === "stopped") return Date.now();
		await sleep(1000);
	}
	throw new Error(`Still running after ${seconds} s`);
}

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

	it("restores the working folder byte for byte and leaves the shell home fresh", async () => {
		const { context, workspaceId } = await owner();
		try {
			await start(context, workspaceId);
			const first = await containerOf(workspaceId);
			const files = "/work/bot-files/notes.txt /work/bot-files/blob";
			await asShell(
				first,
				"mkdir -p /work/bot-files && printf 'draft 6620\\n' >/work/bot-files/notes.txt" +
					" && head -c 300000 /dev/urandom >/work/bot-files/blob && echo shell-home-marker >/home/shell/.git-credentials",
			);
			const written = await asShell(first, `sha256sum ${files}`);

			const stopped = await stop(context, workspaceId);
			expect(stopped).toMatchObject({ files: { bytes: expect.any(Number) } });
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
			await asShell(second, "test ! -e /home/shell/.git-credentials");
			await expect(asShell(second, "cat /work/bot-files/notes.txt")).resolves.toBe("draft 6620\n");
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
				network: { verified: false, reason: "fence-absent" },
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
			await page.getByText("Watching only", { exact: true }).waitFor();
			expect(await page.getByRole("button", { name: "Take over" }).count()).toBe(0);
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

	it("wakes for a reviewed command and inspects a local development server without approving a site", async () => {
		const { context, workspaceId, botId, accountId } = await modelOwner();
		await useIncluded(context);
		const url = "http://127.0.0.1:4173/";
		// A local repository keeps this exercise independent of GitHub access.
		const command = [
			"git init -q fixture",
			"printf '<title>Checkout</title><h1>Cart total unavailable</h1>' > fixture/index.html",
			"git -C fixture add index.html",
			"git -C fixture -c user.name=Fixture -c user.email=test@example.org commit -qm fixture",
			"git clone -q fixture app",
			"exec python3 -m http.server 4173 --bind 127.0.0.1 --directory app",
		].join(" && ");
		try {
			await expect(status(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });
			await replyToNextWorkersAiTurn({ calls: [{ name: "shell", arguments: { command } }] });
			await replyToNextWorkersAiTurn({
				deltas: ['{"verdict":"allow","reason":"Run a local fixture."}'],
			});
			await useScreen({ action: "navigate", url });
			await useScreen({ action: "read" });
			await replyToNextWorkersAiTurn({ deltas: ["I reproduced the missing total."] });
			const response = await context.request.post(`${botPath(workspaceId, botId)}/turns`, {
				data: { message: "Reproduce the checkout issue in the local repository." },
				timeout: 180_000,
			});
			expect(response.status(), await response.text()).toBe(200);
			expect((await toolResults(accountId)).at(-1)).toContain("Cart total unavailable");
			await expect(onScreen(context, workspaceId)).resolves.toEqual({ url, title: "Checkout" });
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				computer: "running",
				policy: { hosts: [], everySite: false },
			});
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("asks the owner about a task's command it was stopped on, and never runs it again by itself", async () => {
		const { context, workspaceId, botId } = await modelOwner();
		await useIncluded(context);
		await addSpecialist(context, workspaceId, "Researcher");
		const command = "printf 'sent\\n' >> sent.txt; sleep 50";
		const runs = () =>
			replyToNextTurnOf("Researcher", { calls: [{ name: "shell", arguments: { command } }] });
		const task = async () => {
			const response = await context.request.get(at(workspaceId, "/tasks"));
			return ((await response.json()) as { tasks: TaskView[] }).tasks[0];
		};
		const dispatches = async () => {
			const response = await context.request.get(
				at(workspaceId, "/__test/computer/stored?prefix=dispatch:"),
			);
			return Object.values((await response.json()) as Record<string, { job?: string }>);
		};
		const order = { bot: "Researcher", title: "Send the form", brief: "Send it once." };
		try {
			await start(context, workspaceId);
			await replyToNextTurnOf("Ditto", { calls: [{ name: "assign_task", arguments: order }] });
			await replyToNextTurnOf("Ditto", { deltas: ["Researcher is on it."] });
			await runs();
			await replyToNextWorkersAiTurn({
				deltas: ['{"verdict": "allow", "reason": "It sends one form."}'],
				match: "You review one action",
			});
			await post(context, workspaceId, botId, "Send the form");
			await expect
				.poll(async () => (await dispatches()).filter(({ job }) => job).length, { timeout: 30_000 })
				.toBe(1);
			await sleep(1_000);
			await expect(stop(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });

			await expect
				.poll(async () => (await task())?.waitsFor?.kind, { timeout: 45_000 })
				.toBe("uncertain");
			const [action] = (await task())?.actions ?? [];
			expect(action).toMatchObject({ command, outcome: "unknown" });

			// Told no, the model tries all the same, then publishes what the first run left behind.
			await runs();
			await replyToNextTurnOf("Researcher", {
				calls: [{ name: "publish_file", arguments: { path: "sent.txt" } }],
			});
			await replyToNextTurnOf("Researcher", { deltas: ["I left it at that."] });
			await replyToNextTurnOf("Ditto", { deltas: ["It may have been sent."] });
			const answered = await context.request.post(
				at(workspaceId, `/tasks/${action?.task}/actions/${action?.id}`),
				{ data: { answer: "declined" } },
			);
			expect(answered.status(), await answered.text()).toBe(200);
			await expect
				.poll(async () => (await task())?.waitsFor?.kind, { timeout: 90_000 })
				.toBe("check");
			expect(await dispatches()).toHaveLength(1);
			const done = await task();
			expect(done?.actions).toMatchObject([{ outcome: "unknown", answer: "declined" }]);
			const opened = await context.request.get(done?.files[0]?.link ?? "");
			expect(await opened.text()).toBe("sent\n");
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("starts its screen for a bot read, while opening the panel and stale input leave it off", async () => {
		const { context, workspaceId, botId, accountId, page } = await modelOwner();
		await useIncluded(context);
		await open(page, "/?panel=computer");
		await page.getByText("It’s off. It starts when a bot needs it.").waitFor();
		try {
			await useScreen({ action: "click", x: 400, y: 300 });
			await replyToNextWorkersAiTurn({ deltas: ["I need to inspect the screen."] });
			await post(context, workspaceId, botId, "Click where you last saw the button.");
			expect((await toolResults(accountId)).join("")).toContain("Read the new screen");
			await expect(status(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });

			await useScreen({ action: "read" });
			await replyToNextWorkersAiTurn({ deltas: ["Done."] });
			await post(context, workspaceId, botId, "Read your screen.");
			await expect(status(context, workspaceId)).resolves.toMatchObject({ computer: "running" });
			expect((await toolResults(accountId)).join("")).toContain("about:blank");
			await page.getByText("Watching only", { exact: true }).waitFor({ timeout: 15000 });
		} finally {
			await stop(context, workspaceId);
		}
	}, 240_000);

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
