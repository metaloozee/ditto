// The shared computer runs the feasibility image under local Docker, which withholds NET_ADMIN,
// so the fence never applies here. The filter still decides every request Chrome makes, and
// that is what these tests read. Proving the fence is left to the deployed stage (#47).
import { execFile } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import { signInWithGitHub, gitHubUser, keepSignedIn, newVisitor } from "../auth/visitor.ts";
import { addSpecialist, botPath, owner as modelOwner, post } from "../models/owner.ts";
import {
	replyToNextWorkersAiTurn,
	useIncluded,
	workersAiConversations,
} from "../models/workers-ai.ts";
import { probeScreen } from "./screen.ts";

const run = promisify(execFile);

interface ComputerStatus {
	computer: "stopped" | "running";
	policy?: { workspaceId: string; hosts: string[]; everySite: boolean } | null;
	files: { bot: string; savedAt: string; bytes: number }[];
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
	await signInWithGitHub(visitor.context, user);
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
	return (await response.json()) as ComputerStatus;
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

/**
 * Has the bot's next model reply call `use_screen` with `action`; with `account`, only a request
 * billed to that account.
 */
function useScreen(action: Record<string, unknown>, account?: string) {
	return replyToNextWorkersAiTurn({ calls: [{ name: "use_screen", arguments: action }], account });
}

/** What the tools answered the model, in order, in the account's last request. */
async function toolResults(accountId: string) {
	const last = (await workersAiConversations(accountId)).at(-1) ?? [];
	return last.filter((said) => said.role === "tool").map((said) => said.text);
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

describe("the shared computer", () => {
	it("streams the owner's screen without delivering remote key or pointer events", async () => {
		const { context, page, workspaceId } = await owner();
		// A real loopback document gives Chromium the correct address space for its WebSocket.
		const document = await page.goto(at(workspaceId, "/computer"));
		expect(document?.status()).toBe(200);

		try {
			await start(context, workspaceId);
			const container = await containerOf(workspaceId);
			const desktop = (...args: string[]) =>
				run("docker", ["exec", "-e", "DISPLAY=:0", container, ...args]).then(({ stdout }) =>
					stdout.trim(),
				);
			const aPressed = () =>
				desktop(
					"python3",
					"-c",
					`
from ctypes import CDLL, c_char, c_void_p
x11 = CDLL("libX11.so.6")
x11.XOpenDisplay.restype = c_void_p
display = c_void_p(x11.XOpenDisplay(None))
assert display.value
key = x11.XKeysymToKeycode(display, 0x61)
keys = (c_char * 32)()
x11.XQueryKeymap(display, keys)
print((keys[key // 8][0] >> (key % 8)) & 1)
`,
				);
			await desktop("xdotool", "mousemove", "100", "100", "keydown", "a");
			expect(await aPressed()).toBe("1");
			await desktop("xdotool", "keyup", "a");

			await expect(probeScreen(page, workspaceId)).resolves.toEqual({ width: 1280, height: 800 });
			expect(await desktop("xdotool", "getmouselocation")).toMatch(/^x:100 y:100 /);
			expect(await aPressed()).toBe("0");
		} finally {
			await page.goto("about:blank");
			await stop(context, workspaceId);
		}
	}, 240_000);

	it("restores each bot's working folder byte for byte and nothing else on the disk", async () => {
		const { context, workspaceId, botId } = await modelOwner();
		const specialist = await addSpecialist(context, workspaceId);
		try {
			await start(context, workspaceId);
			const first = await containerOf(workspaceId);
			const files = `/work/${botId}/notes.txt /work/${specialist}/blob`;
			await asShell(
				first,
				`mkdir -p /work/${botId} /work/${specialist} /work/bot-gone` +
					` && printf 'draft 6620\\n' >/work/${botId}/notes.txt` +
					` && head -c 300000 /dev/urandom >/work/${specialist}/blob` +
					" && echo left >/work/bot-gone/notes.txt && echo stray >/work/stray" +
					" && echo shell-home-marker >/home/shell/.git-credentials",
			);
			const written = await asShell(first, `sha256sum ${files}`);

			const stopped = await stop(context, workspaceId);
			expect(stopped.files.map(({ bot }) => bot).sort()).toEqual([botId, specialist].sort());
			// A backup is the owner's file in R2, and no one else's.
			const stranger = await owner();
			for (const { bot, bytes } of stopped.files) {
				const backup = at(workspaceId, `/files/home/${bot}.tar.gz`);
				const kept = await context.request.get(backup);
				expect(kept.status()).toBe(200);
				expect(kept.headers()["content-type"]).toBe("application/gzip");
				expect((await kept.body()).length).toBe(bytes);
				expect((await stranger.context.request.get(backup)).status()).toBe(404);
			}

			await start(context, workspaceId);
			const second = await containerOf(workspaceId);
			expect(second).not.toBe(first);
			await expect(asShell(second, `sha256sum ${files}`)).resolves.toBe(written);
			await expect(asShell(second, "ls /work | sort")).resolves.toBe(
				`${[botId, specialist].sort().join("\n")}\n`,
			);
			await asShell(second, "test ! -e /home/shell/.git-credentials");

			// Restored as they were, so only the folder that changes is uploaded again.
			await asShell(second, `echo more >>/work/${botId}/notes.txt`);
			const again = await stop(context, workspaceId);
			const savedOf = (status: ComputerStatus, bot: string) =>
				status.files.find((each) => each.bot === bot)?.savedAt;
			expect(savedOf(again, specialist)).toBe(savedOf(stopped, specialist));
			expect(savedOf(again, botId)).not.toBe(savedOf(stopped, botId));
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
			// Billed to this account alone, so another account's request never takes one.
			const account = accountId;
			await replyToNextWorkersAiTurn({
				calls: [{ name: "shell", arguments: { command } }],
				account,
			});
			await replyToNextWorkersAiTurn({
				deltas: ['{"verdict":"allow","reason":"Run a local fixture."}'],
				account,
			});
			await useScreen({ action: "navigate", url }, account);
			await useScreen({ action: "read" }, account);
			await replyToNextWorkersAiTurn({ deltas: ["I reproduced the missing total."], account });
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
