import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import { continueWithGitHub, gitHubUser, keepSignedIn, newVisitor } from "../auth/visitor.ts";
import { owner, post } from "../models/owner.ts";
import { replyToNextTurnOf, useIncluded, workersAiConversations } from "../models/workers-ai.ts";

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

async function openWorkspace(
	context: BrowserContext,
	headers?: Record<string, string>,
): Promise<OpenedWorkspace> {
	const response = await context.request.post("/api/workspaces/open", { headers });
	expect(response.status()).toBe(200);
	return (await response.json()) as OpenedWorkspace;
}

/** The workspace's bot list as its owner reads it, from the D1 projection. */
async function botList(context: BrowserContext, workspaceId: string): Promise<Bot[]> {
	const response = await context.request.get(`/api/workspaces/${workspaceId}/bots`);
	expect(response.status()).toBe(200);
	return ((await response.json()) as { bots: Bot[] }).bots;
}

async function reconcile(context: BrowserContext, workspaceId: string): Promise<void> {
	const response = await context.request.post(`/api/workspaces/${workspaceId}/reconcile`);
	expect(response.status()).toBe(204);
}

/** Test stage only: the Workspace object fails its bot-list update during this open. */
const failProjection = { "x-test-fault": "projection" };

/** The Workspace object's membership, the authority, read through the owner's test hook. */
async function members(context: BrowserContext, workspaceId: string): Promise<Bot[]> {
	const response = await context.request.get(`/api/workspaces/${workspaceId}/__test/members`);
	expect(response.status()).toBe(200);
	return (await response.json()) as Bot[];
}

