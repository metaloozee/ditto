import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import { signInWithGitHub, gitHubUser, keepSignedIn, newVisitor, open } from "../auth/visitor.ts";
import { deleteBot } from "../models/owner.ts";

interface Bot {
	id: string;
	name: string;
}

interface OpenedWorkspace {
	workspaceId: string;
	chiefOfStaff: Bot;
}

async function signedIn() {
	const visitor = await newVisitor();
	await signInWithGitHub(visitor.context, gitHubUser());
	return visitor.context;
}

async function openWorkspace(context: BrowserContext): Promise<OpenedWorkspace> {
	const response = await context.request.post("/api/workspaces/open");
	expect(response.status()).toBe(200);
	return (await response.json()) as OpenedWorkspace;
}

async function botList(context: BrowserContext, workspaceId: string): Promise<Bot[]> {
	const response = await context.request.get(`/api/workspaces/${workspaceId}/bots`);
	expect(response.status()).toBe(200);
	return ((await response.json()) as { bots: Bot[] }).bots;
}

async function members(context: BrowserContext, workspaceId: string): Promise<Bot[]> {
	const response = await context.request.get(`/api/workspaces/${workspaceId}/__test/members`);
	expect(response.status()).toBe(200);
	return (await response.json()) as Bot[];
}

const OWNER_TURN = { id: "turn-of-the-owner", message: "Create a bot" };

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
	it("is repaired after an open whose team hasn't changed, whatever damaged it outside", async () => {
		const context = await signedIn();
		const { workspaceId, chiefOfStaff } = await openWorkspace(context);
		const { created: bubble } = await createBot(context, workspaceId, chiefOfStaff.id, "Bubble");
		const { id: ditto } = chiefOfStaff;
		const damage = `/api/workspaces/${workspaceId}/__test/bot-list`;
		expect((await context.request.delete(damage)).status()).toBe(204);
		for (const data of [
			{ id: ditto, name: "Misnamed" },
			{ id: `bot-${crypto.randomUUID()}`, name: "Stranger" },
		]) {
			expect((await context.request.post(damage, { data })).status()).toBe(204);
		}
		const names = async () => (await botList(context, workspaceId)).map(({ name }) => name).sort();
		expect(await names()).toEqual(["Misnamed", "Stranger"]);

		await openWorkspace(context);

		await expect.poll(names, { timeout: 10_000 }).toEqual(["Bubble", "Ditto"]);
		await expect(members(context, workspaceId)).resolves.toEqual([chiefOfStaff, bubble]);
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

describe("deleting a bot (#133)", () => {
	it("takes its row out even when a new bot brings the count back before the list is repaired", async () => {
		const context = await signedIn();
		const { workspaceId, chiefOfStaff } = await openWorkspace(context);
		const { created: bubble } = await createBot(context, workspaceId, chiefOfStaff.id, "Bubble");
		const failing = await context.request.put(
			`/api/workspaces/${workspaceId}/__test/listing-fails`,
			{
				data: { count: 2 },
			},
		);
		expect(failing.status()).toBe(204);

		expect((await deleteBot(context, workspaceId, bubble?.id ?? "")).status).toBe(200);
		const { created: fig } = await createBot(context, workspaceId, chiefOfStaff.id, "Fig");
		const names = async () => (await botList(context, workspaceId)).map(({ name }) => name).sort();
		expect(await names()).toEqual(["Bubble", "Ditto"]);
		await openWorkspace(context);

		expect(await names()).toEqual(["Ditto", "Fig"]);
		await expect(members(context, workspaceId)).resolves.toEqual([chiefOfStaff, fig]);
	});

	it("frees its name for a new bot, and never brings it back for its old order", async () => {
		const context = await signedIn();
		const { workspaceId, chiefOfStaff } = await openWorkspace(context);
		const create = (operation: string) =>
			createBot(context, workspaceId, chiefOfStaff.id, "Bubble", { operation });
		const { created: first } = await create("order-1");
		expect((await deleteBot(context, workspaceId, first?.id ?? "")).status).toBe(200);

		expect((await create("order-1")).refused).toBe("Bubble was deleted.");
		const { created: second } = await create("order-2");

		expect(second?.name).toBe("Bubble");
		expect(second?.id).not.toBe(first?.id);
		await expect(members(context, workspaceId)).resolves.toEqual([chiefOfStaff, second]);
	});

	it("deletes it from its settings, with the Hoodie and mood this browser kept for its name", async () => {
		const context = await signedIn();
		keepSignedIn(context);
		const { workspaceId, chiefOfStaff } = await openWorkspace(context);
		await createBot(context, workspaceId, chiefOfStaff.id, "Bubble");
		const page = await context.newPage();
		page.setDefaultTimeout(8_000);
		await open(page, "/?panel=computer");
		const face = `ditto-face:${workspaceId}:bubble`;
		const kept = () =>
			page.evaluate(
				(key) => [`look:${key}`, `mood:${key}`].map((each) => localStorage.getItem(each)),
				face,
			);
		await page.evaluate((key) => {
			localStorage.setItem(`look:${key}`, JSON.stringify("Cobalt"));
			localStorage.setItem(`mood:${key}`, JSON.stringify("happy"));
		}, face);
		await open(page, "/?panel=computer");
		const bots = page.getByRole("button", { name: /^Bubble/ });
		await bots.first().click();
		await page.getByRole("button", { name: "Bubble’s settings" }).click();
		await page.getByRole("button", { name: "More for Bubble" }).click();
		await page.getByRole("menuitem", { name: "Delete Bubble…" }).click();
		const asked = page.getByRole("dialog", { name: "Delete Bubble?" });
		expect(await kept()).toEqual([JSON.stringify("Cobalt"), JSON.stringify("happy")]);
		await asked.getByRole("button", { name: "Delete Bubble" }).click();

		await page.getByText("Bubble is deleted").waitFor();
		await asked.waitFor({ state: "hidden" });
		await page.getByRole("button", { name: "Ditto’s settings" }).waitFor();
		await expect.poll(() => bots.count()).toBe(0);
		expect(await kept()).toEqual([null, null]);
		await expect(members(context, workspaceId)).resolves.toEqual([chiefOfStaff]);
	});
});

describe("a bot's opened conversation", () => {
	it("is refused to another account, without a session, and for a bot outside the team", async () => {
		const owner = await signedIn();
		keepSignedIn(owner);
		const { workspaceId, chiefOfStaff } = await openWorkspace(owner);
		const { created } = await createBot(owner, workspaceId, chiefOfStaff.id, "Bubble");
		const id = created?.id ?? "";
		const page = await owner.newPage();
		await open(page, "/");
		const asking = page.waitForRequest((request) => request.url().includes(id));
		await page
			.getByRole("button", { name: /^Bubble/ })
			.first()
			.click();
		const asked = await asking;
		const { cookie: _, ...headers } = await asked.allHeaders();
		const ask = async (context: BrowserContext, url = asked.url()) =>
			(await context.request.get(url, { headers })).text();
		const other = await signedIn();
		const { context: signedOut } = await newVisitor();

		await expect(ask(owner)).resolves.toContain("history");
		for (const refused of [
			await ask(other),
			await ask(owner, asked.url().replace(id, "bot-unknown")),
		]) {
			expect(refused).toContain("isNotFound");
			expect(refused).not.toContain("history");
		}
		const signIn = await ask(signedOut);
		expect(signIn).toContain("/sign-in");
		expect(signIn).not.toContain("history");
	});
});

describe("the owner creating a bot", () => {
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
