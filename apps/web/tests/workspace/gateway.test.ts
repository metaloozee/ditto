import { randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import type { BrowserContext, Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import { RESTART_RETRY_SECONDS } from "../../src/workspace-rpc.ts";
import {
	COMPUTER_LIFETIME_SECONDS,
	COOKIE_ENCRYPTION_KEY,
	LOGIN_ENCRYPTION_KEY,
	SESSION_EXPIRES_IN,
} from "../auth/setup.ts";
import {
	appUrl,
	continueWithGitHub,
	gitHubUser,
	keepSignedIn,
	newVisitor,
} from "../auth/visitor.ts";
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

	it("reports to the owner that every named binding resolves, without revealing the cookie key", async () => {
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
			COOKIE_ENCRYPTION_KEY: "resolved",
			LOGIN_ENCRYPTION_KEY: "resolved",
		});
		expect(body).not.toContain(COOKIE_ENCRYPTION_KEY);
		expect(body).not.toContain(LOGIN_ENCRYPTION_KEY);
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

	it("lets the owner reclaim a take-over from another session, where only a hand-back of the reclaim returns the screen", async () => {
		const laptop = await owner();
		keepSignedIn(laptop.context);
		const phone = await owner(laptop.user);
		keepSignedIn(phone.context);
		const bob = await owner();
		const { workspaceId } = laptop;
		expect(phone.workspaceId).toBe(workspaceId);
		const post = (context: BrowserContext, path: string, data?: unknown) =>
			context.request.post(workspacePath(workspaceId) + path, { data }).then(async (response) => ({
				status: response.status(),
				body: (await response.json()) as unknown,
			}));
		const screen = async () =>
			(
				(await (
					await laptop.context.request.get(`${workspacePath(workspaceId)}/computer`)
				).json()) as {
					screen: unknown;
				}
			).screen;
		const control = (generation: number) => `/computer/control?generation=${generation}`;

		const synthetic = await laptop.context.request.put(
			`${workspacePath(workspaceId)}/__test/computer/synthetic`,
			{
				data: {
					isolation: fenced(workspaceId, []),
				},
			},
		);
		expect(synthetic.status()).toBe(204);
		try {
			await expect(post(laptop.context, "/computer/start")).resolves.toMatchObject({ status: 200 });
			await expect(post(laptop.context, "/computer/take-over")).resolves.toEqual({
				status: 200,
				body: { generation: 1, holder: "owner", ready: true },
			});
			// The laptop's tab opens its socket, forwarded to a computer with no screen to give it:
			// a socket the computer refused doesn't spend the take-over.
			await expect(
				upgrade(workspaceId, { context: laptop.context, path: control(1) }),
			).resolves.toMatchObject({ status: 502 });
			await expect(screen()).resolves.toEqual({
				generation: 1,
				holder: "owner",
				ready: true,
				input: "unopened",
			});

			// Another account can neither reclaim nor hand back.
			await expect(post(bob.context, "/computer/take-over")).resolves.toMatchObject({
				status: 404,
			});
			await expect(
				post(bob.context, "/computer/hand-back", { generation: 1 }),
			).resolves.toMatchObject({ status: 404 });
			await expect(
				upgrade(workspaceId, { context: bob.context, path: control(1) }),
			).resolves.toMatchObject({ status: 404 });

			await expect(post(phone.context, "/computer/take-over")).resolves.toEqual({
				status: 200,
				body: { generation: 2, holder: "owner", ready: true },
			});
			// The laptop's take-over is gone: no socket and no hand-back under it.
			await expect(
				upgrade(workspaceId, { context: laptop.context, path: control(1) }),
			).resolves.toMatchObject({ status: 409 });
			await expect(
				post(laptop.context, "/computer/hand-back", { generation: 1 }),
			).resolves.toMatchObject({ status: 409 });
			await expect(screen()).resolves.toMatchObject({ generation: 2, holder: "owner" });

			// Either of the owner's sessions hands back the reclaim, once.
			await expect(post(laptop.context, "/computer/hand-back", { generation: 2 })).resolves.toEqual(
				{
					status: 200,
					body: { generation: 3, holder: "bot", ready: true },
				},
			);
			await expect(
				post(phone.context, "/computer/hand-back", { generation: 2 }),
			).resolves.toMatchObject({ status: 409 });
			await expect(screen()).resolves.toEqual({ generation: 3, holder: "bot", ready: true });
		} finally {
			await post(laptop.context, "/computer/stop");
		}
	});

	it("tries again to start a taken-over computer whose restart failed, at once on a reclaim, until the owner stops it", async () => {
		const { context, workspaceId } = await owner();
		keepSignedIn(context);
		const path = workspacePath(workspaceId);
		const computer = async () =>
			(await (await context.request.get(`${path}/computer`)).json()) as {
				computer: "running" | "stopped";
				starting?: true;
				deadline?: string;
				screen: unknown;
			};
		const restarting = { computer: "stopped", starting: true };
		/** The next time the synthetic computer is reached, as its restart's hold is, it drops. */
		const dropNextReach = async () => {
			const synthetic = await context.request.put(`${path}/__test/computer/synthetic`, {
				data: {
					unreachable: 1,
					isolation: fenced(workspaceId, []),
				},
			});
			expect(synthetic.status()).toBe(204);
		};
		const pastDeadline = { timeout: (COMPUTER_LIFETIME_SECONDS + 30) * 1000, interval: 1000 };

		await dropNextReach();
		try {
			expect((await context.request.post(`${path}/computer/start`)).status()).toBe(200);
			const taken = await context.request.post(`${path}/computer/take-over`);
			expect(await taken.json()).toEqual({ generation: 1, holder: "owner", ready: true });
			// Spent by the take-over, so set again for the restart.
			await dropNextReach();
			const { deadline } = await computer();

			// The deadline's restart fails, and the computer says it is restarting...
			await expect.poll(computer, pastDeadline).toMatchObject(restarting);
			// ...as it is: the next try brings it back, still taken over.
			await expect
				.poll(async () => (await computer()).computer, { timeout: 60_000, interval: 1000 })
				.toBe("running");
			const back = await computer();
			expect(back.deadline).not.toBe(deadline);
			expect(back.screen).toEqual({
				generation: 1,
				holder: "owner",
				ready: true,
				input: "restarted",
			});

			// Its next restart fails too, but the owner's reclaim doesn't wait for the next try.
			await dropNextReach();
			await expect.poll(computer, pastDeadline).toMatchObject(restarting);
			const reclaimed = await context.request.post(`${path}/computer/take-over`);
			expect(await reclaimed.json()).toEqual({ generation: 2, holder: "owner", ready: true });

			// Once the owner stops it, nothing starts it again.
			const stopped = await context.request.post(`${path}/computer/stop`);
			expect(await stopped.json()).not.toHaveProperty("starting");
			await sleep(RESTART_RETRY_SECONDS * 1000 + 5000);
			const after = await computer();
			expect(after.computer).toBe("stopped");
			expect(after).not.toHaveProperty("starting");
		} finally {
			await context.request.post(`${path}/computer/stop`);
		}
	}, 300_000);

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

/**
 * A running synthetic computer behind a verified fence, with every host in `hosts` approved,
 * whose screen shows `page`.
 */
async function fencedComputer(
	context: BrowserContext,
	workspaceId: string,
	hosts: string[] = [],
	page?: string,
) {
	if (hosts.length > 0) {
		const listed = await context.request.put(`${workspacePath(workspaceId)}/hosts`, {
			data: { hosts },
		});
		expect(listed.status(), await listed.text()).toBe(200);
	}
	const synthetic = await context.request.put(
		`${workspacePath(workspaceId)}/__test/computer/synthetic`,
		{
			data: {
				isolation: fenced(workspaceId, hosts),
				page,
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

	it("refuse a shell command while the owner holds the screen, keeping its approval", async () => {
		const { context, workspaceId, botId } = await owner();
		await fencedComputer(context, workspaceId);
		const listing = { kind: "shell", command: "ls ~" };
		try {
			const asked = pendingApproval(await gated(context, workspaceId, botId, "task-1", listing));
			await decide(context, workspaceId, asked.id, "approve", asked.digest);
			const taken = await context.request.post(`${workspacePath(workspaceId)}/computer/take-over`);
			expect(taken.status()).toBe(200);
			const { generation } = (await taken.json()) as { generation: number };

			// Take-over suspended every shell; a new one must not start behind the owner's back.
			await expect(gated(context, workspaceId, botId, "task-1", listing)).resolves.toMatchObject({
				refused: "taken-over",
			});
			expect(await shells(context, workspaceId)).toEqual([]);

			await context.request.post(`${workspacePath(workspaceId)}/computer/hand-back`, {
				data: { generation },
			});
			await expect(gated(context, workspaceId, botId, "task-1", listing)).resolves.toMatchObject({
				approval: { id: asked.id, status: "used" },
			});
			expect(await shells(context, workspaceId)).toEqual(["ls ~"]);
		} finally {
			await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
		}
	});

	it("keep their approval when the computer refuses the action without taking it", async () => {
		const { context, workspaceId, botId } = await owner();
		await fencedComputer(context, workspaceId);
		const listing = { kind: "shell", command: "ls ~" };
		try {
			const asked = pendingApproval(await gated(context, workspaceId, botId, "task-1", listing));
			await decide(context, workspaceId, asked.id, "approve", asked.digest);
			// As the image refuses an action sent under a generation it no longer holds.
			const refusing = await context.request.put(
				`${workspacePath(workspaceId)}/__test/computer/synthetic`,
				{
					data: {
						isolation: fenced(workspaceId, []),
						refusesActions: 1,
					},
				},
			);
			expect(refusing.status()).toBe(204);

			await expect(gated(context, workspaceId, botId, "task-1", listing)).resolves.toMatchObject({
				refused: "computer-refused",
				status: 409,
				approval: { id: asked.id, status: "approved" },
			});
			expect(await shells(context, workspaceId)).toEqual([]);
			await expect(gated(context, workspaceId, botId, "task-1", listing)).resolves.toMatchObject({
				approval: { id: asked.id, status: "used" },
			});
			expect(await shells(context, workspaceId)).toEqual(["ls ~"]);
		} finally {
			await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
		}
	});

	it("are answered only by their workspace's owner, and asked only by its bots", async () => {
		const alice = await owner();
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

/** Saves the owner's login for `origin`, as the owner's settings would. */
async function saveLogin(
	context: BrowserContext,
	workspaceId: string,
	login: { origin: string; username: string; password: string },
) {
	return context.request.put(`${workspacePath(workspaceId)}/logins`, { data: login });
}

/** Shows `page` on the running synthetic computer's screen, as a navigation would. */
async function showPage(context: BrowserContext, workspaceId: string, page: string) {
	const response = await context.request.put(
		`${workspacePath(workspaceId)}/__test/computer/synthetic`,
		{
			data: {
				isolation: fenced(workspaceId, ["accounts.example.com"]),
				page,
			},
		},
	);
	expect(response.status(), await response.text()).toBe(204);
}

/** Every login the synthetic computer filled, in order. */
async function fills(context: BrowserContext, workspaceId: string) {
	const response = await context.request.get(
		`${workspacePath(workspaceId)}/__test/computer/control/fills`,
	);
	expect(response.status()).toBe(200);
	return (await response.json()) as unknown[];
}

const ACCOUNTS = "https://accounts.example.com";
const LOGIN = { origin: ACCOUNTS, username: "owner@example.com", password: "correct-horse-7781" };

describe("saved logins (#88)", () => {
	it("are kept encrypted outside the computer, and only their origins are ever shown", async () => {
		const { context, workspaceId } = await owner();
		const saved = await saveLogin(context, workspaceId, LOGIN);
		expect(saved.status(), await saved.text()).toBe(200);

		const listed = await context.request.get(`${workspacePath(workspaceId)}/logins`);
		expect(listed.status()).toBe(200);
		const shown = await listed.text();
		expect(JSON.parse(shown)).toEqual({
			logins: [{ origin: ACCOUNTS, savedAt: expect.any(String) }],
		});
		expect(shown).not.toContain(LOGIN.password);
		expect(shown).not.toContain(LOGIN.username);

		const stored = await context.request.get(
			`${workspacePath(workspaceId)}/__test/computer/stored?prefix=login:`,
		);
		expect(stored.status()).toBe(200);
		const kept = await stored.text();
		expect(kept).toContain(ACCOUNTS);
		expect(kept).not.toContain(LOGIN.password);
		expect(kept).not.toContain(LOGIN.username);
	});

	it("are saved only for one exact https origin", async () => {
		const { context, workspaceId } = await owner();
		for (const origin of [
			"http://accounts.example.com",
			"https://accounts.example.com/signin",
			"https://accounts.example.com:8443",
			"https://owner@accounts.example.com",
			"https://*.example.com",
			"accounts.example.com",
		]) {
			const refused = await saveLogin(context, workspaceId, { ...LOGIN, origin });
			expect(refused.status(), origin).toBe(400);
		}
		const empty = await saveLogin(context, workspaceId, { ...LOGIN, password: "" });
		expect(empty.status()).toBe(400);
		const listed = await context.request.get(`${workspacePath(workspaceId)}/logins`);
		await expect(listed.json()).resolves.toEqual({ logins: [] });
	});

	it("are another account's to neither read nor change", async () => {
		const alice = await owner();
		const bob = await owner();
		await saveLogin(alice.context, alice.workspaceId, LOGIN);
		const path = `${workspacePath(alice.workspaceId)}/logins`;
		expect((await bob.context.request.get(path)).status()).toBe(404);
		expect((await bob.context.request.put(path, { data: LOGIN })).status()).toBe(404);
		const one = `${path}/${encodeURIComponent(ACCOUNTS)}`;
		expect((await bob.context.request.delete(one)).status()).toBe(404);
	});

	it("are removed by origin, after which nothing is filled", async () => {
		const { context, workspaceId, botId } = await owner();
		await saveLogin(context, workspaceId, LOGIN);
		const path = `${workspacePath(workspaceId)}/logins`;
		const removed = await context.request.delete(`${path}/${encodeURIComponent(ACCOUNTS)}`);
		expect(removed.status(), await removed.text()).toBe(204);
		await expect((await context.request.get(path)).json()).resolves.toEqual({ logins: [] });
		const again = await context.request.delete(`${path}/${encodeURIComponent(ACCOUNTS)}`);
		expect(again.status()).toBe(404);
		await expect(
			gated(context, workspaceId, botId, "task-1", { kind: "fill-login", origin: ACCOUNTS }),
		).resolves.toMatchObject({ refused: "no-login" });
	});

	it("fill only on their own approved origin, once per approval of that origin", async () => {
		const { context, workspaceId, botId } = await owner();
		await saveLogin(context, workspaceId, LOGIN);
		await fencedComputer(context, workspaceId, ["accounts.example.com"], `${ACCOUNTS}/signin`);
		const fill = { kind: "fill-login", origin: ACCOUNTS };
		try {
			await expect(
				gated(context, workspaceId, botId, "task-1", {
					kind: "fill-login",
					origin: "https://other.example.com",
				}),
			).resolves.toMatchObject({ refused: "no-login" });
			// Saved, but not an approved site: the computer may not reach it, so nothing is filled there.
			await saveLogin(context, workspaceId, { ...LOGIN, origin: "https://other.example.com" });
			await expect(
				gated(context, workspaceId, botId, "task-1", {
					kind: "fill-login",
					origin: "https://other.example.com",
				}),
			).resolves.toMatchObject({ refused: "not-approved-site" });

			const asked = pendingApproval(await gated(context, workspaceId, botId, "task-1", fill));
			expect(JSON.stringify(asked)).not.toContain(LOGIN.password);
			await decide(context, workspaceId, asked.id, "approve", asked.digest);

			// The screen moved to another site: nothing is filled, and the approval stands.
			await showPage(context, workspaceId, "https://evil.example/accounts.example.com");
			await expect(gated(context, workspaceId, botId, "task-1", fill)).resolves.toMatchObject({
				refused: "wrong-page",
			});
			await showPage(context, workspaceId, "https://accounts.example.com.evil.example/signin");
			await expect(gated(context, workspaceId, botId, "task-1", fill)).resolves.toMatchObject({
				refused: "wrong-page",
			});
			expect(await fills(context, workspaceId)).toEqual([]);

			await showPage(context, workspaceId, `${ACCOUNTS}/signin`);
			const ran = await gated(context, workspaceId, botId, "task-1", fill);
			expect(ran).toMatchObject({ approval: { id: asked.id, status: "used" } });
			expect(JSON.stringify(ran)).not.toContain(LOGIN.password);
			expect(await fills(context, workspaceId)).toEqual([LOGIN]);

			pendingApproval(await gated(context, workspaceId, botId, "task-1", fill));
			expect(await fills(context, workspaceId)).toHaveLength(1);
		} finally {
			await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
		}
	});
});

interface ActionRule {
	id: string;
	effect: "ask" | "allow" | "deny";
	kind: "shell" | "fill-login";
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
			await expect(
				gated(context, workspaceId, botId, "task-1", shell("npm test -- --run"), "ask"),
			).resolves.toMatchObject({ by: "rule", ran: { status: 201 } });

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

	it("asks before every saved-login fill until the owner removes that rule", async () => {
		const { context, workspaceId, botId } = await owner();
		await saveLogin(context, workspaceId, LOGIN);
		await fencedComputer(context, workspaceId, ["accounts.example.com"], `${ACCOUNTS}/signin`);
		const fill = { kind: "fill-login", origin: ACCOUNTS };
		try {
			const builtIn = (await rules(context, workspaceId)).find(
				(rule) => rule.kind === "fill-login",
			);
			expect(builtIn).toMatchObject({ effect: "ask", pattern: "*" });
			pendingApproval(await gated(context, workspaceId, botId, "task-1", fill, "allow"));

			expect((await removeRule(context, workspaceId, builtIn?.id ?? "")).status()).toBe(204);
			await expect(
				gated(context, workspaceId, botId, "task-2", fill, "allow"),
			).resolves.toMatchObject({ by: "review", ran: { status: 200 } });
			expect(await fills(context, workspaceId)).toEqual([LOGIN]);
		} finally {
			await context.request.post(`${workspacePath(workspaceId)}/computer/stop`);
		}
	});
});