/** Test stage only: writes the D1 bot list behind the Workspace object's back. */
async function damageBotList(
	context: BrowserContext,
	workspaceId: string,
	init: { method: "DELETE" } | { add: Bot },
) {
	const path = `/api/workspaces/${workspaceId}/__test/bot-list`;
	const response =
		"add" in init
			? await context.request.post(path, { data: init.add })
			: await context.request.delete(path);
	expect(response.status()).toBe(204);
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

const stray = { id: "bot-stray", name: "Stray" };

describe("the workspace bot list", () => {
	it("holds exactly the Chief of Staff after a first open", async () => {
		const context = await signedIn();

		const opened = await openWorkspace(context);

		await expect(botList(context, opened.workspaceId)).resolves.toEqual([opened.chiefOfStaff]);
	});

	it("lets an open succeed when the bot-list update fails, and the next open repairs it", async () => {
		const context = await signedIn();
		const { workspaceId } = await openWorkspace(context);
		await damageBotList(context, workspaceId, { method: "DELETE" });

		const opened = await openWorkspace(context, failProjection);

		expect(opened.chiefOfStaff).toEqual({ id: expect.any(String), name: "Ditto" });
		await expect(members(context, workspaceId)).resolves.toEqual([opened.chiefOfStaff]);
		await expect(botList(context, workspaceId)).resolves.toEqual([]);
		await expect(openWorkspace(context)).resolves.toEqual(opened);
		await expect(botList(context, workspaceId)).resolves.toEqual([opened.chiefOfStaff]);
	});

	it("repairs a failed bot-list update on an explicit reconcile, and a replay changes nothing", async () => {
		const context = await signedIn();
		const { workspaceId } = await openWorkspace(context);
		await damageBotList(context, workspaceId, { method: "DELETE" });
		const opened = await openWorkspace(context, failProjection);

		await reconcile(context, workspaceId);
		await reconcile(context, workspaceId);

		await expect(botList(context, workspaceId)).resolves.toEqual([opened.chiefOfStaff]);
	});

	it("removes a bot-list row with no matching member, and never takes it as a member", async () => {
		const context = await signedIn();
		const opened = await openWorkspace(context);
		await damageBotList(context, opened.workspaceId, { add: stray });
		await expect(botList(context, opened.workspaceId)).resolves.toContainEqual(stray);

		await reconcile(context, opened.workspaceId);

		await expect(botList(context, opened.workspaceId)).resolves.toEqual([opened.chiefOfStaff]);
		await expect(members(context, opened.workspaceId)).resolves.toEqual([opened.chiefOfStaff]);
	});

	it("keeps membership and the bot list in agreement across an eviction", async () => {
		const context = await signedIn();
		const opened = await openWorkspace(context);
		await damageBotList(context, opened.workspaceId, { add: stray });

		const evicted = await context.request.post(
			`/api/workspaces/${opened.workspaceId}/__test/evict`,
		);
		expect(evicted.status()).toBe(204);
		await expect(openWorkspace(context)).resolves.toEqual(opened);

		await expect(members(context, opened.workspaceId)).resolves.toEqual([opened.chiefOfStaff]);
		await expect(botList(context, opened.workspaceId)).resolves.toEqual([opened.chiefOfStaff]);
	});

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
	it("adds the named specialist once, however often its order arrives", async () => {
		const context = await signedIn();
		const { workspaceId, chiefOfStaff } = await openWorkspace(context);

		const operation = "order-1";
		const { created } = await createBot(context, workspaceId, chiefOfStaff.id, "  Bubble ", {
			operation,
		});
		const again = await createBot(context, workspaceId, chiefOfStaff.id, "Bubble", { operation });

		expect(created).toEqual({ id: expect.any(String), name: "Bubble" });
		expect(again.created).toEqual(created);
		await expect(members(context, workspaceId)).resolves.toEqual([chiefOfStaff, created]);
		// The list is in no particular order.
		const listed = await botList(context, workspaceId);
		expect(listed).toHaveLength(2);
		expect(listed).toEqual(expect.arrayContaining([chiefOfStaff, created]));
	});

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

	it("never lets another bot take Ditto's place in the workspace", async () => {
		const context = await signedIn();
		const opened = await openWorkspace(context);

		const taken = await context.request.post(
			`/api/workspaces/${opened.workspaceId}/__test/members`,
			{ data: { id: opened.chiefOfStaff.id, name: "Impostor" } },
		);

		expect(taken.status()).toBe(409);
		await expect(openWorkspace(context)).resolves.toEqual(opened);
		await expect(members(context, opened.workspaceId)).resolves.toEqual([opened.chiefOfStaff]);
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

	it("says why it can't, and adds nothing", async () => {
		const context = await signedIn();
		const { workspaceId } = await openWorkspace(context);
		await order(context, workspaceId, { name: "Bubble" });
		const refusal = async (name: string, role?: string) => {
			const response = await order(context, workspaceId, { name, role });
			expect(response.status()).toBe(409);
			return ((await response.json()) as { error: string }).error;
		};

		await expect(refusal(" bUBBLE")).resolves.toBe("You already have a bot named Bubble.");
		await expect(refusal("ditto")).resolves.toBe("You already have a bot named Ditto.");
		await expect(refusal(" ")).resolves.toMatch(/up to 40 characters/);
		await expect(refusal("Helper", "x".repeat(81))).resolves.toMatch(/up to 80 characters/);
		const malformed = await context.request.post(`/api/workspaces/${workspaceId}/bots`, {
			data: { name: "Helper" },
		});
		expect(malformed.status()).toBe(400);
		await expect(members(context, workspaceId)).resolves.toHaveLength(2);
	});

	it("tells Ditto the bot's role, to choose who does what", async () => {
		const { context, workspaceId, botId, accountId } = await owner();
		await useIncluded(context);
		await order(context, workspaceId, { name: "Bubble", role: "Reads vendor sites" });
		await replyToNextTurnOf("Ditto", { calls: [{ name: "list_team", arguments: {} }] });
		await replyToNextTurnOf("Ditto", { deltas: ["Bubble can."] });

		await post(context, workspaceId, botId, "Who reads vendor sites?");

		const heard = (await workersAiConversations(accountId)).flat();
		expect(heard.filter(({ role }) => role === "tool").map(({ text }) => text)).toContainEqual(
			expect.stringContaining("Bots: Bubble (Reads vendor sites)."),
		);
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
