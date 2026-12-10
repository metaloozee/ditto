// Local Docker withholds NET_ADMIN, so the real fence never passes here. These tests replace the
// instance with a synthetic one through the Workspace object's Instance seam (test stage only),
// and choose what its control port reports for isolation.
import type { BrowserContext, Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Fact, Turn } from "../../src/bot-rpc.ts";
import type { IsolationReport } from "../../src/workspace-rpc.ts";
import { continueWithGitHub, gitHubUser, newVisitor, open } from "../auth/visitor.ts";
import {
	addSpecialist,
	botStored,
	owner as modelOwner,
	post,
	send,
	streamedReply,
} from "../models/owner.ts";
import {
	replyToNextWorkersAiTurn,
	useIncluded,
	workersAiConversations,
} from "../models/workers-ai.ts";
import { fenced, NO_BYPASS, NO_ROUTE } from "./fence.ts";

interface PrivateSessions {
	available: boolean;
	reason?: string;
	detail?: string;
}

interface ComputerStatus {
	computer: "stopped" | "running";
	policy?: { workspaceId: string; hosts: string[]; everySite: boolean } | null;
	isolation?: { checkedAt: string; policy: boolean; fence: boolean; bypass: boolean } | null;
	privateSessions: PrivateSessions;
	siteSessions: { savedAt: string; sites: string[] } | null;
	files: { savedAt: string; bytes: number } | null;
	filesRestore?: "restored" | "failed" | null;
}

async function owner() {
	const visitor = await newVisitor();
	await continueWithGitHub(visitor.page, gitHubUser());
	const opened = await visitor.context.request.post("/api/workspaces/open");
	expect(opened.status()).toBe(200);
	const { workspaceId, chiefOfStaff } = (await opened.json()) as {
		workspaceId: string;
		chiefOfStaff: { id: string };
	};
	return { ...visitor, workspaceId, botId: chiefOfStaff.id };
}

const at = (workspaceId: string, path: string) => `/api/workspaces/${workspaceId}${path}`;

/** The report of an instance whose fence did not apply. */
function unfenced(workspace: string, hosts: string[] = []): IsolationReport {
	const reached = { dns: "resolved", direct: "connected" };
	const bypass = { browser: reached, shell: reached };
	return { status: 200, body: JSON.stringify({ workspace, isolation: "none", hosts, bypass }) };
}

/**
 * `unreachable`: how many asks for the report fail as a dropped connection would, first.
 * `ignoresPolicy`: the instance's filter answers a new policy without applying it.
 * `holdsPolicy`: the instance's filter waits before acknowledging each new policy.
 */
async function synthetic(
	context: BrowserContext,
	workspaceId: string,
	isolation: IsolationReport,
	unreachable = 0,
	ignoresPolicy = false,
	holdsPolicy = false,
) {
	const response = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
		data: { isolation, unreachable, ignoresPolicy, holdsPolicy },
	});
	expect(response.status(), await response.text()).toBe(204);
}

async function replaceHosts(context: BrowserContext, workspaceId: string, hosts: string[]) {
	const response = await context.request.put(at(workspaceId, "/hosts"), { data: { hosts } });
	expect(response.status(), await response.text()).toBe(200);
}

async function everySite(context: BrowserContext, workspaceId: string, on: boolean) {
	const response = await context.request.put(at(workspaceId, "/every-site"), {
		data: { everySite: on },
	});
	expect(response.status(), await response.text()).toBe(200);
	return (await response.json()) as { hosts: string[]; everySite: boolean };
}

/** The private-session gate's answer: 204 when it passes, 409 when it refuses. */
const passGate = (context: BrowserContext, workspaceId: string) =>
	context.request
		.post(at(workspaceId, "/__test/computer/private-session"))
		.then((response) => response.status());

