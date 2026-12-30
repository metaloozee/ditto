import type { BrowserContext, Page } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import {
	signInWithGitHub,
	gitHubUser,
	keepSignedIn,
	newVisitor,
	newVisitorContext,
	open,
} from "../auth/visitor.ts";
import { at, computerStatus } from "../models/computer.ts";
import {
	addSpecialist,
	botPath,
	botStored,
	cuttable,
	deleteBot,
	deskFrames,
	evictBot,
	holdBot,
	messages,
	owner,
	post,
	reportedReads,
	setVisibility,
	writeBotStored,
} from "../models/owner.ts";
import {
	INCLUDED_PAIR,
	replyToNextTurnOf,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
} from "../models/workers-ai.ts";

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

describe("which bots wrote while the owner was away (#215)", () => {
	const poll = <T>(read: () => T | Promise<T>) => expect.poll(read, { timeout: 15_000 });
	const marked = (page: Page) => page.getByRole("button", { name: /^Writer New messages/ });
	const isGone = { state: "detached" } as const;

	async function setUp() {
		const account = await owner();
		const { accountId, context, workspaceId, botId } = account;
		onTestFinished(() => retireWorkersAiAccount(accountId));
		await scopeWorkersAiAccount(accountId);
		await useIncluded(context);
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const answers = async (bot: "Ditto" | "Writer", text: string) => {
			await replyToNextTurnOf(bot, { deltas: [text] }, accountId);
			const id = bot === "Ditto" ? botId : writer;
			expect((await post(context, workspaceId, id, "Go on.")).status).toBe(200);
		};
		const device = async (from: BrowserContext = context) => {
			const page = await from.newPage();
			const frames = deskFrames(page);
			await open(page, "/");
			await poll(() => frames.length).toBeGreaterThan(0);
			return {
				page,
				unread: () => frames.at(-1)?.unread,
				reload: async () => {
					frames.length = 0;
					await page.reload();
					await poll(() => frames.length).toBeGreaterThan(0);
				},
				everUnread: () => frames.flatMap(({ unread }) => unread),
				openWriter: () =>
					page
						.getByRole("button", { name: /^Writer/ })
						.first()
						.click(),
			};
		};
		const elsewhere = async () =>
			device(await newVisitorContext({ storageState: await context.storageState() }));
		const read = (position: unknown, by = context, bot = writer) =>
			by.request.post(`${botPath(workspaceId, bot)}/read`, { data: { position } });
		return { ...account, writer, answers, device, elsewhere, read };
	}

	it("marks a bot whose conversation is closed, on each device and after a reload, until one opens it", async () => {
		const { context, workspaceId, writer, answers, device, elsewhere } = await setUp();
		const here = await device();
		const there = await elsewhere();
		expect(here.unread()).toEqual([]);

		await answers("Writer", "The draft is ready.");
		await poll(here.unread).toEqual([writer]);
		await poll(there.unread).toEqual([writer]);
		await marked(there.page).waitFor();
		await here.reload();
		expect(here.unread()).toEqual([writer]);
		await marked(here.page).filter({ hasText: "Go on." }).waitFor();

		await there.openWriter();
		await messages(there.page).getByText("The draft is ready.").waitFor();
		await poll(there.unread).toEqual([]);
		await poll(here.unread).toEqual([]);
		for (const { page } of [here, there]) await marked(page).waitFor(isGone);
		await here.reload();
		expect(here.unread()).toEqual([]);
		expect(await marked(here.page).count()).toBe(0);
		expect((await computerStatus(context, workspaceId)).computer).toBe("stopped");
	}, 60_000);

	it("shows the mark on the rail, on a closed Bots section and on the phone's button, also after a reload", async () => {
		const { context, answers, device } = await setUp();
		const { page, reload } = await device();
		const phone = await device(
			await newVisitorContext({
				storageState: await context.storageState(),
				viewport: { width: 390, height: 844 },
				hasTouch: true,
				isMobile: true,
			}),
		);
		const trigger = (name: string) =>
			phone.page.getByRole("button", { name, exact: true }).filter({ visible: true });
		await trigger("Toggle Sidebar").waitFor();

		await answers("Writer", "The draft is ready.");
		await trigger("Toggle Sidebar · New messages").click();
		await marked(phone.page).waitFor();

		await page.getByRole("button", { name: "Collapse sidebar" }).click();
		await page.mouse.move(900, 400);
		const shown = page.getByTitle("New messages").filter({ visible: true });
		await marked(page).waitFor();
		await poll(() => shown.count()).toBe(1);
		await reload();
		await marked(page).waitFor();
		await poll(() => shown.count()).toBe(1);

		await marked(page).hover();
		await page.getByRole("button", { name: /^Bots/ }).click();
		await page.mouse.move(900, 400);
		await marked(page).waitFor(isGone);
		const closed = page.getByRole("button", { name: /New messages$/, expanded: false });
		await closed.waitFor();
		await poll(() => shown.count()).toBe(1);

		await marked(phone.page).click();
		await messages(phone.page).getByText("The draft is ready.").waitFor();
		await trigger("Toggle Sidebar").waitFor();
		await poll(() => shown.count()).toBe(0);
		await closed.waitFor(isGone);
	}, 60_000);

	it("never draws the mark on the conversation being read, however late its read is reported", async () => {
		const { botId, answers, device } = await setUp();
		const { page, unread } = await device();
		let release = () => {};
		const isReleased = new Promise<void>((resolve) => (release = resolve));
		await page.route(`**/bots/${botId}/read`, async (route) => {
			await isReleased;
			await route.continue();
		});
		await page.evaluate(() => {
			const kept = window as Window & { wasMarked?: boolean };
			const look = () => {
				if (document.querySelector('[title="New messages"]')) kept.wasMarked = true;
			};
			new MutationObserver(look).observe(document.body, { childList: true, subtree: true });
		});
		await answers("Ditto", "Read as it arrived.");
		await messages(page).getByText("Read as it arrived.").waitFor();
		await poll(unread).toEqual([botId]);

		release();
		await poll(unread).toEqual([]);
		expect(
			await page.evaluate(() => (window as Window & { wasMarked?: boolean }).wasMarked),
		).toBeUndefined();
	}, 60_000);

	it("clears a message that arrives in the visible conversation, but not one in a hidden tab", async () => {
		const { botId, answers, device } = await setUp();
		const { page, unread } = await device();
		const reads = reportedReads(page, botId);
		await answers("Ditto", "Seen as it arrived.");
		await poll(() => reads.length).toBeGreaterThan(0);
		await poll(unread).toEqual([]);

		await setVisibility(page, "hidden");
		const readBefore = reads.length;
		await answers("Ditto", "Said to a hidden tab.");
		await messages(page).getByText("Said to a hidden tab.").waitFor();
		await poll(unread).toEqual([botId]);
		const ditto = page.getByRole("link", { name: /^Ditto New messages/ });
		await ditto.waitFor();
		expect(reads).toHaveLength(readBefore);

		await setVisibility(page, "visible");
		await poll(unread).toEqual([]);
		await ditto.waitFor(isGone);
	}, 60_000);

	it("keeps the mark while the open page hasn't shown the newest message, and never moves the position back", async () => {
		const { context, workspaceId, writer, answers, device, read } = await setUp();
		const { page, unread, openWriter } = await device();
		const line = await cuttable(page);
		await page.reload();
		const reads = reportedReads(page, writer);
		await answers("Writer", "First draft.");
		await openWriter();
		await messages(page).getByText("First draft.").waitFor();
		await poll(unread).toEqual([]);
		const [first] = reads;

		await line.cut();
		await answers("Writer", "Second draft.");
		const reported = reads.length;
		await poll(() => reads.length).toBeGreaterThan(reported);
		expect(new Set(reads)).toEqual(new Set([first]));
		expect(unread()).toEqual([writer]);

		line.restore();
		await messages(page).getByText("Second draft.").waitFor();
		await poll(unread).toEqual([]);
		expect((await read(first)).status()).toBe(204);
		expect((await device()).unread()).toEqual([]);
		expect((await computerStatus(context, workspaceId)).computer).toBe("stopped");
	}, 60_000);

	it("still marks a bot that was cut off after it wrote and before the Workspace heard", async () => {
		const { context, workspaceId, writer, answers, device } = await setUp();
		const { unread } = await device();
		const gate = await holdBot(context, workspaceId, writer, "tell-wrote");
		const answered = answers("Writer", "Written just in time.").catch(() => undefined);
		await gate.reached();
		expect(unread()).toEqual([]);

		await evictBot(context, workspaceId, writer);
		await answered;

		await poll(unread).toEqual([writer]);
	}, 60_000);

	it("marks a bot whose reply was cut off, once a page asks what became of it", async () => {
		const { context, accountId, workspaceId, writer, device } = await setUp();
		await replyToNextTurnOf("Writer", { deltas: ["Half a sent"], hold: true }, accountId);
		const cut = post(context, workspaceId, writer, "Go on.").catch(() => undefined);
		await poll(async () => JSON.stringify(await botStored(context, workspaceId, writer))).toContain(
			"Half a sent",
		);
		await evictBot(context, workspaceId, writer);
		await cut;

		const { page, unread, openWriter } = await device();
		await poll(unread).toEqual([writer]);
		await openWriter();
		await messages(page).getByText("Half a sent").waitFor();
		await poll(unread).toEqual([]);
	}, 60_000);

	it("leaves conversations from before the marks alone, until the bot writes again", async () => {
		const { context, workspaceId, writer, answers, device } = await setUp();
		await writeBotStored(context, workspaceId, writer, {
			"turn:old": {
				id: "old",
				pair: INCLUDED_PAIR,
				message: "Write a draft.",
				reply: "An old draft.",
				status: "completed",
				startedAt: "2026-12-01T09:00:00.000Z",
				endedAt: "2026-12-01T09:01:00.000Z",
			},
		});
		const logged = await context.request.post(`${botPath(workspaceId, writer)}/__test/log-stored`);
		expect(logged.status()).toBe(204);
		const { page, unread, everUnread, openWriter, reload } = await device();
		await openWriter();
		await messages(page).getByText("An old draft.").waitFor();
		expect(everUnread()).toEqual([]);

		await reload();
		await answers("Writer", "A new draft.");
		await poll(unread).toEqual([writer]);
	}, 60_000);

	it("gives no mark for a reply in a group thread", async () => {
		const { context, accountId, workspaceId, writer, answers, device } = await setUp();
		const { unread, everUnread } = await device();
		const started = await context.request.post(at(workspaceId, "/threads"), {
			data: { operation: crypto.randomUUID(), members: [writer] },
		});
		const { id } = (await started.json()) as { id: string };
		await replyToNextTurnOf("Writer", { deltas: ["Said in the thread."] }, accountId);
		const said = await context.request.post(at(workspaceId, `/threads/${id}/messages`), {
			data: { operation: crypto.randomUUID(), text: "@everyone Go on." },
		});
		expect(said.status()).toBe(201);
		await poll(async () =>
			(await context.request.get(at(workspaceId, `/threads/${id}`))).text(),
		).toContain("Said in the thread.");

		await answers("Ditto", "Said in its own conversation.");
		await poll(unread).toEqual([]);
		expect(everUnread()).not.toContain(writer);
	}, 60_000);

	it("takes a read position only from the owner, for a bot of the team, and drops it with the bot", async () => {
		const { context, workspaceId, writer, answers, device, read } = await setUp();
		await answers("Writer", "Done.");
		const { unread } = await device();
		expect(unread()).toEqual([writer]);
		const { context: signedOut } = await newVisitor();
		const other = await signedIn();

		expect((await read(1_000, other)).status()).toBe(404);
		expect((await read(1_000, signedOut)).status()).toBe(401);
		expect((await read(1_000, context, "bot-unknown")).status()).toBe(404);
		for (const malformed of [undefined, "1000", 0, 1.5]) {
			expect((await read(malformed)).status()).toBe(400);
		}
		expect(unread()).toEqual([writer]);

		expect((await deleteBot(context, workspaceId, writer)).status).toBe(200);
		await poll(unread).toEqual([]);
		expect((await read(1_000)).status()).toBe(404);
	}, 60_000);
});
