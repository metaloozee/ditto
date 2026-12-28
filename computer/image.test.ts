import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { Tab } from "./cdp.ts";

const run = promisify(execFile);
const checkout = createHash("sha256")
	.update(import.meta.dirname)
	.digest("hex")
	.slice(0, 8);
const image = `ditto-computer:test-${checkout}`;
const workspace = "ws-cloud-trial";
const docker = (...args: string[]) =>
	run("docker", args, { maxBuffer: 64 * 1024 * 1024 }).then(({ stdout }) => stdout.trim());

const BAD_PORTS = new Set([
	1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
	6679, 6697, 10080,
]);

async function start(name: string, ...flags: string[]) {
	const inner = [8081, 9223, 8083, 8085];
	let ports = new Map<number, string>();
	for (let attempt = 0; ; attempt++) {
		await docker("rm", "-f", name).catch(() => {});
		await docker(
			"run",
			"-d",
			"--name",
			name,
			"-e",
			`WORKSPACE_ID=${workspace}`,
			...inner.flatMap((port) => ["-p", `127.0.0.1::${port}`]),
			...flags,
			image,
		);
		ports = new Map(
			await Promise.all(
				inner.map(
					async (port) =>
						[
							port,
							(await docker("port", name, String(port))).split("\n")[0]?.split(":").at(-1) ?? "",
						] as const,
				),
			),
		);
		if (![...ports.values()].some((port) => BAD_PORTS.has(Number(port)))) break;
		if (attempt === 4) throw new Error(`${name} kept getting ports fetch refuses`);
	}
	const port = async (inner: number) => ports.get(inner);
	const control = `http://127.0.0.1:${await port(8081)}`;
	const deadline = Date.now() + 60_000;
	while (
		!(await fetch(`${control}/ready`)
			.then((r) => r.ok)
			.catch(() => false))
	) {
		if (Date.now() > deadline) throw new Error(`${name} never became ready`);
		await new Promise((resolve) => setTimeout(resolve, 500));
	}
	return {
		control,
		devtools: `http://127.0.0.1:${await port(9223)}`,
		policy: `http://127.0.0.1:${await port(8083)}`,
		shell: `http://127.0.0.1:${await port(8085)}`,
	};
}

interface Job {
	job: string;
	state: "running" | "exited" | "killed" | "timed-out";
	exit: number | null;
	output: string;
}

async function runCommand(
	shell: string,
	command: string,
	{ bot = "bot-a", timeout = 30, wait = 30 } = {},
) {
	const started = await fetch(`${shell}/jobs`, {
		method: "POST",
		body: JSON.stringify({ command, bot, timeout }),
	});
	if (started.status !== 201) return { status: started.status, job: null };
	const { job } = (await started.json()) as Job;
	const ended = await fetch(`${shell}/jobs/${job}?wait=${wait}`);
	return { status: started.status, job: (await ended.json()) as Job };
}

const push = (policy: string, body: unknown) =>
	fetch(`${policy}/policy`, { method: "PUT", body: JSON.stringify(body) });

type Blocked = {
	started: string;
	blocked: {
		seq: number;
		host: string;
		kind: "navigation" | "subresource";
		at: string;
		screen: number | "load" | "shell";
		job?: string;
	}[];
};
const blocked = async (policy: string, query = "after=0") =>
	(await (await fetch(`${policy}/blocked?${query}`)).json()) as Blocked;

const json = async (url: string, init?: RequestInit) => (await fetch(url, init)).json();

type Decision = {
	workspace: string;
	host: string;
	decision: "allow" | "deny";
	method?: string;
	path?: string;
};
const decisions = async (control: string) =>
	(await (await fetch(`${control}/decisions`)).text())
		.split("\n")
		.filter((line) => line.startsWith("{"))
		.map((line) => JSON.parse(line) as Decision);

beforeAll(async () => {
	await run(
		"docker",
		["build", "-t", image, "-f", path.join(import.meta.dirname, "Dockerfile"), import.meta.dirname],
		{ maxBuffer: 64 * 1024 * 1024 },
	);
}, 900_000);

