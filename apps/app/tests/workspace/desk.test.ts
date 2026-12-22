// The Desk: every bot's pending shell approval, site request and uncertain action in one place,
// live, each the same request as the card in its conversation (#113, #114, ADR-0009, ADR-0014,
// ADR-0015).
import type { Page } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { ActionApproval, BlockedSite, TaskAction, TaskView } from "../../src/workspace-rpc.ts";
import { at, blockedSites, computer, start, stop } from "../models/computer.ts";
import { addSpecialist, botStored, owner, post } from "../models/owner.ts";
import {
	replyToNextTurnOf,
	replyToNextWorkersAiTurn,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
} from "../models/workers-ai.ts";

type Owner = Awaited<ReturnType<typeof owner>>;
/** An owner as `setUp` leaves them, with Writer. */
type Staged = Awaited<ReturnType<typeof setUp>>;

const poll = <T>(read: () => Promise<T>) => expect.poll(read, { timeout: 15_000 });

/** An owner with Ditto and Writer, the included model and a synthetic computer. */
async function setUp() {
	const signedIn = await owner();
	onTestFinished(() => retireWorkersAiAccount(signedIn.accountId));
	await scopeWorkersAiAccount(signedIn.accountId);
	await useIncluded(signedIn.context);
	const writer = await addSpecialist(signedIn.context, signedIn.workspaceId, "Writer");
	await computer(signedIn.context, signedIn.workspaceId, []);
	await start(signedIn.context, signedIn.workspaceId);
	onTestFinished(() => stop(signedIn.context, signedIn.workspaceId));
	return { ...signedIn, writer };
}

/** Scripts `bot`'s next model request to run `command`. */
const runs = ({ accountId }: Owner, bot: string, command: string) =>
	replyToNextTurnOf(
		bot,
		{ deltas: ["On it."], calls: [{ name: "shell", arguments: { command }, id: "call_shell" }] },
		accountId,
	);

const says = ({ accountId }: Owner, bot: string, text: string) =>
	replyToNextTurnOf(bot, { deltas: [text] }, accountId);

/** Scripts `bot`'s next turn to run `command`, which the reviewer can't settle. */
async function asks(signedIn: Owner, bot: string, command: string) {
	const { accountId } = signedIn;
	await runs(signedIn, bot, command);
	await replyToNextWorkersAiTurn({
		deltas: ["I'm not sure."],
		match: "You review one action",
		account: accountId,
	});
}

async function turnFor({ context, workspaceId }: Owner, bot: string, message: string) {
	const stored = await botStored(context, workspaceId, bot);
	return Object.entries(stored)
		.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
		.find((turn) => turn.message === message);
}

/** The owner's answer to `approval`, as a page sends it from `via`. */
async function answer(
	{ context, workspaceId }: Owner,
	approval: ActionApproval,
	decision: string,
	via: string,
) {
	const response = await context.request.post(at(workspaceId, `/approvals/${approval.id}`), {
		data: { decision, digest: approval.digest, via },
	});
	return {
		status: response.status(),
		body: (await response.json()) as ActionApproval & { error?: string; approval?: ActionApproval },
	};
}

