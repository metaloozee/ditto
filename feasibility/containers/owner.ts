// Owner commands for Chrome and the egress filter on Cloudflare Containers (#32), and its health
// (#37). Live: they deploy to the owner's Cloudflare account, which must be on Workers Paid, and
// run billed instances.
//   pnpm feasibility:containers deploy --spending-cap-set [--instance standard-1]
//   pnpm feasibility:containers checks [--ws-hold-ms 65000]   allow, deny, fence, WebSocket, HTTP/2, sandbox
//   pnpm feasibility:containers idle [--hold-minutes 8]       held, then released until it stops
//   pnpm feasibility:containers screens [--max 6]             screens per instance
//   pnpm feasibility:containers socket [--minutes 30]         a long WebSocket and the idle timeout
//   pnpm feasibility:containers stop [ws-cloud-trial|ws-trial]
//   pnpm feasibility:containers destroy
// Progress goes to stderr. Evidence entries go to stdout. `--worker-url` points the commands at
// another stage, such as `alchemy dev`, with its run key in TRIAL_RUN_KEY.
import { rm } from "node:fs/promises";
import path from "node:path";
import { parseArgs } from "node:util";

import { WEBSOCKET_PAGE, type WebSocketSession } from "../egress/probes.ts";
import {
	alchemy,
	configDir,
	deployedUrl,
	runKey,
	savedRunKey,
	type Stack,
} from "../owner-stage.ts";
import { Tab } from "./cdp.ts";
import {
	CHECK_WORKSPACE,
	type Decision,
	type Memory,
	renderChecks,
	runChecks,
	type Started,
} from "./checks.ts";
import { capacityEntry, idleEntry, socketEntry } from "./health-evidence.ts";
import { serveLoopback } from "./loopback.ts";

const STACK: Stack = {
	dir: import.meta.dirname,
	name: "ditto-containers-trial",
	stage: "containers-trial",
};
const runKeyFile = path.join(configDir, "containers-run-key");
const INSTANCE_TYPES = ["lite", "basic", "standard-1", "standard-2", "standard-3", "standard-4"];
const SLOT = "Desktop provider > Browser health on the shared computer (#37)";
// echo.websocket.org ends every connection at about 10 minutes. From the home network on
// 2026-11-24 this one held a busy and a silent socket for 36, so an early close is not the far end.
const LONG_SOCKET_HOST = "echo.websocket.in";

