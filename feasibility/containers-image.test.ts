// The Cloudflare Containers image (#32) under local Docker: one image holds the #27 filter and the
// #29 headed desktop, because a Container instance runs one image. The runtime passes only
// WORKSPACE_ID; the image must hand it to the filter and the filter must log it. #37 adds Chrome's
// sandbox, the DevTools gate that take-over locks, memory sampling and extra screens.
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { promisify } from "node:util";

import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";

import { Tab } from "./takeover/cdp.ts";

const run = promisify(execFile);
// One tag and container name per checkout, so worktrees running this suite at once never share.
const checkout = createHash("sha256")
	.update(import.meta.dirname)
	.digest("hex")
	.slice(0, 8);
const image = `ditto-feasibility-containers:test-${checkout}`;
const workspace = "ws-cloud-trial";
const docker = (...args: string[]) =>
	run("docker", args, { maxBuffer: 64 * 1024 * 1024 }).then(({ stdout }) => stdout.trim());

/**
 * The ports above 1024 on the Fetch standard's bad-port list, which Node's fetch refuses before
 * it connects. Docker may publish a container port on any of them.
 */
const BAD_PORTS = new Set([
	1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669,
	6679, 6697, 10080,
]);

/** Starts the image with ports on loopback only and returns its control and DevTools URLs. */
async function start(name: string, ...flags: string[]) {
	const inner = [8081, 9223, 8082, 8083, 8084, 8085];
	let ports = new Map<number, string>();
	// Docker picks each host port; one fetch would refuse means starting again on others.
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
		gate: `http://127.0.0.1:${await port(8082)}`,
		policy: `http://127.0.0.1:${await port(8083)}`,
		hold: `http://127.0.0.1:${await port(8084)}`,
		shell: `http://127.0.0.1:${await port(8085)}`,
	};
}

interface Job {
	job: string;
	state: "running" | "exited" | "killed" | "timed-out";
	exit: number | null;
	output: string;
}

/**
 * Runs `command` for `bot` on the command runner's own port, as the Workspace object does, and
 * waits up to `wait` seconds for it to end.
 */
async function runCommand(
	shell: string,
	command: string,
	{ bot = "bot-a", generation = 0, timeout = 30, wait = 30 } = {},
) {
	const started = await fetch(`${shell}/jobs`, {
		method: "POST",
		body: JSON.stringify({ command, bot, generation, timeout }),
	});
	if (started.status !== 201) return { status: started.status, job: null };
	const { job } = (await started.json()) as Job;
	const ended = await fetch(`${shell}/jobs/${job}?wait=${wait}`);
	return { status: started.status, job: (await ended.json()) as Job };
}

/** Sends the filter a policy on its own port, as the Workspace object does. */
const push = (policy: string, body: unknown) =>
	fetch(`${policy}/policy`, { method: "PUT", body: JSON.stringify(body) });

type Blocked = {
	started: string;
	blocked: {
		seq: number;
		host: string;
		kind: "navigation" | "subresource";
		at: string;
		screen: number | "load";
	}[];
};
/** The filter's refused hosts on its policy port, as the Workspace object reads them. */
const blocked = async (policy: string, query = "after=0") =>
	(await (await fetch(`${policy}/blocked?${query}`)).json()) as Blocked;

type Sample = {
	at: number;
	memory: { currentMib: number };
	chromePssMib: number;
	desktop: Record<string, boolean>;
	oomKills: number;
};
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
		[
			"build",
			"-t",
			image,
			"-f",
			path.join(import.meta.dirname, "containers/Dockerfile"),
			import.meta.dirname,
		],
		{ maxBuffer: 64 * 1024 * 1024 },
	);
}, 900_000);

