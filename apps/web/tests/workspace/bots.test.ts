import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import { continueWithGitHub, gitHubUser, keepSignedIn, newVisitor } from "../auth/visitor.ts";

interface Bot {
	id: string;
	name: string;
}

interface OpenedWorkspace {
	workspaceId: string;
	chiefOfStaff: Bot;
}

/** Signs a new account in. Landing on the home opens its workspace once already. */
async function signedIn() {
	const visitor = await newVisitor();
	await continueWithGitHub(visitor.page, gitHubUser());
	return visitor.context;
}

async function openWorkspace(context: BrowserContext): Promise<OpenedWorkspace> {
	const response = await context.request.post("/api/workspaces/open");
	expect(response.status()).toBe(200);
	return (await response.json()) as OpenedWorkspace;
}

/** The workspace's bot list as its owner reads it, from the D1 projection. */
async function botList(context: BrowserContext, workspaceId: string): Promise<Bot[]> {
	const response = await context.request.get(`/api/workspaces/${workspaceId}/bots`);
	expect(response.status()).toBe(200);
	return ((await response.json()) as { bots: Bot[] }).bots;
}

/** The Workspace object's membership, the authority, read through the owner's test hook. */
async function members(context: BrowserContext, workspaceId: string): Promise<Bot[]> {
	const response = await context.request.get(`/api/workspaces/${workspaceId}/__test/members`);
	expect(response.status()).toBe(200);
	return (await response.json()) as Bot[];
}

const OWNER_TURN = { id: "turn-of-the-owner", message: "Create a bot" };

/** The Workspace's answer to `requester`'s order for a bot named `name`. */
async function createBot(
	context: BrowserContext,
	workspaceId: string,
	requester: string,
	name: string,
	{ operation = crypto.randomUUID() as string, turn = OWNER_TURN as object } = {},
) {
	const response = await context.request.post(
		`/api/workspaces/${workspaceId}/__test/orders/create-bot`,
		{ data: { requester, order: { operation, name }, turn } },
	);
	expect(response.status()).toBe(200);
	return (await response.json()) as { created?: Bot; refused?: string };
}

describe("the workspace bot list", () => {
	it("is readable and repairable only by the workspace's owner", async () => {
		const owner = await signedIn();
		keepSignedIn(owner);
		const other = await signedIn();
		const { workspaceId } = await openWorkspace(owner);
		const { context: signedOut } = await newVisitor();

		const foreignRead = await other.request.get(`/api/workspaces/${workspaceId}/bots`);
		const foreignReconcile = await other.request.post(`/api/workspaces/${workspaceId}/reconcile`);
		const guessed = await other.request.get("/api/workspaces/ws-guessed/bots");
		const anonymous = await signedOut.request.get(`/api/workspaces/${workspaceId}/bots`);
		const foreignMembers = await other.request.get(`/api/workspaces/${workspaceId}/__test/members`);
		const foreignDamage = await other.request.delete(
			`/api/workspaces/${workspaceId}/__test/bot-list`,
		);

		expect(foreignRead.status()).toBe(404);
		expect(foreignReconcile.status()).toBe(404);
		expect(guessed.status()).toBe(404);
		expect(anonymous.status()).toBe(401);
		expect(foreignMembers.status()).toBe(404);
		expect(foreignDamage.status()).toBe(404);
		await expect(botList(owner, workspaceId)).resolves.toHaveLength(1);
	});
});

describe("creating a bot (#99)", () => {
	it("refuses a name it can't tell apart, an empty or long one, and an eleventh specialist", async () => {
		const context = await signedIn();
		const { workspaceId, chiefOfStaff } = await openWorkspace(context);
		const create = (name: string) => createBot(context, workspaceId, chiefOfStaff.id, name);
		await create("Bubble");

		expect((await create("bUBBLE ")).refused).toMatch(/already a bot named/);
		expect((await create("ditto")).refused).toMatch(/already a bot named/);
		expect((await create("  ")).refused).toMatch(/up to 40 characters/);
		expect((await create("x".repeat(41))).refused).toMatch(/up to 40 characters/);

		for (let count = 2; count <= 10; count++) {
			expect((await create(`Bot ${count}`)).created).toBeDefined();
		}
		expect((await create("Bot 11")).refused).toMatch(/already has 10 specialists/);
		await expect(members(context, workspaceId)).resolves.toHaveLength(11);
	});

	it("takes the order only from Ditto, in a turn the owner started", async () => {
		const context = await signedIn();
		const { workspaceId, chiefOfStaff } = await openWorkspace(context);
		const { created } = await createBot(context, workspaceId, chiefOfStaff.id, "Bubble");

		const bySpecialist = await createBot(context, workspaceId, created?.id ?? "", "Helper");
		const onTask = await createBot(context, workspaceId, chiefOfStaff.id, "Helper", {
			turn: { id: "turn-1", task: "task-1" },
		});

		expect(bySpecialist.refused).toMatch(/Only Ditto/);
		expect(onTask.refused).toMatch(/owner's own message/);
		await expect(members(context, workspaceId)).resolves.toEqual([chiefOfStaff, created]);
	});
});

describe("the owner creating a bot", () => {
	/** The answer to the owner's own order, as the New bot form sends it. */
	const order = (
		context: BrowserContext,
		workspaceId: string,
		sent: { name: string; role?: string; operation?: string },
	) =>
		context.request.post(`/api/workspaces/${workspaceId}/bots`, {
			data: { operation: crypto.randomUUID(), ...sent },
		});

	it("adds the bot once with its role, however often the order arrives", async () => {
		const context = await signedIn();
		const { workspaceId, chiefOfStaff } = await openWorkspace(context);
		const sent = { operation: "order-1", name: "  Bubble ", role: " Reads  vendor sites " };

		const first = await order(context, workspaceId, sent);
		const again = await order(context, workspaceId, sent);

		expect(first.status()).toBe(201);
		const created: unknown = await first.json();
		expect(created).toEqual({
			id: expect.any(String),
			name: "Bubble",
			role: "Reads vendor sites",
		});
		await expect(again.json()).resolves.toEqual(created);
		await expect(members(context, workspaceId)).resolves.toEqual([chiefOfStaff, created]);
		await expect(botList(context, workspaceId)).resolves.toHaveLength(2);
	});

	it("is refused to another account and to a visitor without a session", async () => {
		const context = await signedIn();
		keepSignedIn(context);
		const other = await signedIn();
		const { context: signedOut } = await newVisitor();
		const { workspaceId, chiefOfStaff } = await openWorkspace(context);

		expect((await order(other, workspaceId, { name: "Intruder" })).status()).toBe(404);
		expect((await order(signedOut, workspaceId, { name: "Intruder" })).status()).toBe(401);

		await expect(members(context, workspaceId)).resolves.toEqual([chiefOfStaff]);
	});
});