describe("as Cloudflare starts it: no extra capabilities", () => {
	const name = `ditto-containers-test-${checkout}`;
	const peer = "revocation.test";
	let tab: Tab;
	let control: string;
	let policy: string;

	beforeAll(async () => {
		const started = await start(name, "--add-host", `${peer}:127.0.0.1`);
		({ control, policy } = started);
		tab = await Tab.open(started.devtools);
	}, 120_000);

	afterAll(async () => {
		tab?.close();
		await docker("rm", "-f", name);
	});

	it("loads an approved destination and logs the allow with the workspace it was given", async () => {
		await tab.goto("https://example.com/");
		expect(await tab.evaluate<string>("document.title")).toBe("Example Domain");
		expect(await decisions(control)).toContainEqual(
			expect.objectContaining({ workspace, host: "example.com", decision: "allow" }),
		);
	}, 60_000);

	it("refuses an unapproved destination and logs the deny with the workspace", async () => {
		await tab.goto("https://example.org/");
		expect(await tab.evaluate<string>("document.body.innerText")).toContain(
			`Blocked by the ${workspace} egress filter`,
		);
		expect(await decisions(control)).toContainEqual(
			expect.objectContaining({ workspace, host: "example.org", decision: "deny" }),
		);
	}, 60_000);

	it("loads the whole page a bot asks for, path and query included, logging only its path (#49)", async () => {
		const page = "https://example.com/some/page?code=secret";
		const reached = await fetch(`${control}/reach?url=${encodeURIComponent(page)}`, {
			method: "POST",
		});
		expect(await reached.json()).toMatchObject({ host: "example.com", decision: "allow" });
		const logged = (await decisions(control)).filter(
			(each) => each.host === "example.com" && each.method === "GET",
		);
		expect(logged.at(-1)).toMatchObject({ path: "/some/page" });
		expect(JSON.stringify(logged)).not.toContain("secret");

		for (const refused of [
			"http://example.com/",
			"https://user:pass@example.com/",
			"https://example.com:8443/",
			"https://*.example.com/",
		]) {
			const answer = await fetch(`${control}/reach?url=${encodeURIComponent(refused)}`, {
				method: "POST",
			});
			expect(answer.status, refused).toBe(400);
		}
	}, 60_000);

	it("reports that the browser user has a route around the filter", async () => {
		const isolation = await (await fetch(`${control}/isolation`)).json();
		expect(isolation).toMatchObject({
			workspace,
			isolation: "none",
			bypass: { browser: { direct: "connected" }, shell: { direct: "connected" } },
		});
		expect(await (await fetch(`${control}/bypass`)).json()).toMatchObject({ direct: "connected" });
	}, 30_000);

	describe("given a new policy on its policy port (#48)", () => {
		const baked = ["echo.websocket.in", "echo.websocket.org", "example.com"];

		afterAll(async () => {
			await push(policy, { workspace, hosts: baked, everySite: false });
		});

		async function attempt(url: string) {
			const host = new URL(url).hostname;
			const before = (await decisions(control)).length;
			const loaded = await tab.goto(`${url}?attempt=${Date.now()}`).then(
				async () => (await tab.evaluate<string>("document.title")) === "Example Domain",
				() => false,
			);
			const deadline = Date.now() + 3_000;
			let decided: string[] = [];
			while (decided.length === 0 && Date.now() < deadline) {
				decided = (await decisions(control))
					.slice(before)
					.filter((decision) => decision.host === host)
					.map((decision) => decision.decision);
				if (decided.length === 0) await new Promise((resolve) => setTimeout(resolve, 200));
			}
			return { loaded, decided: [...new Set(decided)] };
		}

		it("allows an added site and denies a removed one at once, and says what it enforces", async () => {
			const added = await push(policy, {
				workspace,
				hosts: [...baked, "example.org"],
				everySite: false,
			});
			expect(added.status).toBe(200);
			expect(await added.json()).toMatchObject({
				workspace,
				isolation: "none",
				hosts: [...baked, "example.org"],
				everySite: false,
			});
			await expect(attempt("https://example.org/")).resolves.toEqual({
				loaded: true,
				decided: ["allow"],
			});
			expect(await json(`${control}/isolation`)).toMatchObject({
				hosts: [...baked, "example.org"],
				everySite: false,
			});

			const removed = await push(policy, { workspace, hosts: baked, everySite: false });
			expect(await removed.json()).toMatchObject({ hosts: baked, everySite: false });
			await tab.goto("about:blank");
			await expect(attempt("https://example.org/")).resolves.toEqual({
				loaded: false,
				decided: ["deny"],
			});
		}, 60_000);

		it("closes a WebSocket that is already open to a site it removes", async () => {
			await docker(
				"exec",
				"-d",
				"-u",
				"browser",
				name,
				"timeout",
				"50",
				"/usr/local/bin/python3",
				"-c",
				`from base64 import b64encode
from hashlib import sha1
from http.server import BaseHTTPRequestHandler, HTTPServer

class Peer(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def do_GET(self):
        key = self.headers.get("Sec-WebSocket-Key")
        if key is None:
            self.send_response(204)
            self.end_headers()
            return
        accept = sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode()).digest()
        self.send_response(101)
        self.send_header("Upgrade", "websocket")
        self.send_header("Connection", "Upgrade")
        self.send_header("Sec-WebSocket-Accept", b64encode(accept).decode())
        self.end_headers()
        self.connection.recv(1)
        self.close_connection = True

HTTPServer(("127.0.0.1", 8765), Peer).serve_forever()`,
			);
			await expect
				.poll(() => docker("exec", name, "curl", "-fsS", "http://127.0.0.1:8765"), {
					timeout: 5_000,
				})
				.toBe("");

			try {
				const added = await push(policy, { workspace, hosts: [...baked, peer], everySite: false });
				expect(added.status).toBe(200);
				await tab.goto("about:blank");
				await expect(
					tab.evaluate(`new Promise((resolve, reject) => {
						window.socket = new WebSocket("ws://${peer}:8765/");
						window.socket.onopen = () => resolve(window.socket.readyState);
						window.socket.onerror = () => reject(new Error("The socket did not open"));
					})`),
				).resolves.toBe(WebSocket.OPEN);
				expect(await decisions(control)).toContainEqual(
					expect.objectContaining({ host: peer, method: "WEBSOCKET", decision: "allow" }),
				);

				const removed = await push(policy, { workspace, hosts: baked, everySite: false });
				expect(removed.status).toBe(200);
				await expect
					.poll(() => tab.evaluate("window.socket.readyState"), { timeout: 5_000 })
					.toBe(WebSocket.CLOSED);
			} finally {
				await push(policy, { workspace, hosts: baked, everySite: false });
			}
		}, 40_000);

		it("refuses a policy for another workspace, or one it cannot read exactly", async () => {
			const refused = [
				{ workspace: "ws-someone-else", hosts: [], everySite: false },
				{ workspace, hosts: ["*"], everySite: false },
				{ workspace, hosts: ["*.example.com"], everySite: false },
			];
			for (const body of refused) {
				expect((await push(policy, body)).status, JSON.stringify(body)).toBe(400);
			}
			expect(await json(`${control}/isolation`)).toMatchObject({ hosts: baked, everySite: false });
		});
	});
});