describe("as Cloudflare starts it: no extra capabilities", () => {
	let tab: Tab;
	let control: string;
	let policy: string;

	beforeAll(async () => {
		const started = await start(`ditto-containers-test-${checkout}`);
		({ control, policy } = started);
		tab = await Tab.open(started.devtools);
	}, 120_000);

	afterAll(async () => {
		tab?.close();
		await docker("rm", "-f", `ditto-containers-test-${checkout}`);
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

		// Only a page on an exact host goes: no other scheme, no credentials, no port.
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

	it("says where each refusal came from: a bot's page load, or Chrome on its screen (#49)", async () => {
		const before = await blocked(policy);
		const after = `started=${before.started}&after=${Math.max(0, ...before.blocked.map((each) => each.seq))}`;

		const asked = await fetch(
			`${control}/reach?url=${encodeURIComponent("https://example.org/inbox")}`,
			{
				method: "POST",
			},
		);
		expect(await asked.json()).toMatchObject({ decision: "deny" });
		await tab.goto("https://example.net/");
		// The same host refused from both is two records, one per source.
		await fetch(`${control}/reach?url=${encodeURIComponent("https://example.net/")}`, {
			method: "POST",
		});

		const navigations = (await blocked(policy, after)).blocked.filter(
			(each) => each.kind === "navigation",
		);
		expect(navigations.map(({ host, screen }) => ({ host, screen }))).toEqual(
			expect.arrayContaining([
				{ host: "example.org", screen: "load" },
				{ host: "example.net", screen: 0 },
				{ host: "example.net", screen: "load" },
			]),
		);
		expect(navigations).toHaveLength(3);
	}, 60_000);

	it("reports refused page loads and a page's refused requests on its policy port, each with its kind (#49)", async () => {
		const before = await blocked(policy);
		const after = `started=${before.started}&after=${Math.max(0, ...before.blocked.map((each) => each.seq))}`;

		await tab.goto("https://example.com/");
		await tab.evaluate(`new Promise((resolve) => {
			const image = new Image();
			image.onload = image.onerror = () => resolve(true);
			image.src = "https://example.net/pixel.png";
		})`);
		await tab.goto("https://example.org/");
		// The Workspace object loads a page through the control port.
		const reached = await fetch(`${control}/reach?host=www.example.org`, { method: "POST" });
		expect(await reached.json()).toMatchObject({ decision: "deny" });

		const since = await blocked(policy, after);
		expect(since.started).toBe(before.started);
		expect(since.blocked).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					host: "example.net",
					kind: "subresource",
					at: expect.any(String),
				}),
				expect.objectContaining({ host: "example.org", kind: "navigation" }),
				expect.objectContaining({ host: "www.example.org", kind: "navigation" }),
			]),
		);
		// Chromium's own requests and the page's image are never navigations.
		expect(
			since.blocked.filter((each) => each.kind === "navigation").map((each) => each.host),
		).toEqual(expect.arrayContaining(["example.org", "www.example.org"]));
		expect(since.blocked.filter((each) => each.kind === "navigation")).toHaveLength(2);
		// Records from before the cursor stay out.
		expect(since.blocked.every((each) => before.blocked.every((old) => old.seq < each.seq))).toBe(
			true,
		);

		// A cursor from another start of the filter reads from the beginning.
		const restarted = await blocked(policy, "started=an-earlier-start&after=100000");
		expect(restarted.blocked.length).toBeGreaterThanOrEqual(since.blocked.length);
	}, 60_000);

	it("reports that the browser user has a route around the filter", async () => {
		// Without NET_ADMIN the image cannot fence the browser user, so it says so rather than
		// pretending. On Cloudflare this result decides whether filtered traffic is suitable.
		const isolation = await (await fetch(`${control}/isolation`)).json();
		// Probed as the browser user and as the user bots' shell commands run as, at start.
		expect(isolation).toMatchObject({
			workspace,
			isolation: "none",
			bypass: { browser: { direct: "connected" }, shell: { direct: "connected" } },
		});
		expect(await (await fetch(`${control}/bypass`)).json()).toMatchObject({ direct: "connected" });
	}, 30_000);

	it("reports the memory the instance is using", async () => {
		const memory = (await (await fetch(`${control}/memory`)).json()) as Record<string, number>;
		expect(memory.currentMib).toBeGreaterThan(50);
	});

	it("runs Chrome without its sandbox only when the instance allows none, and says why", async () => {
		// Docker's default seccomp profile and capabilities refuse both the user-namespace and the
		// SUID sandbox, so Chrome would not start sandboxed.
		expect(await json(`${control}/sandbox`)).toMatchObject({
			mode: "none",
			reason: expect.stringMatching(/sandbox|namespace/i),
		});
		expect(await tab.evaluate<number>("1 + 1")).toBe(2);
	});

	it("samples memory and the desktop's processes every few seconds", async () => {
		await new Promise((resolve) => setTimeout(resolve, 7_000));
		const samples = (await json(`${control}/samples`)) as Sample[];

		expect(samples.length).toBeGreaterThanOrEqual(2);
		const last = samples.at(-1);
		expect(last?.memory.currentMib).toBeGreaterThan(50);
		expect(last?.chromePssMib).toBeGreaterThan(50);
		expect(last?.desktop).toEqual({ Xvfb: true, x11vnc: true, websockify: true, chromium: true });
		expect(last?.oomKills).toBe(0);
	}, 30_000);

	it("opens another screen with its own Chrome on its own display, whose refusals name it", async () => {
		const before = await blocked(policy);
		const after = `started=${before.started}&after=${Math.max(0, ...before.blocked.map((each) => each.seq))}`;
		const opened = await fetch(
			`${control}/screens?url=${encodeURIComponent("https://www.example.net/")}`,
			{
				method: "POST",
			},
		);
		expect(await opened.json()).toMatchObject({ screens: 1 });
		await new Promise((resolve) => setTimeout(resolve, 5_000));

		expect(await json(`${control}/screens`)).toEqual([
			expect.objectContaining({ display: 1, alive: true }),
		]);
		await expect
			.poll(async () => (await blocked(policy, after)).blocked)
			.toContainEqual(
				expect.objectContaining({ host: "www.example.net", kind: "navigation", screen: 1 }),
			);
	}, 30_000);

	it("says when any local process can reach Chrome's DevTools port", async () => {
		// Without NET_ADMIN nothing can keep a bot's process off 127.0.0.1:9222.
		expect(await json(`${control}/devtools-reach`)).toMatchObject({ chrome: "reachable" });
	});

	describe("given a new policy on its policy port (#48)", () => {
		const baked = ["echo.websocket.in", "echo.websocket.org", "example.com"];

		afterAll(async () => {
			await push(policy, { workspace, hosts: baked, everySite: false });
		});

		/**
		 * Loads `url` and reports whether the page arrived and what the filter decided for its host
		 * meanwhile. A refused host may fail at CONNECT or, inside a tunnel Chrome reuses, get the
		 * filter's 403 page; either way the page doesn't load and the filter logs a deny.
		 */
		async function attempt(url: string) {
			const host = new URL(url).hostname;
			const before = (await decisions(control)).length;
			// A fresh query each time, so Chrome can't answer from its cache.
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
			await tab.goto("https://example.com/");
			await tab.evaluate(`new Promise((resolve, reject) => {
				window.socket = new WebSocket("wss://echo.websocket.org/");
				window.socket.onopen = () => resolve(true);
				window.socket.onerror = () => reject(new Error("The socket did not open"));
			})`);

			const removed = await push(policy, {
				workspace,
				hosts: baked.filter((host) => host !== "echo.websocket.org"),
				everySite: false,
			});
			expect(await removed.json()).toMatchObject({ closed: expect.any(Number) });
			expect(
				await tab.evaluate<number>(`new Promise((resolve) => {
					if (window.socket.readyState === WebSocket.CLOSED) resolve(WebSocket.CLOSED);
					window.socket.onclose = () => resolve(WebSocket.CLOSED);
					setTimeout(() => resolve(window.socket.readyState), 5000);
				})`),
			).toBe(3);
			// The page's own approved tunnel is left alone.
			expect(await tab.evaluate<string>("document.title")).toBe("Example Domain");
		}, 60_000);

		it("allows every site, and denies again once a list comes back", async () => {
			const all = await push(policy, { workspace, hosts: baked, everySite: true });
			expect(await all.json()).toMatchObject({ hosts: baked, everySite: true });
			await expect(attempt("https://example.net/")).resolves.toEqual({
				loaded: true,
				decided: ["allow"],
			});
			expect(await json(`${control}/isolation`)).toMatchObject({ hosts: baked, everySite: true });

			await push(policy, { workspace, hosts: baked, everySite: false });
			await tab.goto("about:blank");
			await expect(attempt("https://example.net/")).resolves.toEqual({
				loaded: false,
				decided: ["deny"],
			});
		}, 60_000);

		it("refuses a policy for another workspace, or one it cannot read exactly", async () => {
			const refused = [
				{ workspace: "ws-someone-else", hosts: [], everySite: false },
				{ workspace, hosts: ["*"], everySite: false },
				{ workspace, hosts: ["*.example.com"], everySite: false },
				{ workspace, hosts: ["Example.com"], everySite: false },
				{ workspace, hosts: baked },
				"not a policy",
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
	let gate: string;
	let policy: string;
	let hold: string;
	let shell: string;

	beforeAll(async () => {
		// Cloudflare granted NET_ADMIN in #32. SYS_ADMIN is what alchemy dev grants; whether
		// Cloudflare grants it too is what the sandbox check on the paid stage answers.
		({ control, devtools, gate, policy, hold, shell } = await start(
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
		// The command runner runs both probes again whenever the Workspace object asks.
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
			// Another bot starts in its own folder.
			await expect(runCommand(shell, "pwd; ls", { bot: "bot-b" })).resolves.toMatchObject({
				job: { exit: 0, output: "/work/bot-b\n" },
			});
			await expect(runCommand(shell, "exit 3")).resolves.toMatchObject({
				job: { state: "exited", exit: 3 },
			});
			await expect(runCommand(shell, "git --version")).resolves.toMatchObject({
				job: { exit: 0, output: expect.stringMatching(/^git version /) },
			});
		}, 60_000);

		it("refuses a bot name that isn't one", async () => {
			for (const bot of ["../root", "", "bot a", "A".repeat(80)]) {
				const refused = await fetch(`${shell}/jobs`, {
					method: "POST",
					body: JSON.stringify({ command: "true", bot, generation: 0 }),
				});
				expect(refused.status, bot).toBe(400);
			}
		});

		it("is out of reach of every process on the computer", async () => {
			const reach =
				"curl -s -o /dev/null -w '%{http_code}' --noproxy '*' http://127.0.0.1:8085/jobs";
			const tried = await runCommand(shell, `${reach} || echo refused`);
			expect(tried.job?.output).toContain("refused");
			// The browser user, standing in for a page or a process Chrome started.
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

		it("keeps a bot's commands off the take-over screen, which noVNC still reaches", async () => {
			// curl exits 7 when the connection is refused; anything else means it got through.
			const tryPort = (port: number) =>
				`curl -s -o /dev/null -m 3 telnet://127.0.0.1:${port} </dev/null; [ $? -eq 7 ] && echo refused || echo reached`;
			for (const port of [6080, 5900]) {
				await expect(runCommand(shell, tryPort(port)), String(port)).resolves.toMatchObject({
					job: { output: "refused\n" },
				});
			}
			// noVNC runs as the browser user and must still reach x11vnc.
			const asBrowser = await docker("exec", "-u", "browser", name, "sh", "-c", tryPort(5900));
			expect(asBrowser.trim()).toBe("reached");
		}, 60_000);

		it("sends a command's web traffic through the filter, and nowhere else", async () => {
			const status = (url: string, flags = "") =>
				`curl -s -o /dev/null -w '%{http_code}' ${flags} ${url} || echo failed`;
			await expect(runCommand(shell, status("https://example.com/"))).resolves.toMatchObject({
				job: { output: "200" },
			});
			// Not an approved site: the filter refuses it, and records it as the shell's.
			await expect(runCommand(shell, status("https://example.org/"))).resolves.toMatchObject({
				job: { output: "403" },
			});
			const refused = await blocked(policy);
			expect(refused.blocked).toContainEqual(
				expect.objectContaining({ host: "example.org", screen: "shell" }),
			);
			// What it reached is recorded as the shell's, so its turn counts as having read it.
			const reached = (await (await fetch(`${policy}/reached?after=0`)).json()) as {
				started: string;
				latest: number;
				reached: { seq: number; host: string }[];
			};
			expect(reached.reached.map((each) => each.host)).toContain("example.com");
			expect(reached.reached.map((each) => each.host)).not.toContain("example.org");
			const later = await fetch(
				`${policy}/reached?after=${reached.latest}&started=${reached.started}`,
			);
			await expect(later.json()).resolves.toMatchObject({ reached: [] });
			// Around the filter, the fence refuses it.
			await expect(
				runCommand(shell, status("https://example.com/", "--noproxy '*' --max-time 5")),
			).resolves.toMatchObject({ job: { output: expect.stringContaining("failed") } });
		}, 60_000);

		it("ends a command and everything it started once its time is up", async () => {
			const ran = await runCommand(shell, "sleep 300 & sleep 300; echo never", {
				timeout: 1,
				wait: 10,
			});
			expect(ran.job).toMatchObject({ state: "timed-out" });
			expect(ran.job?.output).not.toContain("never");
			const left = await docker("exec", name, "sh", "-c", "pgrep -u shell sleep || true");
			expect(left).toBe("");
		}, 30_000);

		it("stops a running command when asked", async () => {
			const started = await fetch(`${shell}/jobs`, {
				method: "POST",
				body: JSON.stringify({ command: "sleep 300", bot: "bot-a", generation: 0, timeout: 60 }),
			});
			const { job } = (await started.json()) as Job;
			expect((await fetch(`${shell}/jobs/${job}`, { method: "DELETE" })).status).toBe(200);
			const ended = (await (await fetch(`${shell}/jobs/${job}?wait=10`)).json()) as Job;
			expect(ended.state).toBe("killed");
		}, 30_000);

		it("caps what it answers of a long output, keeping its start and end", async () => {
			const ran = await runCommand(shell, "seq 1 200000");
			expect(ran.job?.exit).toBe(0);
			expect(ran.job?.output.length).toBeLessThan(40_000);
			expect(ran.job?.output.startsWith("1\n2\n3\n")).toBe(true);
			expect(ran.job?.output.trimEnd().endsWith("199999\n200000")).toBe(true);
			expect(ran.job).toMatchObject({ truncated: true });
		}, 30_000);

		it("refuses commands while the owner holds the screen, and those sent before a hand-back", async () => {
			const put = (generation: number, holder: string) =>
				fetch(`${hold}/hold`, { method: "PUT", body: JSON.stringify({ generation, holder }) });
			try {
				expect((await put(1, "owner")).status).toBe(200);
				await expect(runCommand(shell, "true", { generation: 1 })).resolves.toMatchObject({
					status: 409,
				});
				expect((await put(2, "bot")).status).toBe(200);
				await expect(runCommand(shell, "true", { generation: 0 })).resolves.toMatchObject({
					status: 409,
				});
				await expect(runCommand(shell, "true", { generation: 2 })).resolves.toMatchObject({
					status: 201,
					job: { exit: 0 },
				});
			} finally {
				await put(0, "bot");
			}
		}, 30_000);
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
			// What the page says comes back marked as the page's.
			expect(opened.job?.output).toContain("AGENT_BROWSER_PAGE_CONTENT");
			// The shared Chrome took it: no browser of the shell user's own, and the tab is Chrome's.
			const own = await docker("exec", name, "sh", "-c", "pgrep -u shell -f chrom || true");
			expect(own).toBe("");
			const tabs = (await (await fetch(`${devtools}/json/list`)).json()) as { url: string }[];
			expect(tabs.map((tab) => tab.url)).toContain("https://example.com/");
			// A later command finds the same tab.
			await expect(runCommand(shell, "agent-browser get url")).resolves.toMatchObject({
				job: { exit: 0, output: expect.stringContaining("https://example.com/") },
			});
			// Another bot's session is a tab of its own.
			const other = await runCommand(shell, "agent-browser get url", { bot: "bot-b" });
			expect(other.job?.output).not.toContain("example.com");
		}, 120_000);

		it("loses the browser while take-over locks the gate", async () => {
			// As a bot's shell reaches it: through the gate, in a session of its own.
			const reach = () =>
				docker(
					"exec",
					"-u",
					"shell",
					"-e",
					"AGENT_BROWSER_CDP=9223",
					"-e",
					"HOME=/home/shell",
					name,
					"sh",
					"-c",
					"agent-browser --session lock-check --pin-tab get url >/dev/null 2>&1 && echo reached || echo refused",
				);
			expect(await reach()).toContain("reached");
			expect((await fetch(`${gate}/lock`, { method: "POST" })).ok).toBe(true);
			try {
				expect(await reach()).toContain("refused");
			} finally {
				await fetch(`${gate}/unlock`, { method: "POST" });
			}
		}, 60_000);
	});

	it("fills a saved login only into a page on its own origin (#88)", async () => {
		const login = { username: "owner@example.com", password: "correct-horse-7781" };
		const fill = (origin: string) =>
			fetch(`${control}/fill`, { method: "POST", body: JSON.stringify({ origin, ...login }) });
		const fields = "[document.getElementById('u').value, document.getElementById('p').value]";
		// A tab of its own, as a bot's agent-browser session opens one.
		const newTab = async (url: string) =>
			(
				(await (await fetch(`${devtools}/json/new?${url}`, { method: "PUT" })).json()) as {
					id: string;
				}
			).id;
		const closeTab = (id: string) => fetch(`${devtools}/json/close/${id}`);
		// Earlier tests' agent-browser tabs may sit on example.com too: one tab there is the case here.
		const pages = (
			(await json(`${devtools}/json/list`)) as { id: string; type: string; url: string }[]
		).filter((target) => target.type === "page");
		const onExample = pages.filter((page) => page.url.startsWith("https://example.com"));
		for (const page of onExample.slice(onExample.length === pages.length ? 1 : 0)) {
			await closeTab(page.id);
		}
		const tab = await Tab.open(devtools);
		try {
			await tab.goto("https://example.com/");
			await tab.evaluate(
				`document.body.insertAdjacentHTML("beforeend", '<form><input id="u" type="email"><input id="p" type="password"></form>')`,
			);

			for (const origin of ["https://example.org", "https://example.com.evil.example"]) {
				const refused = await fill(origin);
				expect(refused.status, origin).toBe(409);
			}
			expect(await tab.evaluate<string[]>(fields)).toEqual(["", ""]);

			// A tab opened after it, as another bot's would be, doesn't hide it.
			const later = await newTab("about:blank");
			try {
				const found = await fetch(
					`${control}/page?origin=${encodeURIComponent("https://example.com")}`,
				);
				expect(found.status).toBe(200);
				await expect(found.json()).resolves.toMatchObject({ url: "https://example.com/" });
				const none = await fetch(
					`${control}/page?origin=${encodeURIComponent("https://example.net")}`,
				);
				expect(none.status).toBe(404);
			} finally {
				await closeTab(later);
			}

			const filled = await fill("https://example.com");
			expect(filled.status).toBe(200);
			const answer = await filled.text();
			expect(answer).not.toContain(login.password);
			expect(JSON.parse(answer)).toEqual({ filled: ["username", "password"] });
			expect(await tab.evaluate<string[]>(fields)).toEqual([login.username, login.password]);

			// Two tabs on the origin: which one is meant is unclear, so neither is filled.
			const twin = await newTab("https://example.com/");
			try {
				await expect
					.poll(async () => (await fill("https://example.com")).status, { timeout: 15_000 })
					.toBe(409);
			} finally {
				await closeTab(twin);
			}
		} finally {
			tab.close();
		}
	}, 90_000);

	it("refuses Chrome's cookie methods through the DevTools gate, and nothing else", async () => {
		/** Sends one DevTools command on `url`'s WebSocket and answers Chrome's reply, or the gate's. */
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
		// Through the gate's own address, as agent-browser and control.py reach it.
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
		await expect(call(browser, "Browser.getVersion")).resolves.toMatchObject({
			result: { product: expect.any(String) },
		});
	}, 60_000);

	it("still loads approved destinations through the filter", async () => {
		const tab = await Tab.open(devtools);
		try {
			await tab.goto("https://example.com/");
			expect(await tab.evaluate<string>("document.title")).toBe("Example Domain");
		} finally {
			tab.close();
		}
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

	it("keeps every local process off Chrome's own DevTools port and the gate's lock", async () => {
		// control.py runs as the browser user, standing in for a bot's process on the computer.
		expect(await json(`${control}/devtools-reach`)).toEqual({
			chrome: "refused",
			gate: "reachable",
			lock: "refused",
		});
	});

	it("keeps every process inside off the policy port and the list file, but takes a policy from outside", async () => {
		// The browser user stands in for a bot's process on the computer.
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

	it("ends every DevTools session at the lock and refuses new ones until unlock", async () => {
		const tab = await Tab.open(devtools);

		expect(await json(`${gate}/lock`, { method: "POST" })).toMatchObject({
			locked: true,
			closed: expect.any(Number),
		});
		await expect(tab.evaluate("1")).rejects.toThrow(/DevTools closed/);
		await expect(Tab.open(devtools, 2_000)).rejects.toThrow();
		expect(await json(`${control}/devtools-reach`)).toMatchObject({
			chrome: "refused",
			gate: "refused",
		});

		expect(await json(`${gate}/unlock`, { method: "POST" })).toMatchObject({ locked: false });
		const again = await Tab.open(devtools);
		expect(await again.evaluate<number>("1 + 1")).toBe(2);
		again.close();
	}, 60_000);
});