async function approvals({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/approvals"));
	expect(response.status()).toBe(200);
	return ((await response.json()) as { approvals: ActionApproval[] }).approvals;
}

/** Every command the computer was sent, in order. */
async function shells({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/__test/computer/control/shells"));
	expect(response.status()).toBe(200);
	return (await response.json()) as string[];
}

/** Sends `message` to `bot`, whose model asks to run `command`, and waits for the request. */
async function pausedOn(
	signedIn: Owner,
	[bot, name]: [string, string],
	message: string,
	command: string,
) {
	await asks(signedIn, name, command);
	await post(signedIn.context, signedIn.workspaceId, bot, message);
	await poll(async () => (await turnFor(signedIn, bot, message))?.status).toBe("paused");
	const asked = (await approvals(signedIn)).find((each) => each.action.command === command);
	if (!asked) throw new Error(`No approval request for ${command}`);
	return asked;
}

/** The home page, signed in, once it is hydrated. */
async function home({ context }: Owner) {
	const page = await context.newPage();
	await page.goto("/", { waitUntil: "networkidle" });
	return page;
}

/** A request's card in the conversation in view. */
const card = (page: Page) =>
	page.getByLabel("Messages", { exact: true }).getByRole("region", { name: "Approval request" });

const deskRow = (page: Page) => page.getByRole("button", { name: /^Desk, / });

async function openDesk(page: Page) {
	await deskRow(page).click();
	await page.getByRole("heading", { name: "Desk", level: 2 }).waitFor();
}

/** One request on the Desk, named by its bot and the task it's for. */
const entry = (page: Page, bot: string, task: string) =>
	page.getByRole("listitem", { name: `${bot}, for “${task}”` });

describe("the Desk (#113)", () => {
	it("lists two bots' pending approvals live, with the count, each in its own conversation too", async () => {
		const signedIn = await setUp();
		await pausedOn(signedIn, [signedIn.botId, "Ditto"], "Build the site", "pnpm build");
		const page = await home(signedIn);
		await expect
			.poll(() => deskRow(page).getAttribute("aria-label"))
			.toBe("Desk, 1 request waiting");

		// Raised while the page is open: the count and the Desk follow without a reload.
		await openDesk(page);
		await pausedOn(
			signedIn,
			[signedIn.writer, "Writer"],
			"Ship the launch post",
			"git push origin main",
		);
		await expect
			.poll(() => deskRow(page).getAttribute("aria-label"))
			.toBe("Desk, 2 requests waiting");
		const build = entry(page, "Ditto", "Build the site");
		const push = entry(page, "Writer", "Ship the launch post");
		await expect.poll(() => build.getByText("pnpm build").isVisible()).toBe(true);
		await expect.poll(() => push.getByText("git push origin main").isVisible()).toBe(true);
		await expect.poll(() => build.getByText(/^Waiting \d+ min$/).isVisible()).toBe(true);

		// Each request also sits in its own bot's conversation.
		await page.getByRole("button", { name: "Open Writer’s conversation" }).first().click();
		const conversation = page.getByLabel("Messages", { exact: true });
		await expect
			.poll(() => conversation.getByRole("region", { name: "Approval request" }).count())
			.toBe(1);
		await expect.poll(() => conversation.getByText("git push origin main").isVisible()).toBe(true);
		expect(await shells(signedIn)).toEqual([]);
	});

	it("answers nothing from chat, and runs a request approved on the Desk once, whatever its card says after", async () => {
		const signedIn = await setUp();
		const build = await pausedOn(
			signedIn,
			[signedIn.botId, "Ditto"],
			"Build the site",
			"pnpm build",
		);
		await pausedOn(
			signedIn,
			[signedIn.writer, "Writer"],
			"Ship the launch post",
			"git push origin main",
		);

		// Free-form chat is a new message for each bot, never an answer to its request.
		for (const [bot, name] of [
			[signedIn.botId, "Ditto"],
			[signedIn.writer, "Writer"],
		] as const) {
			await says(signedIn, name, "Okay.");
			await post(signedIn.context, signedIn.workspaceId, bot, "looks good");
			await poll(async () => (await turnFor(signedIn, bot, "looks good"))?.status).toBe(
				"completed",
			);
		}
		expect(await shells(signedIn)).toEqual([]);
		expect((await approvals(signedIn)).map(({ status }) => status)).toEqual(["pending", "pending"]);

		const page = await home(signedIn);
		await openDesk(page);
		const entryOf = entry(page, "Ditto", "Build the site");
		// Carried on, Ditto runs it again; the approval lets it, once.
		await runs(signedIn, "Ditto", "pnpm build");
		await says(signedIn, "Ditto", "Built.");
		await entryOf.getByRole("button", { name: "Allow once" }).click();
		await poll(
			async () => (await turnFor(signedIn, signedIn.botId, "Build the site"))?.status,
		).toBe("completed");
		expect(await shells(signedIn)).toEqual(["pnpm build"]);
		const spent = (await approvals(signedIn)).find(({ id }) => id === build.id);
		expect(spent).toMatchObject({ status: "used", answeredVia: "desk" });
		await expect.poll(() => entryOf.getByText(/^Answered on the Desk · /).isVisible()).toBe(true);
		await expect
			.poll(() => deskRow(page).getAttribute("aria-label"))
			.toBe("Desk, 1 request waiting");

		// Its conversation's card shows the same answer and offers no other.
		await page.getByRole("button", { name: "Open Ditto’s conversation" }).first().click();
		await expect.poll(() => card(page).getByText("Allowed once").isVisible()).toBe(true);
		expect(await card(page).getByRole("button", { name: "Allow once" }).count()).toBe(0);
		// A card still showing it waiting, on another page, answers nothing more.
		const late = await answer(signedIn, build, "approve", "conversation");
		expect(late.status).toBe(409);
		expect(late.body.approval).toMatchObject({ id: build.id, status: "used" });
		expect(await shells(signedIn)).toEqual(["pnpm build"]);
	});

	it(
		"takes one of two racing answers, and shows the loser the answer that won",
		{ timeout: 60_000 },
		async () => {
			const signedIn = await setUp();
			const build = await pausedOn(
				signedIn,
				[signedIn.botId, "Ditto"],
				"Build the site",
				"pnpm build",
			);
			const page = await home(signedIn);
			// The page stops hearing from the Workspace and the bot, so the owner's press on the Desk
			// races an answer it missed.
			let live = true;
			await page.routeWebSocket(/\/(desk|socket)(\?.*)?$/, (socket) => {
				const server = socket.connectToServer();
				server.onMessage((message) => {
					if (live) socket.send(message);
				});
			});
			await page.reload({ waitUntil: "networkidle" });
			await openDesk(page);
			const entryOf = entry(page, "Ditto", "Build the site");
			await entryOf.getByRole("button", { name: "Allow once" }).waitFor();
			live = false;

			await says(signedIn, "Ditto", "Understood, I won't build it.");
			expect((await answer(signedIn, build, "decline", "conversation")).status).toBe(200);
			await entryOf.getByRole("button", { name: "Allow once" }).click();
			await expect.poll(() => page.getByText("Already answered").isVisible()).toBe(true);
			await expect
				.poll(() =>
					page
						.getByText(
							"Denied in Ditto’s conversation came first, so your “Allowed once” didn’t count.",
						)
						.isVisible(),
				)
				.toBe(true);
			await expect.poll(() => entryOf.getByText("Denied", { exact: true }).isVisible()).toBe(true);
			await poll(
				async () => (await turnFor(signedIn, signedIn.botId, "Build the site"))?.status,
			).toBe("completed");
			expect(await shells(signedIn)).toEqual([]);

			// Two answers at once, then the winner's again: one is taken, and nothing more runs.
			const push = await pausedOn(
				signedIn,
				[signedIn.writer, "Writer"],
				"Ship the launch post",
				"git push origin main",
			);
			await runs(signedIn, "Writer", "git push origin main");
			await says(signedIn, "Writer", "Done.");
			const raced = await Promise.all([
				answer(signedIn, push, "approve", "desk"),
				answer(signedIn, push, "decline", "conversation"),
			]);
			expect(raced.map(({ status }) => status).sort((a, b) => a - b)).toEqual([200, 409]);
			const won = raced.find(({ status }) => status === 200)?.body;
			const lost = raced.find(({ status }) => status === 409)?.body;
			// The loser reads the winner's answer as it stands now: an approval Writer already ran is used.
			expect(lost?.approval).toMatchObject({
				id: push.id,
				answeredVia: won?.answeredVia,
				answeredAt: won?.answeredAt,
			});
			expect(won?.status === "declined" ? ["declined"] : ["approved", "used"]).toContain(
				lost?.approval?.status,
			);
			const again = await answer(
				signedIn,
				push,
				won?.status === "declined" ? "decline" : "approve",
				"desk",
			);
			expect(again.status).toBe(409);
			await poll(
				async () => (await turnFor(signedIn, signedIn.writer, "Ship the launch post"))?.status,
			).toBe("completed");
			expect(await shells(signedIn)).toEqual(
				won?.status === "declined" ? [] : ["git push origin main"],
			);
		},
	);

	it("lets no other owner read or answer the requests", async () => {
		const signedIn = await setUp();
		const build = await pausedOn(
			signedIn,
			[signedIn.botId, "Ditto"],
			"Build the site",
			"pnpm build",
		);
		const other = await owner();
		const read = await other.context.request.get(at(signedIn.workspaceId, "/approvals"));
		expect(read.status()).toBe(404);
		// The other owner's answer, sent to the workspace that holds the request.
		const answered = await answer(
			{ ...other, workspaceId: signedIn.workspaceId },
			build,
			"approve",
			"desk",
		);
		expect(answered).toMatchObject({ status: 404, body: { error: "No such workspace" } });
		// Nor can their page follow the Desk, as the owner's own can.
		const follows = async ({ context }: Owner) => {
			const page = await context.newPage();
			await page.goto("/", { waitUntil: "networkidle" });
			return page.evaluate(
				(path) =>
					new Promise<boolean>((done) => {
						const socket = new WebSocket(new URL(path, location.href.replace(/^http/, "ws")));
						socket.addEventListener("message", () => done(true));
						socket.addEventListener("close", () => done(false));
					}),
				at(signedIn.workspaceId, "/desk"),
			);
		};
		expect(await follows(other)).toBe(false);
		expect(await follows(signedIn)).toBe(true);
		expect(await approvals(signedIn)).toMatchObject([{ id: build.id, status: "pending" }]);
		expect(await shells(signedIn)).toEqual([]);
	});

	it("keeps ADR-0015's approvals: the exact action, and Always allow as a rule the owner can remove", async () => {
		const signedIn = await setUp();
		const build = await pausedOn(
			signedIn,
			[signedIn.botId, "Ditto"],
			"Build the site",
			"pnpm build",
		);
		// An answer for another version of the action is no answer to this one.
		const changed = await answer(signedIn, { ...build, digest: "changed" }, "approve", "desk");
		expect(changed.status).toBe(409);
		expect((await approvals(signedIn))[0]?.status).toBe("pending");

		const page = await home(signedIn);
		await openDesk(page);
		await runs(signedIn, "Ditto", "pnpm build");
		await says(signedIn, "Ditto", "Built.");
		await entry(page, "Ditto", "Build the site")
			.getByRole("button", { name: "Always allow" })
			.click();
		await poll(
			async () => (await turnFor(signedIn, signedIn.botId, "Build the site"))?.status,
		).toBe("completed");
		expect(await shells(signedIn)).toEqual(["pnpm build"]);
		expect((await approvals(signedIn))[0]).toMatchObject({ status: "used", always: true });
		const rules = async () => {
			const response = await signedIn.context.request.get(at(signedIn.workspaceId, "/rules"));
			return ((await response.json()) as { rules: { id: string; pattern: string }[] }).rules;
		};
		const [rule] = await rules();
		expect(rule).toMatchObject({ effect: "allow", kind: "shell", pattern: "pnpm build" });
		const removed = await signedIn.context.request.delete(
			at(signedIn.workspaceId, `/rules/${rule?.id}`),
		);
		expect(removed.status()).toBe(204);
		expect(await rules()).toEqual([]);
	});
});

const HOST = "news.ycombinator.com";
const QUOTE = "curl -X POST https://forms.example/quote";

/** Every task the owner can see, oldest first, as Ditto's conversation reads them. */
async function tasks({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/tasks"));
	expect(response.status()).toBe(200);
	return ((await response.json()) as { tasks: TaskView[] }).tasks;
}

/** Has Ditto's next turn finish, once it has ended. */
async function completes(signedIn: Owner, message: string) {
	await post(signedIn.context, signedIn.workspaceId, signedIn.botId, message);
	await poll(async () => (await turnFor(signedIn, signedIn.botId, message))?.status).toBe(
		"completed",
	);
}

/**
 * Has Ditto hand Writer a quote request, whose command reaches the computer but whose answer is
 * lost, so nobody can tell whether it ran: Writer's task waits for the owner.
 */
async function uncertainQuote(signedIn: Staged) {
	const { accountId } = signedIn;
	await computer(
		signedIn.context,
		signedIn.workspaceId,
		[{ host: HOST, kind: "navigation" }],
		undefined,
		"unrecorded",
	);
	await replyToNextTurnOf(
		"Ditto",
		{
			calls: [
				{
					name: "assign_task",
					arguments: { bot: "Writer", title: "Request a quote", brief: "Ask Acme." },
				},
			],
		},
		accountId,
	);
	await says(signedIn, "Ditto", "Writer is on it.");
	await replyToNextTurnOf(
		"Writer",
		{ calls: [{ name: "shell", arguments: { command: QUOTE } }] },
		accountId,
	);
	await replyToNextWorkersAiTurn({
		deltas: ['{"verdict": "allow"}'],
		match: "You review one action",
		account: accountId,
	});
	await completes(signedIn, "Request a quote from Acme");
	let action: TaskAction | undefined;
	await poll(async () => {
		const [task] = await tasks(signedIn);
		action = task?.actions.find(({ outcome }) => outcome === "unknown");
		return task?.waitsFor?.kind;
	}).toBe("uncertain");
	if (!action) throw new Error("No uncertain action");
	const { id } = action;
	// Writer's turn that sent it, paused until the owner answers.
	let turn: string | undefined;
	await poll(async () => {
		const stored = await botStored(signedIn.context, signedIn.workspaceId, signedIn.writer);
		turn = Object.entries(stored)
			.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
			.find((each) => each.status === "paused" && each.waitsForApproval === id)?.id;
		return turn;
	}).toBeDefined();
	if (!turn) throw new Error("No paused Writer turn");
	return { ...action, turn };
}

/** The status of Writer's turn `turn`. */
async function writerTurn({ context, workspaceId, writer }: Staged, turn: string) {
	const stored = await botStored(context, workspaceId, writer);
	return (stored[`turn:${turn}`] as Turn | undefined)?.status;
}

/** Sends `bot`, Ditto unless given, `message`, whose model opens a page the filter refuses, and waits for the request. */
async function blockedOn(
	signedIn: Owner,
	message: string,
	[bot, name]: [string, string] = [signedIn.botId, "Ditto"],
) {
	await replyToNextTurnOf(
		name,
		{
			deltas: ["On it."],
			calls: [{ name: "open_page", arguments: { url: `https://${HOST}/` }, id: "call_open" }],
		},
		signedIn.accountId,
	);
	await post(signedIn.context, signedIn.workspaceId, bot, message);
	await poll(async () => (await turnFor(signedIn, bot, message))?.status).toBe("paused");
	const asked = (await blockedSites(signedIn.context, signedIn.workspaceId)).find(
		(each) => each.host === HOST && each.kind === "navigation" && each.bot === bot,
	);
	if (!asked) throw new Error(`No site request for ${HOST}`);
	return asked;
}

/** The owner's answer to site request `site`, as a page sends it from `via`. */
async function allowSite({ context, workspaceId }: Owner, site: BlockedSite, via: string) {
	const response = await context.request.post(
		at(workspaceId, `/site-requests/${site.task}/${site.host}`),
		{ data: { kind: "site", via } },
	);
	return {
		status: response.status(),
		body: (await response.json()) as BlockedSite & { error?: string; request?: BlockedSite },
	};
}

/** The owner's answer about uncertain `action`, as a page sends it from `via`. */
async function settle(
	{ context, workspaceId }: Owner,
	action: TaskAction,
	answer: string,
	via: string,
) {
	const response = await context.request.post(
		at(workspaceId, `/tasks/${action.task}/actions/${action.id}`),
		{ data: { answer, via } },
	);
	return {
		status: response.status(),
		body: (await response.json()) as { error?: string; action?: TaskAction },
	};
}

/** The action `id` as Ditto's conversation reads it. */
const actionOf = async (signedIn: Owner, id: string) =>
	(await tasks(signedIn)).flatMap(({ actions }) => actions).find((each) => each.id === id);

/** How many times the computer was sent `command`. */
const sent = async (signedIn: Owner, command: string) =>
	(await shells(signedIn)).filter((each) => each === command).length;

const siteCard = (page: Page) =>
	page
		.getByLabel("Messages", { exact: true })
		.getByRole("region", { name: `Site request for ${HOST}` });

describe("site requests and uncertain actions on the Desk (#114)", () => {
	it(
		"lists a site request and an uncertain action from two bots beside an approval, live",
		{ timeout: 90_000 },
		async () => {
			const signedIn = await setUp();
			await pausedOn(signedIn, [signedIn.botId, "Ditto"], "Build the site", "pnpm build");
			const page = await home(signedIn);
			await openDesk(page);
			await expect
				.poll(() => deskRow(page).getAttribute("aria-label"))
				.toBe("Desk, 1 request waiting");

			// Raised while the page is open: the count and the Desk follow without a reload.
			await uncertainQuote(signedIn);
			await blockedOn(signedIn, "Summarise the front page");
			await expect
				.poll(() => deskRow(page).getAttribute("aria-label"))
				.toBe("Desk, 3 requests waiting");
			const quote = entry(page, "Writer", "Request a quote");
			await expect.poll(() => quote.getByText(QUOTE).isVisible()).toBe(true);
			await expect
				.poll(() => quote.getByRole("button", { name: "Try once more" }).isVisible())
				.toBe(true);
			const site = entry(page, "Ditto", "Summarise the front page");
			await expect
				.poll(() => site.getByRole("button", { name: `Allow ${HOST}` }).isVisible())
				.toBe(true);
			await expect.poll(() => site.getByText(/^Waiting \d+ min$/).isVisible()).toBe(true);
			await expect.poll(() => entry(page, "Ditto", "Build the site").isVisible()).toBe(true);
		},
	);
	it(
		"clears two bots' requests for one site with one answer, and brings both back with one Undo",
		{ timeout: 90_000 },
		async () => {
			const signedIn = await setUp();
			const { context, workspaceId, writer } = signedIn;
			await computer(context, workspaceId, [{ host: HOST, kind: "navigation" }]);
			await blockedOn(signedIn, "Summarise the front page");
			await blockedOn(signedIn, "Draft a reply", [writer, "Writer"]);
			const page = await home(signedIn);
			await openDesk(page);
			const waiting = () => deskRow(page).getAttribute("aria-label");
			await poll(waiting).toBe("Desk, 2 requests waiting");

			await says(signedIn, "Ditto", "Here are today’s stories.");
			await says(signedIn, "Writer", "Drafted.");
			await entry(page, "Ditto", "Summarise the front page")
				.getByRole("button", { name: `Allow ${HOST}` })
				.click();
			await poll(waiting).toBe("Desk, Nothing waiting");
			const draft = entry(page, "Writer", "Draft a reply");
			await poll(() => draft.getByText(/^Answered on the Desk · /).isVisible()).toBe(true);
			await poll(async () => (await turnFor(signedIn, writer, "Draft a reply"))?.status).toBe(
				"completed",
			);

			await draft.getByRole("button", { name: "Undo" }).click();
			await poll(waiting).toBe("Desk, 2 requests waiting");
		},
	);
	it(
		"names the conversation the owner answered in for every request that answer settled",
		{ timeout: 60_000 },
		async () => {
			const signedIn = await setUp();
			const { context, workspaceId, writer } = signedIn;
			await computer(context, workspaceId, [{ host: HOST, kind: "navigation" }]);
			const site = await blockedOn(signedIn, "Summarise the front page");
			await blockedOn(signedIn, "Draft a reply", [writer, "Writer"]);
			const answered = await context.request.post(
				at(workspaceId, `/site-requests/${site.task}/${HOST}`),
				{ data: { kind: "site", via: "conversation" } },
			);
			expect(answered.status()).toBe(200);

			const page = await home(signedIn);
			await openDesk(page);
			const list = page.getByRole("region", { name: /^Answered/ });
			await poll(() => list.getByText(/^Answered in Ditto’s conversation · /).count()).toBe(2);
			// Writer's own card is still in Writer's conversation.
			await poll(() =>
				list.getByRole("button", { name: "Open Writer’s conversation" }).isVisible(),
			).toBe(true);
		},
	);
	it(
		"answers both on the Desk, settles their conversation, tries again once, and lists them as answered",
		{ timeout: 90_000 },
		async () => {
			const signedIn = await setUp();
			const quote = await uncertainQuote(signedIn);
			const site = await blockedOn(signedIn, "Summarise the front page");
			const page = await home(signedIn);
			await openDesk(page);
			await expect
				.poll(() => deskRow(page).getAttribute("aria-label"))
				.toBe("Desk, 2 requests waiting");

			// The site request, allowed on the Desk: Ditto carries on, and its card says so.
			await says(signedIn, "Ditto", "Here are today’s stories.");
			const siteEntry = entry(page, "Ditto", "Summarise the front page");
			await siteEntry.getByRole("button", { name: `Allow ${HOST}` }).click();
			await expect
				.poll(() => siteEntry.getByText(/^Answered on the Desk · /).isVisible())
				.toBe(true);
			await poll(
				async () => (await turnFor(signedIn, signedIn.botId, "Summarise the front page"))?.status,
			).toBe("completed");
			expect(
				(await blockedSites(signedIn.context, signedIn.workspaceId)).find(
					(each) => each.host === HOST,
				),
			).toMatchObject({ status: "allowed", answeredVia: "desk" });
			const lateSite = await allowSite(signedIn, site, "conversation");
			expect(lateSite.status).toBe(409);
			expect(lateSite.body.request).toMatchObject({ status: "allowed", answeredVia: "desk" });

			// The uncertain action, given one more try on the Desk: Writer sends it once more, only once.
			await replyToNextTurnOf(
				"Writer",
				{ calls: [{ name: "shell", arguments: { command: QUOTE } }] },
				signedIn.accountId,
			);
			await says(signedIn, "Writer", "Requested again.");
			const quoteEntry = entry(page, "Writer", "Request a quote");
			// Its card sits in Ditto's task pill, so the entry links there, not to Writer.
			await expect
				.poll(() =>
					quoteEntry.getByRole("button", { name: "Open Ditto’s conversation" }).isVisible(),
				)
				.toBe(true);
			await quoteEntry.getByRole("button", { name: "Try once more" }).click();
			await expect
				.poll(() => quoteEntry.getByText(/^Answered on the Desk · /).isVisible())
				.toBe(true);
			await expect
				.poll(() => deskRow(page).getAttribute("aria-label"))
				.toBe("Desk, Nothing waiting");
			await poll(async () => (await actionOf(signedIn, quote.id))?.answeredVia).toBe("desk");
			expect(await actionOf(signedIn, quote.id)).toMatchObject({ answer: "once" });
			const lateTry = await settle(signedIn, quote, "once", "conversation");
			expect(lateTry.status).toBe(409);
			expect(lateTry.body.action).toMatchObject({
				id: quote.id,
				answer: "once",
				answeredVia: "desk",
			});
			await poll(async () => (await tasks(signedIn))[0]?.waitsFor?.kind).not.toBe("uncertain");
			await poll(() => writerTurn(signedIn, quote.turn)).toBe("completed");
			expect(await sent(signedIn, QUOTE)).toBe(2);

			// Ditto's conversation shows the site request's card settled the same way.
			await page.getByRole("button", { name: "Open Ditto’s conversation" }).first().click();
			await expect.poll(() => siteCard(page).textContent()).toContain("allowed");
			expect(
				await siteCard(page)
					.getByRole("button", { name: `Allow ${HOST}` })
					.count(),
			).toBe(0);

			// Opened again, the Desk lists both under Answered, with what was decided and where.
			await page.reload({ waitUntil: "networkidle" });
			await openDesk(page);
			const answered = page.getByRole("region", { name: /^Answered/ });
			await expect.poll(() => answered.getByText(`${HOST} allowed`).isVisible()).toBe(true);
			await expect.poll(() => answered.getByText("One more try").isVisible()).toBe(true);
			expect(await answered.getByText(/^Answered on the Desk · /).count()).toBe(2);
			expect(await page.getByRole("button", { name: "Try once more" }).count()).toBe(0);
			expect(await sent(signedIn, QUOTE)).toBe(2);
		},
	);

	it(
		"settles the Desk from the conversation, and shows a lost press the answer that won",
		{ timeout: 90_000 },
		async () => {
			const signedIn = await setUp();
			const quote = await uncertainQuote(signedIn);
			await blockedOn(signedIn, "Summarise the front page");
			const page = await home(signedIn);
			// The page can stop hearing from the Workspace and the bots, so a press on the Desk races
			// an answer it missed.
			let live = true;
			await page.routeWebSocket(/\/(desk|socket)(\?.*)?$/, (socket) => {
				const server = socket.connectToServer();
				server.onMessage((message) => {
					if (live) socket.send(message);
				});
			});
			await page.reload({ waitUntil: "networkidle" });

			// Allowed on its card in Ditto's conversation, the site request settles on the Desk.
			await says(signedIn, "Ditto", "Here are today’s stories.");
			await siteCard(page)
				.getByRole("button", { name: `Allow ${HOST}` })
				.click();
			await openDesk(page);
			// Answered before the Desk opened, it is listed apart, with where the answer came from.
			const answered = page.getByRole("region", { name: /^Answered/ });
			await expect.poll(() => answered.getByText(`${HOST} allowed`).isVisible()).toBe(true);
			await expect
				.poll(() => answered.getByText(/^Answered in Ditto’s conversation · /).isVisible())
				.toBe(true);
			expect(await page.getByRole("button", { name: `Allow ${HOST}` }).count()).toBe(0);
			await expect
				.poll(() => deskRow(page).getAttribute("aria-label"))
				.toBe("Desk, 1 request waiting");

			// Declined in the conversation first, a later Try once more on the Desk counts for nothing.
			const quoteEntry = entry(page, "Writer", "Request a quote");
			await quoteEntry.getByRole("button", { name: "Try once more" }).waitFor();
			live = false;
			await says(signedIn, "Writer", "Understood, I won’t send it again.");
			expect((await settle(signedIn, quote, "declined", "conversation")).status).toBe(200);
			await quoteEntry.getByRole("button", { name: "Try once more" }).click();
			await expect.poll(() => page.getByText("Already answered").isVisible()).toBe(true);
			await expect
				.poll(() =>
					page
						.getByText(
							"Not tried again in Ditto’s conversation came first, so your “One more try” didn’t count.",
						)
						.isVisible(),
				)
				.toBe(true);
			await expect
				.poll(() => quoteEntry.getByText(/^It wasn’t tried again\./).isVisible())
				.toBe(true);
			await poll(async () => (await tasks(signedIn))[0]?.waitsFor?.kind).not.toBe("uncertain");
			expect(await actionOf(signedIn, quote.id)).toMatchObject({
				answer: "declined",
				answeredVia: "conversation",
			});
			await poll(() => writerTurn(signedIn, quote.turn)).toBe("completed");
			expect(await sent(signedIn, QUOTE)).toBe(1);
		},
	);
});