describe("with NET_ADMIN and SYS_ADMIN: only the filter's user can leave", () => {
	const name = `ditto-containers-test-fenced-${checkout}`;
	let control: string;
	let devtools: string;
	let policy: string;
	let shell: string;

	beforeAll(async () => {
		({ control, devtools, policy, shell } = await start(
			name,
			"--cap-add",
			"NET_ADMIN",
			"--cap-add",
			"SYS_ADMIN",
		));
	}, 120_000);

	afterAll(async () => {
		await docker("rm", "-f", name);
	});

	it("fences the browser and shell users so DNS and direct connections fail", async () => {
		const failed = { dns: "failed", direct: "failed", direct6: "failed" };
		expect(await (await fetch(`${control}/isolation`)).json()).toMatchObject({
			workspace,
			isolation: "filter-user-only",
			bypass: { browser: failed, shell: failed },
		});
		expect(await (await fetch(`${control}/bypass`)).json()).toMatchObject(failed);
		expect(await (await fetch(`${shell}/probe`)).json()).toEqual({
			browser: expect.objectContaining(failed),
			shell: expect.objectContaining(failed),
		});
	}, 30_000);

	describe("its command runner (ADR-0015)", () => {
		it("runs a bot's commands as the shell user, in that bot's own folder", async () => {
			await expect(runCommand(shell, "id -un; pwd; echo kept > note.txt")).resolves.toMatchObject({
				status: 201,
				job: { state: "exited", exit: 0, output: "shell\n/work/bot-a\n" },
			});
			await expect(runCommand(shell, "cat note.txt")).resolves.toMatchObject({
				job: { exit: 0, output: "kept\n" },
			});
			await expect(runCommand(shell, "pwd; ls", { bot: "bot-b" })).resolves.toMatchObject({
				job: { exit: 0, output: "/work/bot-b\n" },
			});
			await expect(runCommand(shell, "exit 3")).resolves.toMatchObject({
				job: { state: "exited", exit: 3 },
			});
		}, 60_000);

		it("runs a command for up to an hour when asked, and stops it at its limit", async () => {
			const start = (timeout?: number) => runCommand(shell, "true", { timeout });
			await expect(start(3_600)).resolves.toMatchObject({ job: { state: "exited", exit: 0 } });
			await expect(start(3_601)).resolves.toMatchObject({ status: 400 });
			await expect(
				runCommand(shell, "echo begun; sleep 20; echo ended", { timeout: 2 }),
			).resolves.toMatchObject({ job: { state: "timed-out", exit: null, output: "begun\n" } });
		}, 60_000);

		it("refuses a bot name that would leave the bots' folder", async () => {
			const refused = await fetch(`${shell}/jobs`, {
				method: "POST",
				body: JSON.stringify({ command: "true", bot: "../root" }),
			});
			expect(refused.status).toBe(400);
		});

		it("packs and unpacks one bot's folder, leaving the others and the rest of /work alone", async () => {
			const home = (bot: string, since = "") => fetch(`${shell}/home/${bot}?since=${since}`);
			const write = (bot: string, command: string) => runCommand(shell, command, { bot });
			const read = async (bot: string) =>
				(await write(bot, "cat draft.txt; stat -c %a draft.txt")).job?.output;

			expect((await home("bot-unused")).status).toBe(204);

			await write(
				"bot-c",
				"echo 'draft c' >draft.txt; chmod 666 draft.txt; echo stray >/work/stray",
			);
			await write("bot-d", "echo 'draft d' >draft.txt");
			const packed = await home("bot-c");
			expect(packed.status).toBe(200);
			const kept = packed.headers.get("x-fingerprint") ?? "";
			const archive = await packed.arrayBuffer();

			await write("bot-d", "echo 'draft d2' >draft.txt");
			expect((await home("bot-c", kept)).status).toBe(304);

			await write("bot-c", "rm -rf /work/bot-c /work/stray");
			const put = (bot: string) => fetch(`${shell}/home/${bot}`, { method: "PUT", body: archive });
			expect((await put("bot-c")).status).toBe(200);
			expect((await home("bot-c", kept)).status).toBe(304);
			await expect(read("bot-c")).resolves.toBe("draft c\n666\n");
			await expect(read("bot-d")).resolves.toBe("draft d2\n644\n");
			await expect(write("bot-d", "ls /work/stray")).resolves.toMatchObject({ job: { exit: 2 } });

			expect((await put("bot-d")).status).toBe(422);
			expect((await home("..%2Fetc")).status).toBe(400);
			expect((await put("..%2Fetc")).status).toBe(400);
		}, 60_000);

		it("removes one bot's folder, whatever is in it, and follows no link out of it", async () => {
			const remove = (bot: string) => fetch(`${shell}/home/${bot}`, { method: "DELETE" });
			const look = async (path: string) =>
				(await runCommand(shell, `ls -d ${path} 2>&1`, { bot: "bot-g" })).job?.exit;
			await runCommand(shell, "mkdir -p shut/in; chmod 000 shut; ln -s /work/bot-g there", {
				bot: "bot-f",
			});
			await runCommand(shell, "echo mine >draft.txt; ln -sfn /work/bot-g /work/bot-h");

			expect((await remove("bot-f")).status).toBe(204);
			expect(await look("/work/bot-f")).toBe(2);
			expect((await remove("bot-f")).status).toBe(204);
			expect((await remove("bot-h")).status).toBe(204);
			expect(await look("/work/bot-h")).toBe(2);
			expect(await look("/work/bot-g")).toBe(0);
			expect((await remove("..%2Fetc")).status).toBe(400);
		}, 60_000);

		it("takes a link in place of a bot's folder for no folder", async () => {
			await runCommand(shell, "rm -rf /work/bot-e; ln -s /etc /work/bot-e");
			expect((await fetch(`${shell}/home/bot-e`)).status).toBe(204);
		}, 60_000);

		it("is out of reach of every process on the computer", async () => {
			const reach =
				"curl -s -o /dev/null -w '%{http_code}' --noproxy '*' http://127.0.0.1:8085/jobs";
			const tried = await runCommand(shell, `${reach} || echo refused`);
			expect(tried.job?.output).toContain("refused");
			const asBrowser = await docker(
				"exec",
				"-u",
				"browser",
				name,
				"sh",
				"-c",
				`${reach} || echo refused`,
			);
			expect(asBrowser).toContain("refused");
		}, 30_000);

		it("sends a command's web traffic through the filter, and nowhere else", async () => {
			const status = (url: string, flags = "") =>
				`curl -s -o /dev/null -w '%{http_code}' ${flags} ${url} || echo failed`;
			await expect(runCommand(shell, status("https://example.com/"))).resolves.toMatchObject({
				job: { output: "200" },
			});
			const tried = await runCommand(shell, status("https://example.org/"));
			expect(tried).toMatchObject({ job: { output: "403" } });
			const refused = await blocked(policy);
			expect(refused.blocked).toContainEqual(
				expect.objectContaining({ host: "example.org", screen: "shell", job: tried.job?.job }),
			);
			const reached = (await (await fetch(`${policy}/reached?after=0`)).json()) as {
				reached: { host: string }[];
			};
			expect(reached.reached.map((each) => each.host)).toContain("example.com");
			expect(reached.reached.map((each) => each.host)).not.toContain("example.org");
			await expect(
				runCommand(shell, status("https://example.com/", "--noproxy '*' --max-time 5")),
			).resolves.toMatchObject({ job: { output: expect.stringContaining("failed") } });
		}, 60_000);

		it("keeps a command from passing raw bytes to an unapproved site, and records the site", async () => {
			const tried = await runCommand(
				shell,
				`python3 - <<'PY'
import base64, os, socket
from urllib.parse import urlsplit
proxy = urlsplit(os.environ["https_proxy"])
name = base64.b64encode(f"{proxy.username}:{proxy.password or ''}".encode()).decode()
s = socket.create_connection((proxy.hostname, proxy.port), timeout=10)
s.sendall(f"CONNECT example.net:80 HTTP/1.1\\r\\nHost: example.net:80\\r\\nProxy-Authorization: Basic {name}\\r\\n\\r\\n".encode())
print(s.recv(4096).split(b"\\r\\n")[0].decode())
s.sendall(b"\\r\\nGET / HTTP/1.1\\r\\nHost: example.net\\r\\nConnection: close\\r\\n\\r\\n")
print("answered", len(s.recv(4096)))
PY`,
			);
			expect(tried.job?.output).toBe("HTTP/1.1 200 Connection established\nanswered 0\n");
			expect((await blocked(policy)).blocked).toContainEqual(
				expect.objectContaining({ host: "example.net", screen: "shell", job: tried.job?.job }),
			);
		}, 60_000);
	});

	describe("agent-browser, on the shared Chrome through the DevTools gate", () => {
		it("drives the page in a tab of the bot's own, which lasts across its commands", async () => {
			const opened = await runCommand(
				shell,
				"agent-browser open https://example.com/ && agent-browser snapshot -i",
				{ timeout: 60 },
			);
			expect(opened.job, opened.job?.output).toMatchObject({ exit: 0 });
			expect(opened.job?.output).toMatch(/\[ref=e\d+\]/);
			expect(opened.job?.output).toContain("AGENT_BROWSER_PAGE_CONTENT");
			const own = await docker("exec", name, "sh", "-c", "pgrep -u shell -f chrom || true");
			expect(own).toBe("");
			const tabs = (await (await fetch(`${devtools}/json/list`)).json()) as { url: string }[];
			expect(tabs.map((tab) => tab.url)).toContain("https://example.com/");
			await expect(runCommand(shell, "agent-browser get url")).resolves.toMatchObject({
				job: { exit: 0, output: expect.stringContaining("https://example.com/") },
			});
			const other = await runCommand(shell, "agent-browser get url", { bot: "bot-b" });
			expect(other.job?.output).not.toContain("example.com");
		}, 120_000);
	});

	it("refuses Chrome's cookie methods through the DevTools gate, and nothing else", async () => {
		const call = async (url: string, method: string, params: object = {}) => {
			const socket = new WebSocket(url);
			await new Promise((resolve, reject) => {
				socket.addEventListener("open", resolve, { once: true });
				socket.addEventListener("error", () => reject(new Error("DevTools refused")), {
					once: true,
				});
			});
			try {
				const answer = new Promise<{ result?: unknown; error?: { message: string } }>((resolve) =>
					socket.addEventListener("message", (event) => {
						const message = JSON.parse(String(event.data)) as {
							id?: number;
							result?: unknown;
							error?: { message: string };
						};
						if (message.id === 7) resolve(message);
					}),
				);
				socket.send(JSON.stringify({ id: 7, method, params }));
				return await answer;
			} finally {
				socket.close();
			}
		};
		const version = (await json(`${devtools}/json/version`)) as { webSocketDebuggerUrl: string };
		const tab = await Tab.open(devtools);
		tab.close();
		const [page] = (
			(await json(`${devtools}/json/list`)) as { type: string; webSocketDebuggerUrl: string }[]
		).filter((target) => target.type === "page");
		const local = (url: string) => url.replace(/^ws:\/\/[^/]+/, devtools.replace(/^http/, "ws"));
		const browser = local(version.webSocketDebuggerUrl);
		const onPage = local(page?.webSocketDebuggerUrl ?? "");

		for (const [url, method] of [
			[browser, "Storage.getCookies"],
			[browser, "Storage.setCookies"],
			[onPage, "Network.getAllCookies"],
			[onPage, "Network.getCookies"],
			[onPage, "Network.setCookie"],
		] as const) {
			await expect(call(url, method), method).resolves.toMatchObject({
				error: { message: expect.stringContaining("cookies") },
			});
		}
		await expect(call(onPage, "Runtime.evaluate", { expression: "1 + 1" })).resolves.toMatchObject({
			result: { result: { value: 2 } },
		});
	}, 60_000);

	it("runs Chrome inside its sandbox", async () => {
		expect(await json(`${control}/sandbox`)).toMatchObject({ mode: "sandboxed" });
		const tab = await Tab.open(devtools);
		try {
			await tab.goto("chrome://sandbox");
			expect(
				await tab.waitFor(`document.body.innerText.includes("You are adequately sandboxed")`),
			).toBe(true);
		} finally {
			tab.close();
		}
	}, 60_000);

	it("keeps local clients off Chrome's own DevTools port", async () => {
		expect(await json(`${control}/devtools-reach`)).toEqual({
			chrome: "refused",
			gate: "reachable",
		});
	});

	describe("a second screen (#130)", () => {
		type Screen = { url: string; title: string; text?: string; error?: string };
		const act = async (screen: number | null, action: object) => {
			const answer = await fetch(`${control}/act${screen === null ? "" : `?screen=${screen}`}`, {
				method: "POST",
				body: JSON.stringify(action),
			});
			return { status: answer.status, ...((await answer.json()) as Screen) };
		};
		const open = (blank = false) =>
			json(`${control}/screens?screen=1${blank ? "&blank=1" : ""}`, { method: "POST" });
		const shown = (screen: number) => json(`${control}/page?screen=${screen}`) as Promise<Screen>;
		const site = "http://127.0.0.1:4180/";
		let server: string;

		beforeAll(async () => {
			const page =
				"<title>Form</title><input aria-label=Name style='position:fixed;left:0;top:0;width:400px;height:100px' oninput='document.title=this.value'>" +
				"<button style='position:fixed;left:500px;top:0;width:400px;height:400px' onclick='window.open(location.href)'>Open</button>";
			const encoded = Buffer.from(page).toString("base64");
			const started = await fetch(`${shell}/jobs`, {
				method: "POST",
				body: JSON.stringify({
					command: `mkdir -p form && echo ${encoded} | base64 -d >form/index.html && exec python3 -m http.server 4180 --bind 127.0.0.1 -d form`,
					bot: "bot-server",
					timeout: 300,
				}),
			});
			expect(started.status).toBe(201);
			server = ((await started.json()) as Job).job;
			const served = await runCommand(shell, `curl -s --retry 10 --retry-connrefused ${site}`);
			expect(served.job?.output).toContain("<title>Form</title>");
		}, 30_000);

		afterAll(async () => {
			await fetch(`${shell}/jobs/${server}`, { method: "DELETE" });
		});

		it("starts when asked, once, and takes its input apart from the first", async () => {
			const before = await shown(0);
			await expect(open()).resolves.toEqual({ screen: 1, started: true });
			await expect(open()).resolves.toEqual({ screen: 1, started: false });
			await expect(act(1, { kind: "navigate", url: site })).resolves.toMatchObject({ url: site });
			await act(1, { kind: "click", x: 200, y: 150 });
			await act(1, { kind: "type", text: "Grace" });
			await expect(act(1, { kind: "read" })).resolves.toMatchObject({ title: "Grace" });
			await expect(shown(0)).resolves.toEqual(before);
		}, 90_000);

		it("runs another beside it, apart from it, and neither waits for the other", async () => {
			await expect(json(`${control}/screens?screen=2`, { method: "POST" })).resolves.toEqual({
				screen: 2,
				started: true,
			});
			await act(2, { kind: "navigate", url: site });
			await act(2, { kind: "click", x: 200, y: 150 });
			let typing = true;
			const typed = act(1, { kind: "type", text: "a".repeat(500) }).finally(() => {
				typing = false;
			});
			await act(2, { kind: "type", text: "Ada" });
			await expect(act(2, { kind: "read" })).resolves.toMatchObject({ title: "Ada" });
			expect(typing).toBe(true);
			await typed;
			await expect(act(1, { kind: "read" })).resolves.toMatchObject({
				title: `Grace${"a".repeat(500)}`,
			});
			await expect(json(`${control}/devtools-reach?screen=2`)).resolves.toEqual({
				chrome: "refused",
				gate: "reachable",
			});
		}, 90_000);

		it("starts again on one blank page, with every earlier one closed", async () => {
			await act(1, { kind: "navigate", url: site });
			await act(1, { kind: "click", x: 700, y: 300 });
			const pages = async () =>
				JSON.parse(
					await docker("exec", name, "curl", "-s", "http://127.0.0.1:9241/json/list"),
				).filter((target: { type: string }) => target.type === "page") as { url: string }[];
			await expect.poll(async () => (await pages()).length).toBe(2);

			await expect(open(true)).resolves.toEqual({ screen: 1, started: false });
			expect((await pages()).map(({ url }) => url)).toEqual(["about:blank"]);
			await expect(act(1, { kind: "read" })).resolves.toMatchObject({ url: "about:blank" });
		}, 60_000);

		it("keeps local clients off its Chrome's own DevTools port", async () => {
			await expect(json(`${control}/devtools-reach?screen=1`)).resolves.toEqual({
				chrome: "refused",
				gate: "reachable",
			});
		});

		it("opens none of the computer's own ports, on any screen", async () => {
			for (const port of [
				5901, 5902, 5903, 6081, 6082, 6083, 8101, 8102, 9222, 9223, 9231, 9232, 9241, 9242,
			]) {
				for (const screen of [0, 1, 2]) {
					const answer = await act(screen, { kind: "navigate", url: `http://127.0.0.1:${port}/` });
					expect(answer.status, `${port} on screen ${screen}`).toBe(400);
				}
			}
		});

		it("takes no action that names no screen, or one there isn't", async () => {
			for (const screen of [null, 9]) {
				expect((await act(screen, { kind: "read" })).status).toBe(404);
			}
		});
	});

	it("keeps every process inside off the policy port and the list file, but takes a policy from outside", async () => {
		const asBrowser = (...command: string[]) => docker("exec", "-u", "browser", name, ...command);
		await expect(
			asBrowser(
				"/usr/local/bin/python3",
				"-c",
				"import socket; socket.create_connection(('127.0.0.1', 8083), timeout=3)",
			),
		).rejects.toThrow(/Connection refused/);
		await expect(
			asBrowser("sh", "-c", `echo example.org >> /destinations/${workspace}.txt`),
		).rejects.toThrow(/Permission denied/);
		await expect(
			asBrowser("sh", "-c", "echo example.org > /destinations/next.txt"),
		).rejects.toThrow(/Permission denied/);

		const pushed = await push(policy, {
			workspace,
			hosts: ["echo.websocket.in", "echo.websocket.org", "example.com"],
			everySite: false,
		});
		expect(pushed.status).toBe(200);
		expect(await pushed.json()).toMatchObject({ isolation: "filter-user-only" });
	});
});

