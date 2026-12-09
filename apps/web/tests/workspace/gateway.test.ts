import { randomBytes } from "node:crypto";
import { request as httpRequest } from "node:http";
import { setTimeout as sleep } from "node:timers/promises";

import type { BrowserContext, Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import { RESTART_RETRY_SECONDS } from "../../src/workspace-rpc.ts";
import {
	COMPUTER_LIFETIME_SECONDS,
	COOKIE_ENCRYPTION_KEY,
	SESSION_EXPIRES_IN,
} from "../auth/setup.ts";
import {
	appUrl,
	continueWithGitHub,
	gitHubUser,
	keepSignedIn,
	newVisitor,
} from "../auth/visitor.ts";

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
		});
		expect(body).not.toContain(COOKIE_ENCRYPTION_KEY);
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
					isolation: {
						status: 200,
						body: JSON.stringify({
							workspace: workspaceId,
							isolation: "filter-user-only",
							hosts: [],
						}),
					},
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
					isolation: {
						status: 200,
						body: JSON.stringify({
							workspace: workspaceId,
							isolation: "filter-user-only",
							hosts: [],
						}),
					},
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