async function start(context: BrowserContext, workspaceId: string) {
	const response = await context.request.post(at(workspaceId, "/computer/start"));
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

async function takeOver(context: BrowserContext, workspaceId: string) {
	const response = await context.request.post(at(workspaceId, "/computer/take-over"));
	expect(response.status(), await response.text()).toBe(200);
	return ((await response.json()) as { generation: number }).generation;
}

async function handBack(context: BrowserContext, workspaceId: string, generation: number) {
	const response = await context.request.post(at(workspaceId, "/computer/hand-back"), {
		data: { generation },
	});
	expect(response.status(), await response.text()).toBe(200);
}

/** A cookie as the browser reports it. */
interface Cookie {
	name: string;
	value: string;
	domain: string;
	path?: string;
	expires?: number;
}

/** Test stage only: the cookies the running computer's browser holds now. */
async function browserCookies(context: BrowserContext, workspaceId: string) {
	const response = await context.request.get(at(workspaceId, "/__test/computer/cookies"));
	expect(response.status(), await response.text()).toBe(200);
	return (await response.json()) as Cookie[];
}

/** Test stage only: stands in for the owner signing in, which leaves `cookies` in the browser. */
async function signIn(context: BrowserContext, workspaceId: string, cookies: Cookie[]) {
	const response = await context.request.put(at(workspaceId, "/__test/computer/cookies"), {
		data: cookies,
	});
	expect(response.status(), await response.text()).toBe(204);
}

/** The conversation's card asking the owner to sign in to `host`. */
const signInCard = (page: Page, host: string) =>
	page.getByRole("region", { name: `Sign-in request for ${host}` });

/** A login's cookie that lasts a year, as a site's "keep me signed in" sets one. */
const sessionCookie = (domain: string, value: string): Cookie => ({
	name: "sid",
	value,
	domain,
	path: "/",
	expires: Math.floor(Date.now() / 1000) + 365 * 24 * 60 * 60,
});

describe("private sessions on the shared computer", () => {
	it("are available once the instance reports this workspace's policy behind the fence", async () => {
		const { context, workspaceId } = await owner();
		await synthetic(context, workspaceId, fenced(workspaceId));
		try {
			const started = await start(context, workspaceId);
			expect(started).toMatchObject({
				computer: "running",
				isolation: { policy: true, fence: true },
				privateSessions: { available: true },
			});
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				privateSessions: { available: true },
			});
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("are available when the report arrives after a brief outage of the control port", async () => {
		const { context, workspaceId } = await owner();
		await synthetic(context, workspaceId, fenced(workspaceId), 2);
		try {
			await expect(start(context, workspaceId)).resolves.toMatchObject({
				isolation: { policy: true, fence: true, bypass: true },
				privateSessions: { available: true },
			});
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("stay unavailable as report-missing when the control port never answers", async () => {
		const { context, workspaceId } = await owner();
		await synthetic(context, workspaceId, fenced(workspaceId), 100);
		try {
			await expect(start(context, workspaceId)).resolves.toMatchObject({
				computer: "running",
				privateSessions: { available: false, reason: "report-missing" },
			});
		} finally {
			await stop(context, workspaceId);
		}
	});

	const failing: [string, (workspaceId: string) => IsolationReport, string][] = [
		[
			"the fence is reported absent",
			(id) => ({
				status: 200,
				body: JSON.stringify({ workspace: id, isolation: "none", hosts: [] }),
			}),
			"fence-absent",
		],
		["the report is missing", () => null, "report-missing"],
		["the report is not JSON", () => ({ status: 200, body: "{not json" }), "report-unreadable"],
		[
			"the report lacks its hosts",
			(id) => ({
				status: 200,
				body: JSON.stringify({ workspace: id, isolation: "filter-user-only" }),
			}),
			"report-unreadable",
		],
		["the control port fails", () => ({ status: 500, body: "" }), "report-unreadable"],
		["the instance runs as another workspace", () => fenced("ws-someone-else"), "policy-mismatch"],
		["the instance enforces another list", (id) => fenced(id, ["example.com"]), "policy-mismatch"],
		["the report has no probe of its users", (id) => fenced(id, [], null), "evidence-missing"],
		[
			"the report has no probe of the shell user",
			(id) => fenced(id, [], { browser: NO_ROUTE }),
			"evidence-missing",
		],
		[
			"a probe is unreadable",
			(id) => fenced(id, [], { browser: NO_ROUTE, shell: "failed" }),
			"evidence-missing",
		],
		[
			"the shell user connects out without the filter",
			(id) => fenced(id, [], { ...NO_BYPASS, shell: { ...NO_ROUTE, direct: "connected" } }),
			"route-around-filter",
		],
		[
			"the browser user resolves names without the filter",
			(id) => fenced(id, [], { ...NO_BYPASS, browser: { ...NO_ROUTE, dns: "resolved" } }),
			"route-around-filter",
		],
	];

	for (const [when, report, reason] of failing) {
		it(`stay unavailable, and the status says why, when ${when}`, async () => {
			const { context, workspaceId } = await owner();
			await synthetic(context, workspaceId, report(workspaceId));
			try {
				const started = await start(context, workspaceId);
				expect(started.computer).toBe("running");
				const evidence = reason === "evidence-missing" || reason === "route-around-filter";
				expect(started.isolation).toMatchObject(
					reason === "fence-absent"
						? { policy: true, fence: false }
						: evidence
							? { policy: true, fence: true, bypass: false }
							: { policy: false },
				);
				const { privateSessions } = await status(context, workspaceId);
				expect(privateSessions).toMatchObject({ available: false, reason });
				expect(privateSessions.detail).toEqual(expect.any(String));

				const gate = await context.request.post(
					at(workspaceId, "/__test/computer/private-session"),
				);
				expect(gate.status()).toBe(409);
				await expect(gate.json()).resolves.toMatchObject({ reason });
			} finally {
				await stop(context, workspaceId);
			}
		});
	}

	it("open the gate only while a verified instance runs, and a pass never outlives its instance", async () => {
		const { context, workspaceId } = await owner();
		const gate = () =>
			context.request
				.post(at(workspaceId, "/__test/computer/private-session"))
				.then((r) => r.status());

		await expect(status(context, workspaceId)).resolves.toMatchObject({
			computer: "stopped",
			privateSessions: { available: false, reason: "stopped" },
		});
		await synthetic(context, workspaceId, fenced(workspaceId));
		try {
			await start(context, workspaceId);
			await expect(gate()).resolves.toBe(204);

			await expect(stop(context, workspaceId)).resolves.toMatchObject({
				privateSessions: { available: false, reason: "stopped" },
			});
			await expect(gate()).resolves.toBe(409);

			// The next instance reports no fence; the last one's pass must not carry over.
			await synthetic(context, workspaceId, {
				status: 200,
				body: JSON.stringify({ workspace: workspaceId, isolation: "none", hosts: [] }),
			});
			await expect(start(context, workspaceId)).resolves.toMatchObject({
				isolation: { fence: false },
				privateSessions: { available: false, reason: "fence-absent" },
			});
			await expect(gate()).resolves.toBe(409);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("stay available after a list change once the running instance confirms the new list behind the fence", async () => {
		const { context, workspaceId } = await owner();
		await synthetic(context, workspaceId, fenced(workspaceId));
		try {
			const started = await start(context, workspaceId);
			await replaceHosts(context, workspaceId, ["example.com"]);

			const changed = await status(context, workspaceId);
			expect(changed).toMatchObject({
				policy: { workspaceId, hosts: ["example.com"], everySite: false },
				isolation: { policy: true, fence: true },
				privateSessions: { available: true },
			});
			// The instance was asked again, not trusted from its start.
			expect(Date.parse(changed.isolation?.checkedAt ?? "")).toBeGreaterThan(
				Date.parse(started.isolation?.checkedAt ?? ""),
			);
			await expect(passGate(context, workspaceId)).resolves.toBe(204);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("stay gated until the filter confirms the latest saved policy, even when it matches the start", async () => {
		const { context, workspaceId } = await owner();
		await synthetic(context, workspaceId, fenced(workspaceId), 0, false, true);
		const ack = at(workspaceId, "/__test/computer/control/policy-ack");
		const waitForAck = () =>
			expect.poll(async () => (await context.request.get(ack)).json()).toBe(true);
		const updates: Promise<void>[] = [];
		try {
			await start(context, workspaceId);
			await expect(passGate(context, workspaceId)).resolves.toBe(204);
			const first = replaceHosts(context, workspaceId, ["pending.example"]);
			updates.push(first);
			await waitForAck();
			const latest = replaceHosts(context, workspaceId, []);
			updates.push(latest);
			await expect
				.poll(async () => (await context.request.get(at(workspaceId, "/hosts"))).json())
				.toEqual({ hosts: [], everySite: false });

			const beforeFirstAck = await passGate(context, workspaceId);
			await context.request.post(ack);
			await first;
			await waitForAck();
			const beforeLatestAck = await status(context, workspaceId);
			await context.request.post(ack);
			await latest;

			expect(beforeFirstAck).toBe(409);
			expect(beforeLatestAck).toMatchObject({
				policy: { hosts: [] },
				privateSessions: { available: false, reason: "list-changed" },
			});
			await expect(passGate(context, workspaceId)).resolves.toBe(204);
		} finally {
			await context.request.delete(ack);
			await Promise.allSettled(updates);
			await stop(context, workspaceId);
		}
	});

	// What the running instance does when the change reaches it.
	const unconfirmed: [
		string,
		(workspaceId: string) => [IsolationReport, number, boolean],
		string,
	][] = [
		["the instance answers without applying it", (id) => [fenced(id), 0, true], "policy-mismatch"],
		["the re-check finds the fence gone", (id) => [unfenced(id), 0, false], "fence-absent"],
		["the instance never answers", (id) => [fenced(id), 100, false], "report-missing"],
	];
	for (const [when, after, reason] of unconfirmed) {
		it(`become unavailable after a list change when ${when}`, async () => {
			const { context, workspaceId } = await owner();
			await synthetic(context, workspaceId, fenced(workspaceId));
			try {
				await start(context, workspaceId);
				await synthetic(context, workspaceId, ...after(workspaceId));
				await replaceHosts(context, workspaceId, ["example.com"]);

				await expect(status(context, workspaceId)).resolves.toMatchObject({
					privateSessions: { available: false, reason },
				});
				await expect(passGate(context, workspaceId)).resolves.toBe(409);
			} finally {
				await stop(context, workspaceId);
			}
		});
	}

	it("become unavailable after a list change when its users' probes, run again, find an IPv6 route out", async () => {
		const { context, workspaceId } = await owner();
		await synthetic(context, workspaceId, fenced(workspaceId));
		try {
			await start(context, workspaceId);
			// The report keeps its start's clean probes; only a probe run now finds the route.
			const probes = { browser: NO_ROUTE, shell: { ...NO_ROUTE, direct6: "connected" } };
			const scripted = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
				data: { isolation: fenced(workspaceId), probes },
			});
			expect(scripted.status(), await scripted.text()).toBe(204);
			await replaceHosts(context, workspaceId, ["example.com"]);

			await expect(status(context, workspaceId)).resolves.toMatchObject({
				privateSessions: { available: false, reason: "route-around-filter" },
			});
			await expect(passGate(context, workspaceId)).resolves.toBe(409);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("stay available with every site allowed, and the status says so", async () => {
		const { context, workspaceId } = await owner();
		await synthetic(context, workspaceId, fenced(workspaceId));
		try {
			await start(context, workspaceId);
			await replaceHosts(context, workspaceId, ["example.com"]);
			await expect(everySite(context, workspaceId, true)).resolves.toEqual({
				hosts: ["example.com"],
				everySite: true,
			});

			const allowed = await status(context, workspaceId);
			expect(allowed).toMatchObject({
				policy: { hosts: ["example.com"], everySite: true },
				isolation: { policy: true, fence: true },
				privateSessions: { available: true, reason: "every-site" },
			});
			expect(allowed.privateSessions.detail).toEqual(expect.any(String));
			await expect(passGate(context, workspaceId)).resolves.toBe(204);
			await expect(
				context.request.get(at(workspaceId, "/hosts")).then((r) => r.json()),
			).resolves.toEqual({ hosts: ["example.com"], everySite: true });
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("stay unavailable with every site allowed when the instance can't show its users have no route out", async () => {
		const { context, workspaceId } = await owner();
		await synthetic(context, workspaceId, fenced(workspaceId, [], { browser: NO_ROUTE }));
		try {
			await start(context, workspaceId);
			await everySite(context, workspaceId, true);

			// The filter confirms every site, but its answer still lacks the shell user's probe.
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				policy: { everySite: true },
				isolation: { policy: true, fence: true, bypass: false },
				privateSessions: { available: false, reason: "evidence-missing" },
			});
			await expect(passGate(context, workspaceId)).resolves.toBe(409);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("keep a saved login out of the computer until its isolation is verified, every site allowed or not", async () => {
		const { context, workspaceId, botId } = await owner();
		const login = {
			origin: "https://accounts.example.com",
			username: "owner@example.com",
			password: "correct-horse-7781",
		};
		const saved = await context.request.put(at(workspaceId, "/logins"), { data: login });
		expect(saved.status(), await saved.text()).toBe(200);
		await replaceHosts(context, workspaceId, ["accounts.example.com"]);
		const page = "https://accounts.example.com/signin";
		const report = (bypass: unknown) => fenced(workspaceId, ["accounts.example.com"], bypass);
		const put = (isolation: IsolationReport) =>
			context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
				data: { isolation, page },
			});
		expect((await put(report({ browser: NO_ROUTE }))).status()).toBe(204);
		const fill = (action = { kind: "fill-login", origin: login.origin }) =>
			context.request
				.post(at(workspaceId, "/__test/computer/action"), {
					data: { bot: botId, task: "task-1", action },
				})
				.then((r) => r.json() as Promise<Record<string, unknown>>);
		const filled = () =>
			context.request
				.get(at(workspaceId, "/__test/computer/control/fills"))
				.then((r) => r.json() as Promise<unknown[]>);
		try {
			await start(context, workspaceId);
			await everySite(context, workspaceId, true);
			const asked = (await fill()) as { approval: { id: string; digest: string } };
			const approved = await context.request.post(
				at(workspaceId, `/approvals/${asked.approval.id}`),
				{
					data: { decision: "approve", digest: asked.approval.digest },
				},
			);
			expect(approved.status()).toBe(200);

			// Every site allowed doesn't excuse the missing probe of the shell user.
			await expect(fill()).resolves.toMatchObject({
				refused: "private-sessions-unavailable",
				reason: "evidence-missing",
			});
			expect(await filled()).toEqual([]);

			// Once a re-check finds both users fenced, the same approval fills it, once.
			expect((await put(report(NO_BYPASS))).status()).toBe(204);
			await everySite(context, workspaceId, false);
			await expect(fill()).resolves.toMatchObject({
				approval: { id: asked.approval.id, status: "used" },
			});
			expect(await filled()).toEqual([login]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("restrict again on leaving every site only once the fence is verified again", async () => {
		const { context, workspaceId } = await owner();
		await synthetic(context, workspaceId, fenced(workspaceId));
		try {
			await start(context, workspaceId);
			await everySite(context, workspaceId, true);

			await synthetic(context, workspaceId, unfenced(workspaceId));
			await everySite(context, workspaceId, false);
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				policy: { everySite: false },
				privateSessions: { available: false, reason: "fence-absent" },
			});
			await expect(passGate(context, workspaceId)).resolves.toBe(409);

			await synthetic(context, workspaceId, fenced(workspaceId));
			await replaceHosts(context, workspaceId, ["example.com"]);
			const restricted = await status(context, workspaceId);
			expect(restricted.privateSessions).toEqual({ available: true });
			await expect(passGate(context, workspaceId)).resolves.toBe(204);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("fill a saved login on any site while every site is allowed, and only the list's once the filter confirms it again", async () => {
		const { context, workspaceId, botId } = await owner();
		const login = {
			origin: "https://accounts.example.com",
			username: "owner@example.com",
			password: "correct-horse-7781",
		};
		const saved = await context.request.put(at(workspaceId, "/logins"), { data: login });
		expect(saved.status(), await saved.text()).toBe(200);
		// The owner lets every fill run, so only the sites and the gate decide.
		await context.request.get(at(workspaceId, "/rules"));
		const askFirst = await context.request.delete(at(workspaceId, "/rules/rule-fills-ask-first"));
		expect(askFirst.status()).toBe(204);
		const rule = await context.request.post(at(workspaceId, "/rules"), {
			data: { effect: "allow", kind: "fill-login", pattern: login.origin },
		});
		expect(rule.status(), await rule.text()).toBe(201);
		await replaceHosts(context, workspaceId, ["example.org"]);
		const put = (holdsPolicy: boolean) =>
			context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
				data: {
					isolation: fenced(workspaceId, ["example.org"]),
					page: "https://accounts.example.com/signin",
					holdsPolicy,
				},
			});
		const fill = () =>
			context.request
				.post(at(workspaceId, "/__test/computer/action"), {
					data: {
						bot: botId,
						task: "task-1",
						action: { kind: "fill-login", origin: login.origin },
					},
				})
				.then((r) => r.json() as Promise<Record<string, unknown>>);
		const filled = () =>
			context.request
				.get(at(workspaceId, "/__test/computer/control/fills"))
				.then((r) => r.json() as Promise<unknown[]>);
		const ack = at(workspaceId, "/__test/computer/control/policy-ack");
		expect((await put(false)).status()).toBe(204);
		let restricting: Promise<unknown> | undefined;
		try {
			await start(context, workspaceId);
			await expect(fill()).resolves.toMatchObject({ refused: "not-approved-site" });

			await everySite(context, workspaceId, true);
			await expect(fill()).resolves.toMatchObject({ ran: expect.anything() });
			expect(await filled()).toEqual([login]);

			// Back to the list: until the running filter confirms it, nothing private goes in.
			expect((await put(true)).status()).toBe(204);
			restricting = everySite(context, workspaceId, false);
			await expect.poll(async () => (await context.request.get(ack)).json()).toBe(true);
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				privateSessions: { available: false, reason: "list-changed" },
			});
			await expect(fill()).resolves.toMatchObject({ refused: "not-approved-site" });

			expect((await context.request.post(ack)).status()).toBe(200);
			await restricting;
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				policy: { hosts: ["example.org"], everySite: false },
				privateSessions: { available: true },
			});
			await expect(fill()).resolves.toMatchObject({ refused: "not-approved-site" });
			expect(await filled()).toEqual([login]);

			// On the list again, and confirmed, it fills.
			expect((await put(false)).status()).toBe(204);
			await replaceHosts(context, workspaceId, ["example.org", "accounts.example.com"]);
			await expect(fill()).resolves.toMatchObject({ ran: expect.anything() });
			expect(await filled()).toEqual([login, login]);
		} finally {
			await context.request.delete(ack);
			await restricting?.catch(() => {});
			await stop(context, workspaceId);
		}
	});

	it("refuse an every-site change that isn't a boolean", async () => {
		const { context, workspaceId } = await owner();
		for (const data of [{}, { everySite: "yes" }, { everySite: 1 }]) {
			const refused = await context.request.put(at(workspaceId, "/every-site"), { data });
			expect(refused.status(), JSON.stringify(data)).toBe(400);
		}
		await expect(
			context.request.get(at(workspaceId, "/hosts")).then((r) => r.json()),
		).resolves.toEqual({ hosts: [], everySite: false });
	});
});

// The instance's disk goes with it, so the Workspace object keeps the browser's cookies (#89).
describe("the owner's site sessions", () => {
	it("are saved sealed at hand-back and restored into the next instance once it is verified", async () => {
		const { context, workspaceId } = await owner();
		await synthetic(context, workspaceId, fenced(workspaceId));
		try {
			await start(context, workspaceId);
			const generation = await takeOver(context, workspaceId);
			await signIn(context, workspaceId, [sessionCookie(".linkedin.com", "secret-session-4471")]);
			await handBack(context, workspaceId, generation);

			await expect(status(context, workspaceId)).resolves.toMatchObject({
				siteSessions: { sites: ["linkedin.com"], savedAt: expect.any(String) },
			});
			const kept = await context.request.get(
				at(workspaceId, "/__test/computer/stored?prefix=siteSessions"),
			);
			const keptText = await kept.text();
			expect(keptText).toContain("siteSessions");
			expect(keptText).not.toContain("secret-session-4471");

			await stop(context, workspaceId);
			await start(context, workspaceId);
			await expect(browserCookies(context, workspaceId)).resolves.toEqual([
				expect.objectContaining({
					name: "sid",
					value: "secret-session-4471",
					domain: ".linkedin.com",
				}),
			]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("stay out of an unverified computer, which never saves over them, until a policy check verifies it", async () => {
		const { context, workspaceId } = await owner();
		await synthetic(context, workspaceId, fenced(workspaceId));
		try {
			// Saved before an orderly stop, with no take-over.
			await start(context, workspaceId);
			await signIn(context, workspaceId, [sessionCookie(".linkedin.com", "kept-9902")]);
			const stopped = await stop(context, workspaceId);
			expect(stopped).toMatchObject({ siteSessions: { sites: ["linkedin.com"] } });

			await synthetic(context, workspaceId, unfenced(workspaceId));
			await start(context, workspaceId);
			await expect(browserCookies(context, workspaceId)).resolves.toEqual([]);
			await signIn(context, workspaceId, [sessionCookie(".example.com", "unverified-1")]);
			await expect(stop(context, workspaceId)).resolves.toMatchObject({
				siteSessions: stopped.siteSessions,
			});

			await start(context, workspaceId);
			await expect(browserCookies(context, workspaceId)).resolves.toEqual([]);
			// The re-check after a list change verifies this instance, and they come back.
			await synthetic(context, workspaceId, fenced(workspaceId));
			await replaceHosts(context, workspaceId, ["linkedin.com"]);
			await expect(browserCookies(context, workspaceId)).resolves.toEqual([
				expect.objectContaining({ name: "sid", value: "kept-9902" }),
			]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("pause a turn whose site asks for a fresh sign-in, and carry it on once the owner signs in and hands back", async () => {
		const signedIn = await modelOwner();
		const { context, workspaceId, botId, accountId } = signedIn;
		await useIncluded(context);
		await synthetic(context, workspaceId, fenced(workspaceId, [], NO_BYPASS));
		const message = "Post my weekly update on LinkedIn";
		const turn = async () => {
			const stored = await botStored(context, workspaceId, botId);
			return Object.entries(stored)
				.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
				.find((each) => each.message === message);
		};
		try {
			await start(context, workspaceId);
			await replyToNextWorkersAiTurn({
				deltas: ["LinkedIn wants you to sign in again."],
				calls: [
					{ name: "ask_owner_to_sign_in", arguments: { origin: "https://www.linkedin.com" } },
				],
			});
			await open(signedIn.page, "/");
			await send(signedIn.page, message);
			await expect.poll(async () => (await turn())?.status).toBe("paused");
			expect((await turn())?.waitsForScreen).toBe(true);

			const generation = await takeOver(context, workspaceId);
			await signIn(context, workspaceId, [sessionCookie(".linkedin.com", "fresh-5150")]);
			await replyToNextWorkersAiTurn({ deltas: ["Signed in again; posting it now."] });
			await handBack(context, workspaceId, generation);

			await expect.poll(async () => (await turn())?.status, { timeout: 15_000 }).toBe("completed");
			const carriedOn = (await workersAiConversations(accountId)).at(-1) ?? [];
			const said = carriedOn.map((each) => each.text).join("\n");
			expect(said).toContain("sign in to https://www.linkedin.com");
			expect(said).toContain("handed your screen back");
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				siteSessions: { sites: ["linkedin.com"] },
			});
			// The card in the conversation says how it ended.
			await expect
				.poll(() => signInCard(signedIn.page, "www.linkedin.com").textContent())
				.toContain("Handed back");
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("carry a turn on without the sign-in once the owner answers its card with Not now", async () => {
		const signedIn = await modelOwner();
		const { context, workspaceId, accountId, page } = signedIn;
		await useIncluded(context);
		await synthetic(context, workspaceId, fenced(workspaceId, [], NO_BYPASS));
		const message = "Post my weekly update on LinkedIn";
		try {
			await start(context, workspaceId);
			await replyToNextWorkersAiTurn({
				deltas: ["LinkedIn wants you to sign in again."],
				calls: [
					{ name: "ask_owner_to_sign_in", arguments: { origin: "https://www.linkedin.com" } },
				],
			});
			await open(page, "/");
			await send(page, message);
			const card = signInCard(page, "www.linkedin.com");
			await expect
				.poll(() => card.textContent())
				.toContain("www.linkedin.com wants me to sign in again.");

			await replyToNextWorkersAiTurn({ deltas: ["I’ll leave LinkedIn for now."] });
			await card.getByRole("button", { name: "Not now" }).click();
			await expect.poll(() => card.textContent()).toContain("Not signed in");
			expect(await card.getByRole("button").count()).toBe(0);
			await expect
				.poll(async () => {
					const carriedOn = (await workersAiConversations(accountId)).at(-1) ?? [];
					return carriedOn.map((each) => each.text).join("\n");
				})
				.toContain("chose Not now for signing in to https://www.linkedin.com");
			await expect.poll(() => page.getByText("I’ll leave LinkedIn for now.").count()).toBe(1);

			// The task no longer waits: a later take-over and hand-back carries nothing on.
			const generation = await takeOver(context, workspaceId);
			await handBack(context, workspaceId, generation);
			await expect.poll(() => card.textContent()).toContain("Not signed in");
		} finally {
			await stop(context, workspaceId);
		}
	});
});

describe("the shared computer's working files (#90)", () => {
	it("come back after one failed restore; after a second, the status says so and the backup stays as it was", async () => {
		const { context, workspaceId } = await owner();
		const instance = async (answers: { workingFiles?: string; failsRestores?: number }) => {
			const response = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
				data: { isolation: unfenced(workspaceId), ...answers },
			});
			expect(response.status(), await response.text()).toBe(204);
		};
		const backup = async () => {
			const response = await context.request.get(at(workspaceId, "/files/home/backup.tar.gz"));
			expect(response.status()).toBe(200);
			return response.text();
		};
		const restore = async () => (await start(context, workspaceId)).filesRestore;
		try {
			await instance({});
			await expect(restore()).resolves.toBe("restored");
			// What a bot writes.
			await instance({ workingFiles: "draft 1" });
			const saved = await stop(context, workspaceId);
			await expect(backup()).resolves.toBe("draft 1");

			// Its second try gets them back, so the unchanged files make no new backup.
			await instance({ failsRestores: 1 });
			await expect(restore()).resolves.toBe("restored");
			await expect(stop(context, workspaceId)).resolves.toMatchObject({ files: saved.files });

			// Refused twice, it says so, and what a bot writes on it never replaces the backup.
			await instance({ failsRestores: 2 });
			await expect(restore()).resolves.toBe("failed");
			await instance({ workingFiles: "written on the empty disk" });
			await expect(stop(context, workspaceId)).resolves.toMatchObject({ files: saved.files });
			await expect(backup()).resolves.toBe("draft 1");
		} finally {
			await stop(context, workspaceId);
		}
	});
});

// The shared profile belongs to the Workspace object, reached only through its owner's session.
describe("the shared profile's workspace", () => {
	const UNDER_150 = "The owner wants updates under 150 words.";

	/** An owner on the included model whose Writer has shared UNDER_150 with the team. */
	async function sharedByWriter() {
		const signedIn = await modelOwner();
		await useIncluded(signedIn.context);
		const writer = await addSpecialist(signedIn.context, signedIn.workspaceId, "Writer");
		await replyToNextWorkersAiTurn({
			calls: [{ name: "remember", arguments: { text: UNDER_150 } }],
		});
		await replyToNextWorkersAiTurn({
			calls: [{ name: "share_with_team", arguments: { text: UNDER_150 } }],
		});
		await replyToNextWorkersAiTurn({ deltas: ["Done."] });
		const turn = await post(
			signedIn.context,
			signedIn.workspaceId,
			writer,
			"Keep updates under 150 words, and make that the rule for every bot.",
		);
		expect(streamedReply(turn.body)).toBe("Done.");
		return signedIn;
	}

	const profileOf = async (context: BrowserContext, workspaceId: string) => {
		const response = await context.request.get(at(workspaceId, "/profile"));
		return { status: response.status(), body: (await response.json()) as { facts?: Fact[] } };
	};

	it("is its owner's alone: another account can't read or change it, and its bots never get it", async () => {
		const first = await sharedByWriter();
		const { body } = await profileOf(first.context, first.workspaceId);
		const fact = body.facts?.[0];
		expect(fact?.versions.at(-1)?.text).toBe(UNDER_150);

		const other = await modelOwner();
		await useIncluded(other.context);
		const path = at(first.workspaceId, `/profile/${fact?.id}`);
		expect((await profileOf(other.context, first.workspaceId)).status).toBe(404);
		expect((await other.context.request.put(path, { data: { text: "Mine now." } })).status()).toBe(
			404,
		);
		expect((await other.context.request.delete(path)).status()).toBe(404);
		expect(
			(
				await other.context.request.post(at(first.workspaceId, "/profile/undo"), {
					data: { change: "any" },
				})
			).status(),
		).toBe(404);

		// The other workspace keeps a profile of its own, which starts empty, and its bots answer
		// without the first owner's preference.
		expect(await profileOf(other.context, other.workspaceId)).toEqual({
			status: 200,
			body: { facts: [] },
		});
		await replyToNextWorkersAiTurn({ deltas: ["Done."] });
		await post(other.context, other.workspaceId, other.botId, "Draft today's update.");
		const said = (await workersAiConversations(other.accountId)).at(-1) ?? [];
		expect(said.some((each) => each.text.includes("150 words"))).toBe(false);

		// The first owner's profile is as they left it.
		expect((await profileOf(first.context, first.workspaceId)).body.facts).toEqual([fact]);
	});
});