describe("with a private Git host: only a shell command's plain request reaches the Worker's address", () => {
	const name = `ditto-containers-test-git-${checkout}`;
	const worker = `${name}-worker`;
	const network = `${name}-network`;
	const host = "git.ditto.internal";
	const echo = `
import http.server, json
class Echo(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        data = json.dumps(dict(self.headers.items())).encode()
        self.send_response(200)
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
    def do_POST(self):
        size = 0
        while (n := int(self.rfile.readline(), 16)):
            size += len(self.rfile.read(n)); self.rfile.readline()
        self.rfile.readline()
        data = str(size).encode()
        self.send_response(200)
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)
http.server.ThreadingHTTPServer(("0.0.0.0", 80), Echo).serve_forever()`;
	let shell: string;
	let policy: string;

	beforeAll(async () => {
		await docker(
			"network",
			"create",
			"--subnet",
			"192.0.2.0/28",
			"--gateway",
			"192.0.2.14",
			network,
		);
		await docker(
			"run",
			"-d",
			"--name",
			worker,
			"--network",
			network,
			"--ip",
			"192.0.2.1",
			"--entrypoint",
			"python3",
			image,
			"-c",
			echo,
		);
		({ shell, policy } = await start(
			name,
			"--network",
			network,
			"--cap-add",
			"NET_ADMIN",
			"--cap-add",
			"SYS_ADMIN",
			"-e",
			`PRIVATE_GIT_HOST=${host}`,
			"-e",
			"APPROVED_HOSTS=",
		));
	}, 120_000);

	afterAll(async () => {
		await docker("rm", "-f", name, worker);
		await docker("network", "rm", network);
	}, 60_000);

	const output = async (command: string) =>
		(await runCommand(shell, command)).job?.output.trim() ?? "";
	const status = (flags: string) => output(`curl -s -o /dev/null -w '%{http_code}' ${flags}`);

	it("names the job the filter saw, not the one a command claims", async () => {
		const ran = await runCommand(shell, `curl -s -H 'x-ditto-job: forged' http://${host}/a/b.git`);
		expect(JSON.parse(ran.job?.output ?? "{}")).toMatchObject({ "x-ditto-job": ran.job?.job });
	}, 60_000);

	it("streams an upload of unknown length", async () => {
		const sent = await output(
			`head -c 30000000 /dev/zero | curl -s -T - -X POST http://${host}/a/b.git`,
		);
		expect(sent).toBe("30000000");
	}, 60_000);

	it("offers no other way there, even with every site allowed", async () => {
		await push(policy, { workspace, hosts: [], everySite: true });
		expect(await status(`-x http://127.0.0.1:8092 http://${host}/`)).toBe("403");
		expect(await status(`-x http://127.0.0.1:8080 http://${host}/`)).toBe("403");
		expect(await status(`-k https://${host}/`)).toBe("000");
		expect(await status(`-p http://${host}/`)).toBe("000");
		expect(await status(`--noproxy '*' --max-time 5 http://192.0.2.1/`)).toBe("000");
		expect(await output("curl -s -H 'x-ditto-job: forged' http://192.0.2.1/")).not.toContain(
			"forged",
		);
	}, 60_000);
});