const log = (message: string) => console.error(`[containers] ${message}`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const { positionals, values } = parseArgs({
	allowPositionals: true,
	options: {
		"worker-url": { type: "string" },
		"spending-cap-set": { type: "boolean", default: false },
		instance: { type: "string", default: "standard-1" },
		"ws-hold-ms": { type: "string", default: "65000" },
		"hold-minutes": { type: "string", default: "8" },
		"wait-minutes": { type: "string", default: "15" },
		max: { type: "string", default: "6" },
		url: { type: "string", default: "https://example.com/" },
		minutes: { type: "string", default: "30" },
	},
});

async function target() {
	const url = values["worker-url"] ?? (await deployedUrl(STACK));
	if (!url)
		throw new Error("The Containers stage isn't deployed. Run: pnpm feasibility:containers deploy");
	const key =
		process.env.TRIAL_RUN_KEY ??
		(await savedRunKey(runKeyFile, "pnpm feasibility:containers deploy"));
	const local = ["localhost", "127.0.0.1"].includes(new URL(url).hostname);
	const raw = (pathname: string, method = "GET") =>
		fetch(new URL(pathname, url), { method, headers: { "x-trial-key": key } });
	const call = async (pathname: string, method = "GET") => {
		const response = await raw(pathname, method);
		if (!response.ok)
			throw new Error(`${method} ${pathname}: ${response.status} ${await response.text()}`);
		return response;
	};
	const json = async <T>(pathname: string, method = "GET") =>
		(await (await call(pathname, method)).json()) as T;
	return { url, key, local, raw, call, json };
}

type Target = Awaited<ReturnType<typeof target>>;
type Status = {
	running: boolean;
	holds: string[];
	lastActivityAt?: number;
};

const decisionsOf = (t: Target, workspace: string) => async () =>
	(await (await t.call(`/w/${workspace}/control/decisions`)).text())
		.split("\n")
		.filter((line) => line.startsWith("{"))
		.map((line) => JSON.parse(line) as Decision);

async function start(t: Target, workspace: string): Promise<Started> {
	log(`Starting ${workspace}. A cold start can include pulling the image…`);
	const started = await t.json<Started>(`/w/${workspace}/start`, "POST");
	log(
		started.startupMs === undefined
			? `${workspace} was already running.`
			: `Ready in ${started.startupMs} ms on ${started.instanceType}.`,
	);
	return started;
}

const stopInstance = (t: Target, workspace: string) => t.call(`/w/${workspace}/stop`, "POST");

async function deploy() {
	if (!values["spending-cap-set"]) {
		log("Set a spending cap first. Containers bill memory, CPU and disk above the included");
		log("amount and Chrome uses a lot of memory. In the Cloudflare dashboard, add a billing");
		log("budget alert on Workers Paid usage, then rerun with --spending-cap-set.");
		log(
			"See Desktop provider > Cloudflare Containers trial (#32) in docs/feasibility/decision-record.md.",
		);
		process.exit(2);
	}
	const instance = values.instance ?? "standard-1";
	if (!INSTANCE_TYPES.includes(instance))
		throw new Error(`--instance must be one of ${INSTANCE_TYPES.join(", ")}`);
	log(
		`Deploying to your Cloudflare account with ${instance} instances, at most 2, each destroyed after 60 minutes.`,
	);
	const code = await alchemy(STACK, "deploy", {
		TRIAL_RUN_KEY: await runKey(runKeyFile),
		INSTANCE_TYPE: instance,
	});
	if (code !== 0) process.exit(code);
	log(`Deployed to ${await deployedUrl(STACK)}. Run pnpm feasibility:containers checks.`);
}

async function checks() {
	const t = await target();
	// Always a cold start, so the startup time is comparable between runs.
	await stopInstance(t, CHECK_WORKSPACE);
	const started = await start(t, CHECK_WORKSPACE);
	const at = new Date();
	// DevTools hands back WebSocket URLs on 127.0.0.1:9222, so the doorway must listen there.
	const devtools = await serveLoopback({
		workerUrl: t.url,
		workspace: CHECK_WORKSPACE,
		route: "devtools",
		port: 9222,
		key: t.key,
	});
	try {
		const results = await runChecks(
			{
				devtools: devtools.url,
				decisions: decisionsOf(t, CHECK_WORKSPACE),
				control: async (p) => (await t.call(`/w/${CHECK_WORKSPACE}/control${p}`)).json(),
			},
			started,
			{ holdMs: Number(values["ws-hold-ms"]), log },
		);
		log(
			"Paste these entries under Desktop provider > Cloudflare Containers trial (#32) in docs/feasibility/decision-record.md:",
		);
		process.stdout.write(renderChecks(results, { at, local: t.local }));
	} finally {
		await devtools.close();
		await stopInstance(t, CHECK_WORKSPACE);
		log(`Stopped ${CHECK_WORKSPACE}.`);
	}
}

async function idle() {
	const t = await target();
	const at = new Date();
	const pollMs = 15_000;
	const heldMs = Number(values["hold-minutes"]) * 60_000;
	const waitMs = Number(values["wait-minutes"]) * 60_000;
	const status = () => t.json<Status>(`/w/${CHECK_WORKSPACE}/status`);
	await stopInstance(t, CHECK_WORKSPACE);
	const opened = await start(t, CHECK_WORKSPACE);
	try {
		await t.call(`/w/${CHECK_WORKSPACE}/hold/task`, "POST");
		log(`Holding for ${values["hold-minutes"]} minutes. Nothing uses the instance meanwhile.`);
		let survivedHold = true;
		for (const began = Date.now(); Date.now() - began < heldMs; await sleep(pollMs)) {
			if (!(await status()).running) {
				survivedHold = false;
				break;
			}
		}
		if (survivedHold) await t.call(`/w/${CHECK_WORKSPACE}/hold/task`, "DELETE");
		log("Released. Nothing uses the instance now; reading only the Durable Object's status…");
		let idleSurvivedMs: number | null = null;
		const released = Date.now();
		while (survivedHold && Date.now() - released < waitMs) {
			await sleep(pollMs);
			const now = await status();
			if (!now.running) {
				idleSurvivedMs = Date.now() - (now.lastActivityAt ?? released);
				break;
			}
		}
		log(`Paste this entry under ${SLOT} > Idle stops:`);
		process.stdout.write(
			idleEntry({
				at,
				instanceType: opened.instanceType,
				heldMs,
				survivedHold,
				idleSurvivedMs,
				waitedMs: Date.now() - released,
				pollMs,
			}),
		);
	} finally {
		await stopInstance(t, CHECK_WORKSPACE);
	}
}

async function screens() {
	const t = await target();
	const at = new Date();
	const max = Number(values.max);
	const url = values.url ?? "https://example.com/";
	await stopInstance(t, CHECK_WORKSPACE);
	const opened = await start(t, CHECK_WORKSPACE);
	const steps: { screens: number; alive: boolean; memory: Memory }[] = [];
	try {
		await t.call(`/w/${CHECK_WORKSPACE}/hold/task`, "POST");
		for (let n = 1; n <= max; n++) {
			log(`Opening screen ${n} beside the main one…`);
			await t.call(`/w/${CHECK_WORKSPACE}/control/screens?url=${encodeURIComponent(url)}`, "POST");
			await sleep(30_000);
			const memory = await t.json<Memory>(`/w/${CHECK_WORKSPACE}/control/memory`);
			const list = await t.json<{ alive: boolean }[]>(`/w/${CHECK_WORKSPACE}/control/screens`);
			const main = await t.raw(`/w/${CHECK_WORKSPACE}/control/ready`).then(
				(r) => r.ok,
				() => false,
			);
			const alive = main && list.every((screen) => screen.alive);
			steps.push({ screens: n, alive, memory });
			const ceiling = memory.limitMib ?? memory.memTotalMib ?? Infinity;
			if (!alive || memory.currentMib > 0.9 * ceiling) break;
		}
		log(`Paste this entry under ${SLOT} > Screens per instance:`);
		process.stdout.write(capacityEntry({ at, instanceType: opened.instanceType, url, steps }));
	} finally {
		await stopInstance(t, CHECK_WORKSPACE);
	}
}

/** Two sockets: one pings every 10 s for the hold, one stays silent after opening. */
const longSocketProbe = (holdMs: number) => `(() => {
	const blank = () => ({ opened: false, greeting: null, sent: 0, echoed: 0, openForMs: 0, openAtEnd: false, closeCode: null });
	const out = { active: blank(), idle: blank(), result: null };
	window.__longSocket = out;
	const a = new WebSocket("wss://${LONG_SOCKET_HOST}/");
	const i = new WebSocket("wss://${LONG_SOCKET_HOST}/");
	let aStart = 0, iStart = 0, timer;
	const send = () => { a.send("ping " + out.active.sent); out.active.sent++; };
	a.onmessage = ({ data }) => { if (String(data).startsWith("ping ")) out.active.echoed++; else out.active.greeting ??= "greeting"; };
	a.onclose = (e) => { out.active.closeCode = e.code; out.active.openForMs = Date.now() - aStart; clearInterval(timer); };
	i.onopen = () => { out.idle.opened = true; iStart = Date.now(); };
	i.onclose = (e) => { out.idle.closeCode = e.code; out.idle.openForMs = Date.now() - iStart; };
	a.onopen = () => {
		out.active.opened = true;
		aStart = Date.now();
		send();
		timer = setInterval(send, 10000);
		setTimeout(() => {
			clearInterval(timer);
			setTimeout(() => {
				// A socket that closed early keeps the time its close handler recorded.
				if (a.readyState === WebSocket.OPEN) { out.active.openForMs = Date.now() - aStart; out.active.openAtEnd = true; }
				if (i.readyState === WebSocket.OPEN) { out.idle.openForMs = Date.now() - iStart; out.idle.openAtEnd = true; }
				out.result = JSON.parse(JSON.stringify({ active: out.active, idle: out.idle }));
				a.close();
				i.close();
			}, 3000);
		}, ${holdMs});
	};
	return true;
})()`;

async function socket() {
	const t = await target();
	const at = new Date();
	const holdMs = Number(values.minutes) * 60_000;
	await stopInstance(t, CHECK_WORKSPACE);
	await start(t, CHECK_WORKSPACE);
	const devtools = await serveLoopback({
		workerUrl: t.url,
		workspace: CHECK_WORKSPACE,
		route: "devtools",
		port: 9222,
		key: t.key,
	});
	const tab = await Tab.open(devtools.url);
	try {
		await t.call(`/w/${CHECK_WORKSPACE}/hold/task`, "POST");
		const before = (await decisionsOf(t, CHECK_WORKSPACE)()).length;
		await tab.goto(WEBSOCKET_PAGE);
		await tab.evaluate(longSocketProbe(holdMs));
		log(`Holding two WebSockets for ${values.minutes} minutes…`);
		type Result = { active: WebSocketSession; idle: WebSocketSession };
		let result: Result | null = null;
		while (!result) {
			// Polling keeps the DevTools socket through the Worker busy; a silent one could be cut.
			await sleep(15_000);
			result = await tab.evaluate<Result | null>("window.__longSocket.result");
		}
		const upgradeAllowed = (await decisionsOf(t, CHECK_WORKSPACE)())
			.slice(before)
			.some(
				(d) => d.host === LONG_SOCKET_HOST && d.method === "WEBSOCKET" && d.decision === "allow",
			);
		log(`Paste this entry under ${SLOT} > Long sessions:`);
		process.stdout.write(
			socketEntry({ at, holdMs, farEnd: LONG_SOCKET_HOST, ...result, upgradeAllowed }),
		);
	} finally {
		tab.close();
		await devtools.close();
		await stopInstance(t, CHECK_WORKSPACE);
	}
}

async function stop(workspace = CHECK_WORKSPACE) {
	await stopInstance(await target(), workspace);
	log(`Destroyed the ${workspace} instance.`);
}

async function destroy() {
	// The stack declaration still runs on destroy, so it needs values. They never reach Cloudflare.
	const code = await alchemy(STACK, "destroy", {
		TRIAL_RUN_KEY: "unused",
	});
	const now = new Date().toISOString();
	if (code === 0) await rm(runKeyFile, { force: true });
	log("Paste this entry under the trial's Teardown slot:");
	process.stdout.write(
		[
			"",
			`#### ${now.slice(0, 10)} · Containers trial stage torn down · ${code === 0 ? "pass" : "fail"}`,
			"",
			`- **Date:** ${now.slice(0, 10)}, ${now.slice(11, 16)} UTC`,
			`- **Command:** \`pnpm feasibility:containers destroy\`, \`alchemy destroy --stage ${STACK.stage}\` exited ${code}`,
			`- **Removed:** Worker \`ditto-${STACK.stage}-workspaces\`, its Workspace namespace, the container application and image, and the run key.`,
			"",
		].join("\n"),
	);
	if (code !== 0) process.exit(code);
}

const [name, arg] = positionals;
if (name === "deploy") await deploy();
else if (name === "checks") await checks();
else if (name === "idle") await idle();
else if (name === "screens") await screens();
else if (name === "socket") await socket();
else if (name === "stop") await stop(arg);
else if (name === "destroy") await destroy();
else {
	console.error(
		"Usage: pnpm feasibility:containers deploy --spending-cap-set [--instance standard-1] | checks [--ws-hold-ms 65000] | idle [--hold-minutes 8] | screens [--max 6] | socket [--minutes 30] | stop [workspace] | destroy",
	);
	process.exit(2);
}
