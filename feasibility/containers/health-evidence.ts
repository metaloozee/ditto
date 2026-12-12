// Evidence entries for the shared computer's browser health (#37), in the
// docs/feasibility/evidence.md format. No entry may hold a cookie, token or account identifier.
import type { WebSocketSession } from "../egress/probes.ts";
import type { Memory } from "./checks.ts";
import { assertClean, redactUrl } from "./redact.ts";

const ROUTE =
	"headed Chromium on Cloudflare Containers behind the workspace's egress filter, owned by the `Workspace` Durable Object, driven through the run-key gated Worker";
const day = (at: Date) => at.toISOString().slice(0, 10);
const time = (at: Date) => at.toISOString().slice(11, 16);
const mib = (value: number | null | undefined) =>
	value === null || value === undefined ? "unknown" : `${Math.round(value)} MiB`;
const seconds = (ms: number) => `${Math.round(ms / 1000)} s`;
const minutes = (ms: number) => `${(ms / 60_000).toFixed(1)} min`;
/** The instance's memory ceiling: the cgroup limit, or what the instance reports in total. */
const ceiling = (memory: Memory) => memory.limitMib ?? memory.memTotalMib;

function render(entry: {
	heading: string;
	at: Date;
	route: string;
	expected: string;
	observed: string;
	outcome: string;
	fallback?: string;
}): string {
	const text = [
		`#### ${day(entry.at)} · ${entry.heading} · ${entry.outcome}`,
		"",
		`- **Route:** ${entry.route}`,
		`- **Date:** ${day(entry.at)}, ${time(entry.at)} UTC`,
		"- **Network origin:** Cloudflare container",
		`- **Expected:** ${entry.expected}`,
		`- **Observed:** ${entry.observed}`,
		"- **Retries:** _none_",
		`- **Fallback:** ${entry.fallback ?? (entry.outcome === "pass" ? "none needed" : "_owner to name_")}`,
		"",
	].join("\n");
	assertClean(text);
	return text;
}

export function idleEntry(run: {
	at: Date;
	instanceType: string;
	heldMs: number;
	/** Still running when the hold was released. */
	survivedHold: boolean;
	/** From the last use to the first status that showed it stopped; null if it never stopped. */
	idleSurvivedMs: number | null;
	waitedMs: number;
	pollMs: number;
}): string {
	const stopped = run.idleSurvivedMs !== null;
	return render({
		heading: `idle instance stops only when nothing holds or uses it on \`${run.instanceType}\``,
		at: run.at,
		route: `${ROUTE}. A task hold, with nothing using the instance and the owner's command reading only the Durable Object's status, which neither touches nor keeps the instance. Then the hold is released`,
		expected:
			"the instance stays up for the whole hold (longer than the object's 5-minute `sleepAfter` and Cloudflare's own idle stop), then the object stops it about 5 minutes after the release",
		observed: `held ${minutes(run.heldMs)}: ${run.survivedHold ? "still running at release" : "stopped during the hold"}. After release: ${stopped ? `stopped ${seconds(run.idleSurvivedMs ?? 0)} after its last use (status read every ${seconds(run.pollMs)})` : `still running after ${minutes(run.waitedMs)}`}.`,
		outcome: run.survivedHold && stopped ? "pass" : "fail",
	});
}

export function capacityEntry(run: {
	at: Date;
	instanceType: string;
	url: string;
	steps: { screens: number; alive: boolean; memory: Memory }[];
}): string {
	let fits = 0;
	for (const step of run.steps) {
		const limit = ceiling(step.memory);
		if (!step.alive || limit === null || step.memory.currentMib > 0.9 * limit) break;
		fits = step.screens;
	}
	const table = run.steps
		.map(
			(s) =>
				`${s.screens} extra: ${mib(s.memory.currentMib)} of ${mib(ceiling(s.memory))}, ${s.alive ? "all alive" : "a screen or the main Chrome died"}`,
		)
		.join("; ");
	return render({
		heading: `screens per instance on \`${run.instanceType}\``,
		at: run.at,
		route: `${ROUTE}. Beside the main screen, the instance opens one more screen at a time (its own Xvfb display and Chrome profile, loading \`${redactUrl(run.url)}\`), waits 30 s and samples memory`,
		expected:
			"a count of screens that stay alive with instance memory under 90% of its ceiling; the decision record commits capacity from this",
		observed: `${table}. **Screens that fit:** ${fits} beside the main screen (${fits + 1} in all).`,
		outcome: "pass",
	});
}

export function socketEntry(run: {
	at: Date;
	holdMs: number;
	farEnd: string;
	active: WebSocketSession;
	idle: { opened: boolean; openForMs: number; openAtEnd: boolean; closeCode: number | null };
	upgradeAllowed: boolean;
}): string {
	const { active, idle } = run;
	const pass =
		active.opened &&
		active.openAtEnd &&
		active.closeCode === null &&
		active.openForMs >= run.holdMs &&
		active.echoed === active.sent &&
		run.upgradeAllowed;
	return render({
		heading: `WebSocket held ${minutes(run.holdMs)} through the filter, with its idle timeout`,
		at: run.at,
		route: `${ROUTE}. The page opens two sockets to \`wss://${run.farEnd}/\`: one pings every 10 s for the hold, one sends nothing after its greeting. The filter runs mitmproxy 12.3.1 with its default \`tcp_timeout\` of 600 s`,
		expected:
			"the active socket stays open with every ping echoed; the idle socket shows the idle timeout of the filter or the far end, if any",
		observed: `active: ${active.echoed} of ${active.sent} pings echoed, open for ${minutes(active.openForMs)}, open at end: ${active.openAtEnd}, close code ${active.closeCode ?? "none"}. Idle: ${idle.openAtEnd ? `still open after ${minutes(idle.openForMs)}` : `closed after ${seconds(idle.openForMs)} with code ${idle.closeCode ?? "none"}`}. Filter logged the WebSocket allow: ${run.upgradeAllowed ? "yes" : "no"}.`,
		outcome: pass ? "pass" : "fail",
	});
}
