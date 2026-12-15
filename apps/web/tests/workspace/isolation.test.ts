// Local Docker withholds NET_ADMIN, so the real fence never passes here. These tests replace the
// instance with a synthetic one through the Workspace object's Instance seam (test stage only),
// and choose what its control port reports for isolation.
import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Fact } from "../../src/bot-rpc.ts";
import type { IsolationReport } from "../../src/workspace-rpc.ts";
import { continueWithGitHub, gitHubUser, newVisitor } from "../auth/visitor.ts";
import { addSpecialist, owner as modelOwner, post, streamedReply } from "../models/owner.ts";
import {
	replyToNextWorkersAiTurn,
	useIncluded,
	workersAiConversations,
} from "../models/workers-ai.ts";
import { fenced, NO_BYPASS, NO_ROUTE } from "./fence.ts";

interface NetworkCheck {
	verified: boolean;
	reason?: string;
	detail?: string;
}

interface ComputerStatus {
	computer: "stopped" | "running";
	isolation?: { policy: boolean; fence: boolean; bypass: boolean } | null;
	network?: NetworkCheck;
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

/** `ignoresPolicy`: the instance's filter answers a new policy without applying it. */
async function synthetic(
	context: BrowserContext,
	workspaceId: string,
	isolation: IsolationReport,
	ignoresPolicy = false,
) {
	const response = await context.request.put(at(workspaceId, "/__test/computer/synthetic"), {
		data: { isolation, ignoresPolicy },
	});
	expect(response.status(), await response.text()).toBe(204);
}

async function replaceHosts(context: BrowserContext, workspaceId: string, hosts: string[]) {
	const response = await context.request.put(at(workspaceId, "/hosts"), { data: { hosts } });
	expect(response.status(), await response.text()).toBe(200);
}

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

describe("network checks on the shared computer", () => {
	it("verify the current workspace and approved sites behind the fence", async () => {
		const { context, workspaceId } = await owner();
		await synthetic(context, workspaceId, fenced(workspaceId));
		try {
			const started = await start(context, workspaceId);
			expect(started).toMatchObject({
				computer: "running",
				isolation: { policy: true, fence: true },
				network: { verified: true },
			});
			await expect(status(context, workspaceId)).resolves.toMatchObject({
				network: { verified: true },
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
		["the instance runs as another workspace", () => fenced("ws-someone-else"), "policy-mismatch"],
		["the instance enforces another list", (id) => fenced(id, ["example.com"]), "policy-mismatch"],
		["the report has no probe of its users", (id) => fenced(id, [], null), "evidence-missing"],
		[
			"the shell user connects out without the filter",
			(id) => fenced(id, [], { ...NO_BYPASS, shell: { ...NO_ROUTE, direct: "connected" } }),
			"route-around-filter",
		],
	];

	for (const [when, report, reason] of failing) {
		it(`reject the network policy when ${when}`, async () => {
			const { context, workspaceId, botId } = await owner();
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
				const { network } = await status(context, workspaceId);
				expect(network).toMatchObject({ verified: false, reason });
				expect(network?.detail).toEqual(expect.any(String));
				const attempt = await context.request.post(at(workspaceId, "/__test/computer/action"), {
					data: {
						bot: botId,
						task: "check-policy",
						action: { kind: "shell", command: "ls" },
						verdict: "allow",
					},
				});
				expect(attempt.ok()).toBe(false);
				const ran = await context.request.get(at(workspaceId, "/__test/computer/control/shells"));
				await expect(ran.json()).resolves.toEqual([]);
			} finally {
				await stop(context, workspaceId);
			}
		});
	}

	it("discard the previous check when the instance stops", async () => {
		const { context, workspaceId } = await owner();
		await expect(status(context, workspaceId)).resolves.toMatchObject({
			computer: "stopped",
		});
		await synthetic(context, workspaceId, fenced(workspaceId));
		try {
			await start(context, workspaceId);
			expect((await status(context, workspaceId)).network?.verified).toBe(true);

			await expect(stop(context, workspaceId)).resolves.toMatchObject({
				computer: "stopped",
			});

			// The next instance reports no fence; the last one's pass must not carry over.
			await synthetic(context, workspaceId, {
				status: 200,
				body: JSON.stringify({ workspace: workspaceId, isolation: "none", hosts: [] }),
			});
			await expect(start(context, workspaceId)).resolves.toMatchObject({
				isolation: { fence: false },
				network: { verified: false, reason: "fence-absent" },
			});
		} finally {
			await stop(context, workspaceId);
		}
	});

	it("fail after a list change the instance answers without applying", async () => {
		const { context, workspaceId } = await owner();
		await synthetic(context, workspaceId, fenced(workspaceId));
		try {
			await start(context, workspaceId);
			await synthetic(context, workspaceId, fenced(workspaceId), true);
			await replaceHosts(context, workspaceId, ["example.com"]);

			await expect(status(context, workspaceId)).resolves.toMatchObject({
				network: { verified: false, reason: "policy-mismatch" },
			});
		} finally {
			await stop(context, workspaceId);
		}
	});
});

// The instance's disk goes with it, so the Workspace object keeps the browser's cookies (#89).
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
