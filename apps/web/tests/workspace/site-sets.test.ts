// Site sets are defined once in the Worker and chosen by reference, so the computer's list is
// the approved sites plus the chosen sets' hosts as they are defined now; a choice reaches a
// running computer at once. The instance is synthetic (test stage only), so the policy it is sent
// can be read back.
import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import { continueWithGitHub, gitHubUser, newVisitor } from "../auth/visitor.ts";

interface ServedSet {
	id: string;
	name: string;
	hosts: { host: string; reason: string }[];
	chosen: boolean;
}

interface ComputerStatus {
	computer: "stopped" | "running";
	policy?: { workspaceId: string; hosts: string[] } | null;
	privateSessions: { available: boolean; reason?: string };
}

async function owner() {
	const visitor = await newVisitor();
	await continueWithGitHub(visitor.page, gitHubUser());
	const opened = await visitor.context.request.post("/api/workspaces/open");
	expect(opened.status()).toBe(200);
	const { workspaceId } = (await opened.json()) as { workspaceId: string };
	return { ...visitor, workspaceId };
}

const at = (workspaceId: string, path: string) => `/api/workspaces/${workspaceId}${path}`;

async function siteSets(context: BrowserContext, workspaceId: string) {
	const response = await context.request.get(at(workspaceId, "/site-sets"));
	expect(response.status(), await response.text()).toBe(200);
	return ((await response.json()) as { sets: ServedSet[] }).sets;
}

async function choose(context: BrowserContext, workspaceId: string, id: string) {
	const response = await context.request.put(at(workspaceId, `/site-sets/${id}`));
	expect(response.status(), await response.text()).toBe(200);
}

async function approve(context: BrowserContext, workspaceId: string, hosts: string[]) {
	const response = await context.request.put(at(workspaceId, "/hosts"), { data: { hosts } });
	expect(response.status(), await response.text()).toBe(200);
}

/** Starts a synthetic instance that reports `hosts` behind the fence. */
async function start(context: BrowserContext, workspaceId: string, hosts: string[]) {
	const isolation = {
		status: 200,
		body: JSON.stringify({ workspace: workspaceId, isolation: "filter-user-only", hosts }),
	};
	const synthetic = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
		data: { isolation },
	});
	expect(synthetic.status(), await synthetic.text()).toBe(204);
	const response = await context.request.post(at(workspaceId, "/computer/start"));
	expect(response.status(), await response.text()).toBe(200);
	return (await response.json()) as ComputerStatus;
}

async function stop(context: BrowserContext, workspaceId: string) {
	const response = await context.request.post(at(workspaceId, "/computer/stop"));
	expect(response.status()).toBe(200);
}

const hostsOf = (set: ServedSet | undefined) => set?.hosts.map(({ host }) => host) ?? [];

describe("site sets", () => {
	it("are served to the workspace's owner with each host's reason, none chosen at first", async () => {
		const { context, workspaceId } = await owner();
		const sets = await siteSets(context, workspaceId);

		expect(sets.map(({ name }) => name)).toEqual([
			"Reading & news",
			"Google Workspace",
			"Developer docs",
		]);
		expect(sets.every(({ chosen }) => !chosen)).toBe(true);
		const google = sets.find(({ name }) => name === "Google Workspace");
		expect(hostsOf(google)).toEqual(
			expect.arrayContaining(["accounts.google.com", "accounts.google.co.in", "gds.google.com"]),
		);
		for (const { hosts } of sets) {
			for (const { reason } of hosts) expect(reason).not.toBe("");
		}

		const other = await owner();
		const refused = await other.context.request.get(at(workspaceId, "/site-sets"));
		expect(refused.status()).toBe(404);
	});

	it("join the approved sites from the next start, by reference and outside the host cap", async () => {
		const { context, workspaceId } = await owner();
		const approved = Array.from({ length: 200 }, (_, index) => `site-${index}.example.com`);
		await approve(context, workspaceId, approved);
		const [, google] = await siteSets(context, workspaceId);
		await choose(context, workspaceId, google!.id);

		await expect(siteSets(context, workspaceId)).resolves.toContainEqual(
			expect.objectContaining({ id: google!.id, chosen: true }),
		);
		// The workspace keeps the set's name, not a copy of its hosts.
		const stored = await context.request.get(at(workspaceId, "/hosts"));
		await expect(stored.json()).resolves.toEqual({ hosts: approved, everySite: false });

		const enforced = [...approved, ...hostsOf(google)];
		try {
			const started = await start(context, workspaceId, enforced);
			expect(started.policy?.hosts).toHaveLength(enforced.length);
			expect(started.policy?.hosts).toEqual(expect.arrayContaining(enforced));
			expect(started.privateSessions).toEqual({ available: true });
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("leave the approved sites alone when a set's reference is removed", async () => {
		const { context, workspaceId } = await owner();
		await approve(context, workspaceId, ["accounts.google.com"]);
		const [, google] = await siteSets(context, workspaceId);
		await choose(context, workspaceId, google!.id);
		const removed = await context.request.delete(at(workspaceId, `/site-sets/${google!.id}`));
		expect(removed.status(), await removed.text()).toBe(200);

		await expect(siteSets(context, workspaceId)).resolves.toSatisfy((sets: ServedSet[]) =>
			sets.every(({ chosen }) => !chosen),
		);
		try {
			const started = await start(context, workspaceId, ["accounts.google.com"]);
			expect(started.policy?.hosts).toEqual(["accounts.google.com"]);
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("refuse a set the server does not define", async () => {
		const { context, workspaceId } = await owner();
		const response = await context.request.put(at(workspaceId, "/site-sets/every-site"));
		expect(response.status()).toBe(404);
		await expect(siteSets(context, workspaceId)).resolves.toSatisfy((sets: ServedSet[]) =>
			sets.every(({ chosen }) => !chosen),
		);
	});

	it("reach a running computer when chosen or removed, which confirms them before private sessions resume", async () => {
		const { context, workspaceId } = await owner();
		const status = async () =>
			(await (await context.request.get(at(workspaceId, "/computer"))).json()) as ComputerStatus;
		try {
			await start(context, workspaceId, []);
			const [reading] = await siteSets(context, workspaceId);
			await choose(context, workspaceId, reading!.id);

			const chosen = await status();
			expect(chosen.policy?.hosts).toHaveLength(hostsOf(reading).length);
			expect(chosen.policy?.hosts).toEqual(expect.arrayContaining(hostsOf(reading)));
			expect(chosen.privateSessions).toEqual({ available: true });

			const removed = await context.request.delete(at(workspaceId, `/site-sets/${reading!.id}`));
			expect(removed.status(), await removed.text()).toBe(200);
			await expect(status()).resolves.toMatchObject({
				policy: { hosts: [] },
				privateSessions: { available: true },
			});
		} finally {
			await stop(context, workspaceId);
		}
	});
});
