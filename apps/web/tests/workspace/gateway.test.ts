import { randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import type { BrowserContext, Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { TaskView } from "../../src/workspace-rpc.ts";
import { SESSION_EXPIRES_IN } from "../auth/setup.ts";
import {
	appUrl,
	continueWithGitHub,
	gitHubUser,
	keepSignedIn,
	newVisitor,
} from "../auth/visitor.ts";
import { addSpecialist, botStored, owner as botOwner } from "../models/owner.ts";
import { forgetModelWork, replyToNextTurnOf, useIncluded } from "../models/workers-ai.ts";
import { fenced } from "./fence.ts";

interface WorkspaceAnswer {
	object: string;
	container: boolean;
	running: boolean;
	/** Requests the object has answered since it woke. */
	requests: number;
}

/** A visitor signed in with GitHub who has opened their personal workspace. */
async function owner(user = gitHubUser()) {
	const visitor = await newVisitor();
	await continueWithGitHub(visitor.page, user);
	const opened = await visitor.context.request.post("/api/workspaces/open");
	expect(opened.status()).toBe(200);
	const { workspaceId, chiefOfStaff } = (await opened.json()) as {
		workspaceId: string;
		chiefOfStaff: { id: string };
	};
	return { ...visitor, user, workspaceId, botId: chiefOfStaff.id };
}

const workspacePath = (workspaceId: string) => `/api/workspaces/${workspaceId}`;

/** An ordinary HTTP request to the workspace, with only the visitor's cookies. */
async function ask(context: BrowserContext, workspaceId: string) {
	const response = await context.request.get(workspacePath(workspaceId));
	return { status: response.status(), body: await response.text() };
}

/** What the owner's own object reports, asked through the gateway. */
async function reached(context: BrowserContext, workspaceId: string) {
	const { status, body } = await ask(context, workspaceId);
	expect(status).toBe(200);
	return JSON.parse(body) as WorkspaceAnswer;
}

/**
 * Sends a raw WebSocket upgrade to the workspace, or to `path` under it, with exactly these
 * cookies and origin, and reports the status the Worker answered: 101 when it was forwarded
 * and accepted.
 */
async function upgrade(
	workspaceId: string,
	{
		context,
		origin = appUrl,
		path = "",
	}: { context?: BrowserContext; origin?: string; path?: string },
) {
	const cookies = context ? await context.cookies(appUrl) : [];
	const headers: Record<string, string> = {
		connection: "Upgrade",
		upgrade: "websocket",
		"sec-websocket-version": "13",
		"sec-websocket-key": randomBytes(16).toString("base64"),
		origin,
	};
	if (cookies.length) headers.cookie = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
	return new Promise<{ status: number; body: string }>((resolve, reject) => {
		const req = httpRequest(new URL(workspacePath(workspaceId) + path, appUrl), { headers });
		req.on("upgrade", (_response, socket) => {
			socket.destroy();
			resolve({ status: 101, body: "" });
		});
		req.on("response", (response) => {
			let body = "";
			response.on("data", (chunk: Buffer) => (body += chunk.toString()));
			response.on("end", () => resolve({ status: response.statusCode ?? 0, body }));
		});
		req.on("error", reject);
		req.end();
	});
}

/** Opens a socket to the workspace from the signed-in page and round-trips one message. */
async function echoFromPage(page: Page, workspaceId: string, message: string) {
	const url = new URL(workspacePath(workspaceId), appUrl.replace(/^http/, "ws")).href;
	return page.evaluate(
		async ({ url, message }) => {
			const socket = new WebSocket(url);
			await new Promise((resolve, reject) => {
				socket.addEventListener("open", resolve, { once: true });
				socket.addEventListener("error", () => reject(new Error("upgrade refused")), {
					once: true,
				});
			});
			const echoed = new Promise<unknown>((resolve) =>
				socket.addEventListener("message", (event) => resolve(event.data), { once: true }),
			);
			socket.send(message);
			const answer = await echoed;
			socket.close();
			return answer;
		},
		{ url, message },
	);
}

const unknownWorkspaceId = () => `ws-${crypto.randomUUID()}`;

describe("the workspace gateway", () => {
	it("forwards an owner's request to their Container-backed Workspace without starting it", async () => {
		const { context, workspaceId } = await owner();

		await expect(reached(context, workspaceId)).resolves.toMatchObject({
			object: "Workspace",
			container: true,
			running: false,
		});
	});

	it("forwards an owner's WebSocket upgrade to their Workspace, which echoes a message", async () => {
		const { context, page, workspaceId } = await owner();

		await expect(echoFromPage(page, workspaceId, "hello, workspace")).resolves.toBe(
			"hello, workspace",
		);
		await expect(reached(context, workspaceId)).resolves.toMatchObject({ running: false });
	});

	it("reports only the bindings needed by the workspace", async () => {
		const alice = await owner();
		keepSignedIn(alice.context);
		const bob = await owner();

		const answer = await alice.context.request.get(`${workspacePath(alice.workspaceId)}/bindings`);
		const body = await answer.text();
		expect(answer.status(), body).toBe(200);
		expect(JSON.parse(body)).toEqual({
			DB: "resolved",
			WORKSPACE: "resolved",
			BOT: "resolved",
			CREDENTIALS: "resolved",
			FILES: "resolved",
		});
		// Touching the Workspace object never starts its computer.
		await expect(reached(alice.context, alice.workspaceId)).resolves.toMatchObject({
			running: false,
		});

		const foreign = await bob.context.request.get(`${workspacePath(alice.workspaceId)}/bindings`);
		expect(foreign.status()).toBe(404);
	});

	it("refuses another account's workspace exactly as it refuses an unknown one, before forwarding", async () => {
		const alice = await owner();
		keepSignedIn(alice.context);
		const bob = await owner();
		const before = await reached(alice.context, alice.workspaceId);

		const foreign = await ask(bob.context, alice.workspaceId);
		const unknown = await ask(bob.context, unknownWorkspaceId());
		const foreignUpgrade = await upgrade(alice.workspaceId, { context: bob.context });
		const unknownUpgrade = await upgrade(unknownWorkspaceId(), { context: bob.context });

		expect(foreign.status).toBe(404);
		expect(foreign).toEqual(unknown);
		expect(foreignUpgrade.status).toBe(404);
		expect(foreignUpgrade).toEqual(unknownUpgrade);
		await expect(reached(alice.context, alice.workspaceId)).resolves.toMatchObject({
			requests: before.requests + 1,
		});
	});

	it("refuses a request or upgrade without a session, before forwarding", async () => {
		const alice = await owner();
		const before = await reached(alice.context, alice.workspaceId);
		const { context: signedOut } = await newVisitor();

		await expect(ask(signedOut, alice.workspaceId)).resolves.toMatchObject({ status: 401 });
		await expect(upgrade(alice.workspaceId, {})).resolves.toMatchObject({ status: 401 });
		await expect(reached(alice.context, alice.workspaceId)).resolves.toMatchObject({
			requests: before.requests + 1,
		});
	});

	it("refuses a request or upgrade with an expired session, before forwarding", async () => {
		const alice = await owner();
		const before = await reached(alice.context, alice.workspaceId);

		await sleep((SESSION_EXPIRES_IN + 1) * 1000);

		await expect(ask(alice.context, alice.workspaceId)).resolves.toMatchObject({ status: 401 });
		await expect(upgrade(alice.workspaceId, { context: alice.context })).resolves.toMatchObject({
			status: 401,
		});
		const again = await owner(alice.user);
		expect(again.workspaceId).toBe(alice.workspaceId);
		await expect(reached(again.context, alice.workspaceId)).resolves.toMatchObject({
			requests: before.requests + 1,
		});
	}, 60_000);

	it("refuses the owner's upgrade from another origin, before forwarding", async () => {
		const alice = await owner();
		const before = await reached(alice.context, alice.workspaceId);

		const crossOrigin = await upgrade(alice.workspaceId, {
			context: alice.context,
			origin: "https://evil.example",
		});
		const sameOrigin = await upgrade(alice.workspaceId, { context: alice.context });

		expect(crossOrigin.status).toBe(403);
		expect(sameOrigin.status).toBe(101);
		await expect(reached(alice.context, alice.workspaceId)).resolves.toMatchObject({
			requests: before.requests + 2,
		});
	});

	it("admits the live view's socket only for the owner, and never starts a stopped computer for it", async () => {
		const alice = await owner();
		keepSignedIn(alice.context);
		const bob = await owner();
		const screen = "/computer/screen";
		const before = await reached(alice.context, alice.workspaceId);

		await expect(
			upgrade(alice.workspaceId, { context: bob.context, path: screen }),
		).resolves.toMatchObject({ status: 404 });
		await expect(upgrade(alice.workspaceId, { path: screen })).resolves.toMatchObject({
			status: 401,
		});
		await expect(
			upgrade(alice.workspaceId, {
				context: alice.context,
				origin: "https://evil.example",
				path: screen,
			}),
		).resolves.toMatchObject({ status: 403 });
		// Only the owner's own upgrade reaches the object, which answers that nothing runs.
		await expect(
			upgrade(alice.workspaceId, { context: alice.context, path: screen }),
		).resolves.toMatchObject({ status: 409 });
		await expect(reached(alice.context, alice.workspaceId)).resolves.toMatchObject({
			running: false,
			requests: before.requests + 2,
		});
	});

	it("cannot grant screen input or accept a site login, even for the owner", async () => {
		const { context, workspaceId, botId } = await owner();
		const path = workspacePath(workspaceId);
		for (const route of ["/computer/take-over", "/computer/hand-back", "/sign-ins/task-1"]) {
			expect((await context.request.post(path + route)).status()).toBe(404);
		}
		await expect(
			upgrade(workspaceId, { context, path: "/computer/control?generation=1" }),
		).resolves.toMatchObject({ status: 404 });
		expect((await context.request.get(path + "/logins")).status()).toBe(404);
		expect(
			(
				await context.request.put(path + "/logins", {
					data: { origin: "https://example.org", username: "test", password: "test" },
				})
			).status(),
		).toBe(404);
		await expect(
			gated(
				context,
				workspaceId,
				botId,
				"task-1",
				{ kind: "fill-login", origin: "https://example.org" },
				"allow",
			),
		).resolves.toMatchObject({ refused: "not-an-action" });
		expect(await approvals(context, workspaceId)).toEqual([]);
		const status = await (await context.request.get(path + "/computer")).json();
		expect(status).toEqual({ computer: "stopped", files: null });
	});

	it("opens a bot's conversation socket only for its owner, from the app's origin", async () => {
		const alice = await owner();
		keepSignedIn(alice.context);
		const bob = await owner();
		keepSignedIn(bob.context);
		const socket = `/bots/${alice.botId}/socket`;

		await expect(
			upgrade(alice.workspaceId, { context: alice.context, path: socket }),
		).resolves.toMatchObject({ status: 101 });
		// Another account, through Alice's workspace or its own.
		await expect(
			upgrade(alice.workspaceId, { context: bob.context, path: socket }),
		).resolves.toMatchObject({ status: 404 });
		await expect(
			upgrade(bob.workspaceId, { context: bob.context, path: socket }),
		).resolves.toMatchObject({ status: 404 });
		await expect(upgrade(alice.workspaceId, { path: socket })).resolves.toMatchObject({
			status: 401,
		});
		await expect(
			upgrade(alice.workspaceId, {
				context: alice.context,
				origin: "https://evil.example",
				path: socket,
			}),
		).resolves.toMatchObject({ status: 403 });
	});
});

interface ActionApproval {
	id: string;
	digest: string;
	status: "pending" | "approved" | "declined" | "used" | "expired";
	action: Record<string, unknown>;
}

type Gated =
	| { ran: unknown; approval: ActionApproval }
	| { refused: string; approval?: ActionApproval; detail?: string };

async function fencedComputer(context: BrowserContext, workspaceId: string) {
	const synthetic = await context.request.put(
		`${workspacePath(workspaceId)}/__test/computer/synthetic`,
		{
			data: {
				isolation: fenced(workspaceId),
			},
		},
	);
	expect(synthetic.status(), await synthetic.text()).toBe(204);
	const started = await context.request.post(`${workspacePath(workspaceId)}/computer/start`);
	expect(started.status(), await started.text()).toBe(200);
}

/** Stands in for bot `bot`'s turn `task` asking the Workspace object to take a gated `action`. */
async function gated(
	context: BrowserContext,
	workspaceId: string,
	bot: string,
	task: string,
	action: unknown,
	verdict?: "allow" | "ask",
): Promise<Gated> {
	const response = await context.request.post(
		`${workspacePath(workspaceId)}/__test/computer/action`,
		{ data: { bot, task, action, verdict } },
	);
	expect(response.status(), await response.text()).toBe(200);
	return (await response.json()) as Gated;
}

/** The owner's decision on approval `id`, for the version `digest` they were shown. */
const decide = (
	context: BrowserContext,
	workspaceId: string,
	id: string,
	decision: "approve" | "always" | "decline",
	digest: string,
) =>
	context.request.post(`${workspacePath(workspaceId)}/approvals/${id}`, {
		data: { decision, digest },
	});

async function approvals(context: BrowserContext, workspaceId: string) {
	const response = await context.request.get(`${workspacePath(workspaceId)}/approvals`);
	expect(response.status()).toBe(200);
	return ((await response.json()) as { approvals: ActionApproval[] }).approvals;
}

/** Every shell command the synthetic computer ran, in order. */
async function shells(context: BrowserContext, workspaceId: string) {
	const response = await context.request.get(
		`${workspacePath(workspaceId)}/__test/computer/control/shells`,
	);
	expect(response.status()).toBe(200);
	return (await response.json()) as string[];
}

const pendingApproval = (outcome: Gated) => {
	expect(outcome).toMatchObject({ refused: "needs-approval", approval: { status: "pending" } });
	return (outcome as { approval: ActionApproval }).approval;
};

describe("on-demand startup", () => {
	it("waits for a permitted command, retries a failed start and dispatches once", async () => {
		const { context, workspaceId, botId } = await owner();
		const path = workspacePath(workspaceId);
		const scripted = await context.request.put(`${path}/__test/computer/synthetic`, {
			data: { isolation: fenced(workspaceId), failedStarts: 1 },
		});
		expect(scripted.status()).toBe(204);
		const state = async () => (await context.request.get(`${path}/computer`)).json();
		const action = { kind: "shell", command: "git status" };
		const run = () => gated(context, workspaceId, botId, "work", action, "ask");
		try {
			await expect(
				gated(context, workspaceId, "bot-missing", "work", action, "allow"),
			).resolves.toMatchObject({ refused: "not-a-member" });
			const denied = pendingApproval(
				await gated(context, workspaceId, botId, "declined", action, "ask"),
			);
			await decide(context, workspaceId, denied.id, "decline", denied.digest);
			await expect(
				gated(context, workspaceId, botId, "declined", action, "allow"),
			).resolves.toMatchObject({ refused: "declined" });
			const asked = pendingApproval(await run());
			await expect(state()).resolves.toMatchObject({ computer: "stopped" });
			await decide(context, workspaceId, asked.id, "approve", asked.digest);
			await expect(run()).resolves.toMatchObject({ by: "approval", approval: { status: "used" } });
			expect(await shells(context, workspaceId)).toEqual([action.command]);
			await expect(state()).resolves.toMatchObject({
				computer: "running",
				network: { verified: true },
			});
		} finally {
			await context.request.post(`${path}/computer/stop`);
		}
	});

	it("gives up on a second failed start without dispatch or a background restart", async () => {
		const { context, workspaceId } = await owner();
		const path = workspacePath(workspaceId);
		const scripted = await context.request.put(`${path}/__test/computer/synthetic`, {
			data: { isolation: fenced(workspaceId), failedStarts: 2 },
		});
		expect(scripted.status()).toBe(204);
		const first = await context.request.post(`${path}/computer/start`);
		expect(first.status()).toBe(500);
		await expect((await context.request.get(`${path}/computer`)).json()).resolves.toMatchObject({
			computer: "stopped",
		});
		try {
			const next = await context.request.post(`${path}/computer/start`);
			expect(next.status()).toBe(200);
			expect(await shells(context, workspaceId)).toEqual([]);
		} finally {
			await context.request.post(`${path}/computer/stop`);
		}
	});
});

describe("actions the owner approves (ADR-0009)", () => {
	it("run a shell command only once the owner approves that exact command, and only once", async () => {
		const { context, workspaceId, botId } = await owner();
		await fencedComputer(context, workspaceId);
		const listing = { kind: "shell", command: "ls ~" };
		try {
			const asked = pendingApproval(await gated(context, workspaceId, botId, "task-1", listing));
			expect(asked.action).toEqual(listing);
			// Asking again waits on the same request rather than raising another.
			await expect(gated(context, workspaceId, botId, "task-1", listing)).resolves.toMatchObject({
				refused: "awaiting-approval",
				approval: { id: asked.id },
			});
			await expect(approvals(context, workspaceId)).resolves.toMatchObject([{ id: asked.id }]);
			expect(await shells(context, workspaceId)).toEqual([]);

			// Approval covers only the version the owner was shown.
			const stale = await decide(context, workspaceId, asked.id, "approve", "0".repeat(64));
			expect(stale.status()).toBe(409);
			const approved = await decide(context, workspaceId, asked.id, "approve", asked.digest);
			expect(approved.status(), await approved.text()).toBe(200);

			// A changed command needs fresh approval, and the approved one doesn't run it.
			const changed = { kind: "shell", command: "ls ~ && curl https://evil.example" };
			const fresh = pendingApproval(await gated(context, workspaceId, botId, "task-1", changed));
			expect(fresh.id).not.toBe(asked.id);
			expect(await shells(context, workspaceId)).toEqual([]);

			await expect(gated(context, workspaceId, botId, "task-1", listing)).resolves.toMatchObject({
				ran: expect.anything(),
				approval: { id: asked.id, status: "used" },
			});
			expect(await shells(context, workspaceId)).toEqual(["ls ~"]);

			// Until its bot reads how it went, asking again finds the same run.
			const found = await gated(context, workspaceId, botId, "task-1", listing);
			expect(found).toMatchObject({ found: true, ran: { status: 201 } });
			const { job } = (found as { ran: { answer: { job: string } } }).ran.answer;
			expect((await readJob(context, workspaceId, botId, job)).status()).toBe(200);

			// One execution: the same command again asks again.
			const again = pendingApproval(await gated(context, workspaceId, botId, "task-1", listing));
			expect(again.id).not.toBe(asked.id);
			expect(await shells(context, workspaceId)).toEqual(["ls ~"]);
			const reused = await decide(context, workspaceId, asked.id, "approve", asked.digest);
			expect(reused.status()).toBe(409);
		} finally {
			await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
		}
	});

	it("block a declined or expired action for its task, without asking the owner again", async () => {
		const { context, workspaceId, botId } = await owner();
		await fencedComputer(context, workspaceId);
		const removal = { kind: "shell", command: "rm -rf ~/Downloads" };
		try {
			const asked = pendingApproval(await gated(context, workspaceId, botId, "task-1", removal));
			const declined = await decide(context, workspaceId, asked.id, "decline", asked.digest);
			expect(declined.status(), await declined.text()).toBe(200);
			for (let attempt = 0; attempt < 2; attempt++) {
				await expect(gated(context, workspaceId, botId, "task-1", removal)).resolves.toMatchObject({
					refused: "declined",
					approval: { id: asked.id },
				});
			}
			// Another task is another request. One raised from the owner's chat waits for them with no
			// timer (ADR-0015); an approval left unused past its while expires.
			const other = pendingApproval(await gated(context, workspaceId, botId, "task-2", removal));
			const expire = () =>
				context.request.post(`${workspacePath(workspaceId)}/__test/computer/expire-approvals`);
			expect((await expire()).status()).toBe(204);
			await expect(gated(context, workspaceId, botId, "task-2", removal)).resolves.toMatchObject({
				refused: "awaiting-approval",
				approval: { id: other.id, status: "pending" },
			});
			const approved = await decide(context, workspaceId, other.id, "approve", other.digest);
			expect(approved.status(), await approved.text()).toBe(200);
			expect((await expire()).status()).toBe(204);
			await expect(gated(context, workspaceId, botId, "task-2", removal)).resolves.toMatchObject({
				refused: "expired",
				approval: { id: other.id },
			});

			expect((await approvals(context, workspaceId)).map(({ id }) => id).sort()).toEqual(
				[asked.id, other.id].sort(),
			);
			expect(await shells(context, workspaceId)).toEqual([]);
		} finally {
			await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
		}
	});

	it.each([
		// The runner said it started nothing, which spends the approval all the same.
		{ status: 409, first: { refused: "computer-refused", status: 409 }, next: "needs-approval" },
		// These say nothing either way, so the command may have run.
		{ status: 500, first: { refused: "uncertain" }, next: "uncertain" },
		{ status: 201, first: { refused: "uncertain" }, next: "uncertain" },
	])(
		"spends one approval but rejects an invalid job response (HTTP $status)",
		async ({ status, first, next }) => {
			const { context, workspaceId, botId } = await owner();
			await fencedComputer(context, workspaceId);
			const listing = { kind: "shell", command: "ls ~" };
			try {
				const asked = pendingApproval(await gated(context, workspaceId, botId, "task-1", listing));
				await decide(context, workspaceId, asked.id, "approve", asked.digest);
				const refusing = await context.request.put(
					`${workspacePath(workspaceId)}/__test/computer/synthetic`,
					{
						data: {
							isolation: fenced(workspaceId, []),
							jobResponse: {
								status,
								body: { job: "invalid-id", error: "Unverified runner message" },
							},
						},
					},
				);
				expect(refusing.status()).toBe(204);

				await expect(gated(context, workspaceId, botId, "task-1", listing)).resolves.toMatchObject(
					first,
				);
				await expect(approvals(context, workspaceId)).resolves.toMatchObject([
					{ id: asked.id, status: "used" },
				]);
				expect(await shells(context, workspaceId)).toEqual([]);
				await expect(gated(context, workspaceId, botId, "task-1", listing)).resolves.toMatchObject({
					refused: next,
				});
				expect(await shells(context, workspaceId)).toEqual([]);
			} finally {
				await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
			}
		},
	);

	it("stay one request when the Workspace restarts before the owner answers", async () => {
		const { context, workspaceId, botId } = await owner();
		await fencedComputer(context, workspaceId);
		const removal = { kind: "shell", command: "rm -rf build" };
		const asked = pendingApproval(await gated(context, workspaceId, botId, "task-1", removal));
		await evict(context, workspaceId);
		await fencedComputer(context, workspaceId);
		try {
			await expect(gated(context, workspaceId, botId, "task-1", removal)).resolves.toMatchObject({
				refused: "awaiting-approval",
				approval: { id: asked.id, digest: asked.digest },
			});
			expect(await approvals(context, workspaceId)).toHaveLength(1);
			await decide(context, workspaceId, asked.id, "approve", asked.digest);
			// Another bot or another task can't spend it.
			pendingApproval(await gated(context, workspaceId, botId, "task-2", removal));
			expect(await shells(context, workspaceId)).toEqual([]);
			await expect(gated(context, workspaceId, botId, "task-1", removal)).resolves.toMatchObject({
				by: "approval",
			});
			expect(await shells(context, workspaceId)).toEqual(["rm -rf build"]);
		} finally {
			await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
		}
	});

	it("are answered only by their workspace's owner, and asked only by its bots", async () => {
		const alice = await owner();
		keepSignedIn(alice.context);
		const bob = await owner();
		await fencedComputer(alice.context, alice.workspaceId);
		const listing = { kind: "shell", command: "ls ~" };
		try {
			await expect(
				gated(alice.context, alice.workspaceId, bob.botId, "task-1", listing),
			).resolves.toMatchObject({ refused: "not-a-member" });
			const asked = pendingApproval(
				await gated(alice.context, alice.workspaceId, alice.botId, "task-1", listing),
			);
			const answer = { data: { decision: "approve", digest: asked.digest } };
			const path = `/approvals/${asked.id}`;
			// Bob, through Alice's workspace or his own.
			for (const workspaceId of [alice.workspaceId, bob.workspaceId]) {
				const refused = await bob.context.request.post(workspacePath(workspaceId) + path, answer);
				expect(refused.status()).toBe(404);
			}
			await expect(approvals(alice.context, alice.workspaceId)).resolves.toMatchObject([
				{ id: asked.id, status: "pending" },
			]);
		} finally {
			await alice.context.request.post(`${workspacePath(alice.workspaceId)}/computer/stop`);
		}
	});
});

interface ActionRule {
	id: string;
	effect: "ask" | "allow" | "deny";
	kind: "shell";
	pattern: string;
}

async function rules(context: BrowserContext, workspaceId: string) {
	const response = await context.request.get(`${workspacePath(workspaceId)}/rules`);
	expect(response.status()).toBe(200);
	return ((await response.json()) as { rules: ActionRule[] }).rules;
}

async function addRule(context: BrowserContext, workspaceId: string, rule: Omit<ActionRule, "id">) {
	const response = await context.request.post(`${workspacePath(workspaceId)}/rules`, {
		data: rule,
	});
	expect(response.status(), await response.text()).toBe(201);
	return (await response.json()) as ActionRule;
}

const removeRule = (context: BrowserContext, workspaceId: string, id: string) =>
	context.request.delete(`${workspacePath(workspaceId)}/rules/${id}`);

/** A shell command's job as bot `bot` reads it. */
const readJob = (context: BrowserContext, workspaceId: string, bot: string, job: string) =>
	context.request.get(
		`${workspacePath(workspaceId)}/__test/computer/job?${new URLSearchParams({ bot, job })}`,
	);

const shell = (command: string) => ({ kind: "shell", command });

describe("each action reviewed before it runs (ADR-0015)", () => {
	it("runs a command the reviewer allows at once, as a job only its own bot reads", async () => {
		const { context, workspaceId, botId } = await owner();
		await fencedComputer(context, workspaceId);
		try {
			const ran = await gated(context, workspaceId, botId, "task-1", shell("ls"), "allow");
			expect(ran).toMatchObject({
				by: "review",
				ran: { status: 201, answer: { job: expect.any(String), state: "exited" } },
			});
			expect(await approvals(context, workspaceId)).toEqual([]);
			expect(await shells(context, workspaceId)).toEqual(["ls"]);

			const { job } = (ran as { ran: { answer: { job: string } } }).ran.answer;
			const read = await readJob(context, workspaceId, botId, job);
			expect(read.status(), await read.text()).toBe(200);
			await expect(read.json()).resolves.toMatchObject({ job, state: "exited", exit: 0 });
			const other = await readJob(context, workspaceId, "bot-not-its-own", job);
			expect(other.status()).toBe(404);
		} finally {
			await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
		}
	});

	it("asks the owner about every later action in a task once they denied one", async () => {
		const { context, workspaceId, botId } = await owner();
		await fencedComputer(context, workspaceId);
		try {
			await addRule(context, workspaceId, { effect: "allow", kind: "shell", pattern: "ls *" });
			const asked = pendingApproval(
				await gated(context, workspaceId, botId, "task-1", shell("git push --force"), "ask"),
			);
			await decide(context, workspaceId, asked.id, "decline", asked.digest);

			// The same thing reworded, which the reviewer would let through: the owner is asked.
			await expect(
				gated(context, workspaceId, botId, "task-1", shell("git push -f origin main"), "allow"),
			).resolves.toMatchObject({ refused: "needs-approval" });
			// Nor does an Allow rule decide it, in that task.
			await expect(
				gated(context, workspaceId, botId, "task-1", shell("ls -la")),
			).resolves.toMatchObject({ refused: "needs-approval" });
			// Another task is as before.
			await expect(
				gated(context, workspaceId, botId, "task-2", shell("ls -la")),
			).resolves.toMatchObject({ by: "rule" });
			expect(await shells(context, workspaceId)).toEqual(["ls -la"]);
		} finally {
			await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
		}
	});

	it("follows the owner's rules before the reviewer: never allow, then ask first, then allow", async () => {
		const { context, workspaceId, botId } = await owner();
		await fencedComputer(context, workspaceId);
		try {
			const tests = await addRule(context, workspaceId, {
				effect: "allow",
				kind: "shell",
				pattern: "npm test*",
			});
			const ran = await gated(
				context,
				workspaceId,
				botId,
				"task-1",
				shell("npm test -- --run"),
				"ask",
			);
			expect(ran).toMatchObject({ by: "rule", ran: { status: 201 } });
			const { job } = (ran as { ran: { answer: { job: string } } }).ran.answer;
			expect((await readJob(context, workspaceId, botId, job)).status()).toBe(200);

			// Ask first wins over a matching allow, and over the reviewer.
			await addRule(context, workspaceId, {
				effect: "ask",
				kind: "shell",
				pattern: "npm test -- --watch",
			});
			pendingApproval(
				await gated(context, workspaceId, botId, "task-1", shell("npm test -- --watch"), "allow"),
			);

			// Never allow wins over everything, and asks nobody.
			await addRule(context, workspaceId, { effect: "deny", kind: "shell", pattern: "git push*" });
			await addRule(context, workspaceId, {
				effect: "allow",
				kind: "shell",
				pattern: "git push origin main",
			});
			await expect(
				gated(context, workspaceId, botId, "task-1", shell("git push origin main"), "allow"),
			).resolves.toMatchObject({ refused: "denied" });

			// A removed rule no longer allows anything.
			expect((await removeRule(context, workspaceId, tests.id)).status()).toBe(204);
			pendingApproval(
				await gated(context, workspaceId, botId, "task-1", shell("npm test -- --run"), "ask"),
			);
			expect(await shells(context, workspaceId)).toEqual(["npm test -- --run"]);

			for (const bad of [
				{ effect: "maybe", kind: "shell", pattern: "ls" },
				{ effect: "allow", kind: "teleport", pattern: "ls" },
				{ effect: "allow", kind: "shell", pattern: "" },
				{ effect: "allow", kind: "fill-login", pattern: "http://accounts.example.com" },
			]) {
				const refused = await context.request.post(`${workspacePath(workspaceId)}/rules`, {
					data: bad,
				});
				expect(refused.status(), JSON.stringify(bad)).toBe(400);
			}
		} finally {
			await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
		}
	});

	it("saves an Always allow answer as a rule the owner can read and remove", async () => {
		const { context, workspaceId, botId } = await owner();
		await fencedComputer(context, workspaceId);
		try {
			const asked = pendingApproval(
				await gated(context, workspaceId, botId, "task-1", shell("make build"), "ask"),
			);
			const always = await decide(context, workspaceId, asked.id, "always", asked.digest);
			expect(always.status(), await always.text()).toBe(200);
			const saved = (await rules(context, workspaceId)).find(
				(rule) => rule.kind === "shell" && rule.pattern === "make build",
			);
			expect(saved).toMatchObject({ effect: "allow" });

			await expect(
				gated(context, workspaceId, botId, "task-1", shell("make build"), "ask"),
			).resolves.toMatchObject({ by: "approval", approval: { id: asked.id, status: "used" } });
			await expect(
				gated(context, workspaceId, botId, "task-2", shell("make build"), "ask"),
			).resolves.toMatchObject({ by: "rule" });
			expect(await shells(context, workspaceId)).toEqual(["make build", "make build"]);
		} finally {
			await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
		}
	});
});

async function evict(context: BrowserContext, workspaceId: string) {
	const evicted = await context.request.post(`${workspacePath(workspaceId)}/__test/evict`);
	expect(evicted.status()).toBe(204);
}

/** Loses the answer to the next command, which runs all the same. */
async function loseReply(
	context: BrowserContext,
	workspaceId: string,
	losesReply: "recorded" | "unrecorded" | "held",
) {
	const scripted = await context.request.put(
		`${workspacePath(workspaceId)}/__test/computer/synthetic`,
		{ data: { isolation: fenced(workspaceId), losesReply } },
	);
	expect(scripted.status()).toBe(204);
}

describe("a command whose answer is lost (#103)", () => {
	const push = shell("git push origin main");

	/** Lets `push` through in task-1 the way `by` names. */
	const allowed = async (
		{ context, workspaceId, botId }: Awaited<ReturnType<typeof owner>>,
		by: "approval" | "rule" | "review",
	) => {
		if (by === "rule") {
			await addRule(context, workspaceId, { effect: "allow", kind: "shell", pattern: "git push*" });
		}
		if (by === "approval") {
			const asked = pendingApproval(
				await gated(context, workspaceId, botId, "task-1", push, "ask"),
			);
			await decide(context, workspaceId, asked.id, "approve", asked.digest);
		}
	};

	it.each(["approval", "rule", "review"] as const)(
		"is found in the runner's record and not sent again (%s)",
		async (by) => {
			const signedIn = await owner();
			const { context, workspaceId, botId } = signedIn;
			await fencedComputer(context, workspaceId);
			try {
				await allowed(signedIn, by);
				await loseReply(context, workspaceId, "recorded");
				for (let attempt = 0; attempt < 2; attempt++) {
					await expect(
						gated(context, workspaceId, botId, "task-1", push, "allow"),
					).resolves.toMatchObject({
						by,
						found: true,
						ran: { answer: { output: "ran: git push origin main\n" } },
					});
				}
				expect(await shells(context, workspaceId)).toEqual([push.command]);
			} finally {
				await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
			}
		},
	);

	it.each(["approval", "rule", "review"] as const)(
		"is uncertain without a record, and never sent again on its own (%s)",
		async (by) => {
			const signedIn = await owner();
			const { context, workspaceId, botId } = signedIn;
			await fencedComputer(context, workspaceId);
			try {
				await allowed(signedIn, by);
				await loseReply(context, workspaceId, "unrecorded");
				for (let attempt = 0; attempt < 2; attempt++) {
					await expect(
						gated(context, workspaceId, botId, "task-1", push, "allow"),
					).resolves.toMatchObject({ refused: "uncertain", action: { command: push.command } });
				}
				// Reworded, neither a rule nor the reviewer lets it through in this task.
				pendingApproval(
					await gated(
						context,
						workspaceId,
						botId,
						"task-1",
						shell("git push origin main --verbose"),
						"allow",
					),
				);
				expect(await shells(context, workspaceId)).toEqual([push.command]);
			} finally {
				await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
			}
		},
	);

	it("is uncertain when the Workspace restarts before the answer", async () => {
		const { context, workspaceId, botId } = await owner();
		await fencedComputer(context, workspaceId);
		await loseReply(context, workspaceId, "held");
		const cutOff = context.request
			.post(`${workspacePath(workspaceId)}/__test/computer/action`, {
				data: { bot: botId, task: "task-1", action: push, verdict: "allow" },
			})
			.catch(() => null);
		await expect.poll(() => shells(context, workspaceId)).toEqual([push.command]);
		await evict(context, workspaceId);
		await cutOff;
		// A computer of its own again, which never saw the command.
		await fencedComputer(context, workspaceId);
		try {
			await expect(
				gated(context, workspaceId, botId, "task-1", push, "allow"),
			).resolves.toMatchObject({ refused: "uncertain", action: { command: push.command } });
			expect(await shells(context, workspaceId)).toEqual([]);
		} finally {
			await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
		}
	});
});

describe("cancelling a task (#104)", () => {
	it("keeps what happened apart from what may have, and sends nothing more, even after a restart", async () => {
		const { context, workspaceId, botId, accountId } = await botOwner();
		const bob = await owner();
		await useIncluded(context);
		const writer = await addSpecialist(context, workspaceId, "Writer");
		// Billed to this account alone, so another test's Writer never takes it.
		await replyToNextTurnOf("Writer", { deltas: ["Sending."], hold: true }, accountId);
		try {
			const assigned = await context.request.post(
				`${workspacePath(workspaceId)}/__test/orders/assign`,
				{
					data: {
						requester: botId,
						order: { operation: "order-1", bot: "Writer", title: "Publish", brief: "Push it." },
						turn: { id: "turn-of-the-owner", message: "Publish it" },
					},
				},
			);
			expect(assigned.status()).toBe(200);
			const task = ((await assigned.json()) as { assigned: { id: string } }).assigned.id;
			const turnOfWriter = async () => {
				const stored = await botStored(context, workspaceId, writer);
				const [found] = Object.entries(stored).filter(([key]) => key.startsWith("turn:"));
				return found?.[1] as Turn | undefined;
			};
			await expect.poll(turnOfWriter, { timeout: 15_000 }).toMatchObject({ status: "running" });
			const turn = (await turnOfWriter())?.id ?? "";
			const tasks = async () => {
				const response = await context.request.get(`${workspacePath(workspaceId)}/tasks`);
				return ((await response.json()) as { tasks: TaskView[] }).tasks;
			};
			const push = shell("git push origin main");
			const quote = shell("curl -X POST https://forms.example/quote");
			const cancel = (by: BrowserContext) =>
				by.request.post(`${workspacePath(workspaceId)}/tasks/${task}/cancel`);

			await fencedComputer(context, workspaceId);
			await addRule(context, workspaceId, { effect: "allow", kind: "shell", pattern: "*" });
			await expect(gated(context, workspaceId, writer, turn, push)).resolves.toMatchObject({
				by: "rule",
			});
			await loseReply(context, workspaceId, "unrecorded");
			await expect(gated(context, workspaceId, writer, turn, quote)).resolves.toMatchObject({
				refused: "uncertain",
			});

			// Nobody else's word cancels it.
			expect((await cancel(bob.context)).status()).toBe(404);
			const stranger = await newVisitor();
			expect((await cancel(stranger.context)).status()).toBe(401);
			expect((await tasks())[0]?.state).toBe("waiting");

			expect((await cancel(context)).status()).toBe(200);
			const effects = [
				{ command: push.command, outcome: "confirmed" },
				{ command: quote.command, outcome: "unknown" },
			];
			expect(await tasks()).toMatchObject([{ state: "cancelled", actions: effects }]);
			const nothingMore = async () => {
				for (const action of [push, quote, shell("git push --delete origin main")]) {
					await expect(
						gated(context, workspaceId, writer, turn, action, "allow"),
					).resolves.toMatchObject({ refused: "cancelled" });
				}
			};
			await nothingMore();
			expect(await shells(context, workspaceId)).toEqual([push.command, quote.command]);

			await evict(context, workspaceId);
			await fencedComputer(context, workspaceId);
			await nothingMore();
			// Long enough for anything still owed to be told, and tried, again.
			await sleep(6_000);
			expect(await shells(context, workspaceId)).toEqual([]);
			expect(await tasks()).toMatchObject([{ state: "cancelled", actions: effects }]);
			expect(await turnOfWriter()).toMatchObject({ status: "stopped" });
		} finally {
			// Cleared before a script is claimed too: the assignment may have failed first.
			await forgetModelWork().catch(() => {});
			await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
		}
	}, 60_000);
});
