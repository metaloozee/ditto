import { execFile } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import { signInWithGitHub, gitHubUser, keepSignedIn, newVisitor, open } from "../auth/visitor.ts";
import { reachDeadline } from "../models/computer.ts";
import { addSpecialist, botPath, owner as modelOwner, post } from "../models/owner.ts";
import {
	replyToNextWorkersAiTurn,
	useIncluded,
	workersAiConversations,
} from "../models/workers-ai.ts";
import { containerOf, probeScreen } from "./screen.ts";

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

function control(context: BrowserContext, workspaceId: string, path: string, method = "GET") {
	return context.request.fetch(at(workspaceId, `/__test/computer/control${path}`), { method });
}

async function onScreen(context: BrowserContext, workspaceId: string) {
	const response = await control(context, workspaceId, "/page?screen=1");
	expect(response.status(), await response.text()).toBe(200);
	return (await response.json()) as { url: string; title: string };
}

function useScreen(action: Record<string, unknown>, account?: string) {
	return replyToNextWorkersAiTurn({ calls: [{ name: "use_screen", arguments: action }], account });
}

async function toolResults(accountId: string) {
	const last = (await workersAiConversations(accountId)).at(-1) ?? [];
	return last.filter((said) => said.role === "tool").map((said) => said.text);
}

async function decisions(context: BrowserContext, workspaceId: string): Promise<Decision[]> {
	const response = await control(context, workspaceId, "/decisions");
	expect(response.status()).toBe(200);
	return (await response.text())
		.split("\n")
		.filter(Boolean)
		.map((line) => JSON.parse(line) as Decision);
}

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

async function asShell(container: string, script: string) {
	const { stdout } = await run("docker", ["exec", "-u", "shell", container, "sh", "-c", script]);
	return stdout;
}

describe("the shared computer", () => {
	it("streams the owner's screen without delivering remote key or pointer events", async () => {
		const { context, page, workspaceId } = await owner();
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

	it("saves files changed just before it stops at its deadline", async () => {
		const { context, workspaceId, botId } = await modelOwner();
		try {
			await start(context, workspaceId);
			await asShell(
				await containerOf(workspaceId),
				`mkdir -p /work/${botId} && echo last-minute >/work/${botId}/notes.txt`,
			);
			await reachDeadline(context, workspaceId);
			const stopped = await status(context, workspaceId);
			expect(stopped).toMatchObject({ computer: "stopped", files: [{ bot: botId }] });
			expect(stopped).not.toHaveProperty("filesUnsaved");

			await start(context, workspaceId);
			const next = await containerOf(workspaceId);
			await expect(asShell(next, `cat /work/${botId}/notes.txt`)).resolves.toBe("last-minute\n");
		} finally {
			await stop(context, workspaceId);
		}
	}, 300_000);

	it("keeps working files when the owner stops it from the panel, and asks first while a command runs", async () => {
		const { context, workspaceId, botId } = await modelOwner();
		const page = await context.newPage();
		await open(page, "/?panel=computer");
		const power = page.getByRole("button", { name: /^(Start|Stop) computer$/ });
		const says = (state: string) =>
			page.getByText(state, { exact: true }).waitFor({ timeout: 120_000 });
		try {
			await power.click();
			await says("Running");
			const command = "echo kept > notes.txt; sleep 300";
			const ran = await context.request.post(at(workspaceId, "/__test/computer/action"), {
				data: { bot: botId, task: "t1", action: { kind: "shell", command }, verdict: "allow" },
				timeout: 60_000,
			});
			expect(ran.status(), await ran.text()).toBe(200);

			await power.click();
			const asks = page.getByRole("dialog", { name: "Stop the computer?" });
			await asks.getByText("A bot is using it.").waitFor();
			await asks.getByRole("button", { name: "Stop computer" }).click();
			await says("Stopped");
			await expect(status(context, workspaceId)).resolves.toMatchObject({ computer: "stopped" });

			await power.click();
			await says("Running");
			const container = await containerOf(workspaceId);
			await expect(asShell(container, `cat /work/${botId}/notes.txt`)).resolves.toBe("kept\n");
		} finally {
			await stop(context, workspaceId);
		}
	}, 300_000);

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
			await useScreen({ action: "read" });
			await useScreen({ action: "click", x: 400, y: 58 });
			await useScreen({ action: "type", text: "file:///etc/hostname" });
			await useScreen({ action: "key", key: "Return" });
			await useScreen({ action: "read" });
			await replyToNextWorkersAiTurn({ deltas: ["Done."] });
			await post(context, workspaceId, botId, "Open the file.");

			const answers = await toolResults(accountId);
			expect(answers[3]).toMatch(/outside the web/);
			expect(answers[4]).toContain("about:blank");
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
			bob.context.request.put(at(alice.workspaceId, "/hosts/example.com")),
			bob.context.request.delete(at(alice.workspaceId, "/hosts/example.com")),
			bob.context.request.get(at(alice.workspaceId, "/sites")),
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
