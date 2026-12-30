import type { BrowserContextOptions, Page } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Schedule, Turn } from "../../src/bot-rpc.ts";
import { actionText } from "../../src/lib/actions.ts";
import type { ActionApproval, BlockedSite, TaskAction, TaskView } from "../../src/workspace-rpc.ts";
import { WORK_THREAD_NAME } from "../../src/workspace-rpc.ts";
import { open } from "../auth/visitor.ts";
import { at, blockedSites, computer, start, stop } from "../models/computer.ts";
import {
	addSpecialist,
	botPath,
	botStored,
	deleteBot,
	evictBot,
	holdBot,
	owner,
	post,
	watchEvery,
} from "../models/owner.ts";
import { address, call, gitHubApp, withCode } from "../models/private-code.ts";
import {
	failNextWorkersAiRequest,
	replyToNextTurnOf,
	replyToNextWorkersAiTurn,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
} from "../models/workers-ai.ts";
import {
	appAccess,
	connected,
	declineReconnecting,
	expireAccess,
	plan,
	reconnect,
	reconnectRequests,
} from "./connect-app.ts";

type Owner = Awaited<ReturnType<typeof owner>>;
type Staged = Awaited<ReturnType<typeof setUp>>;

const poll = <T>(read: () => Promise<T>) => expect.poll(read, { timeout: 15_000 });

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

const runs = ({ accountId }: Owner, bot: string, command: string) =>
	replyToNextTurnOf(
		bot,
		{ deltas: ["On it."], calls: [{ name: "shell", arguments: { command }, id: "call_shell" }] },
		accountId,
	);

const says = ({ accountId }: Owner, bot: string, text: string) =>
	replyToNextTurnOf(bot, { deltas: [text] }, accountId);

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

async function shells({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/__test/computer/control/shells"));
	expect(response.status()).toBe(200);
	return (await response.json()) as string[];
}

async function pausedOn(
	signedIn: Owner,
	[bot, name]: [string, string],
	message: string,
	command: string,
) {
	await asks(signedIn, name, command);
	await post(signedIn.context, signedIn.workspaceId, bot, message);
	await poll(async () => (await turnFor(signedIn, bot, message))?.status).toBe("paused");
	const asked = (await approvals(signedIn)).find((each) => actionText(each.action) === command);
	if (!asked) throw new Error(`No approval request for ${command}`);
	return asked;
}

async function home({ context }: Owner) {
	const page = await context.newPage();
	await open(page, "/");
	return page;
}

const card = (page: Page) =>
	page.getByLabel("Messages", { exact: true }).getByRole("region", { name: "Approval request" });

const deskRow = (page: Page) => page.getByRole("button", { name: /^Desk, / });

async function openDesk(page: Page) {
	await deskRow(page).click();
	await page.getByRole("heading", { name: "Desk", level: 2 }).waitFor();
}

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

		await page.getByRole("button", { name: "Open Ditto’s conversation" }).first().click();
		await expect.poll(() => card(page).getByText("Allowed once").isVisible()).toBe(true);
		expect(await card(page).getByRole("button", { name: "Allow once" }).count()).toBe(0);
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

	it("shows each bot's state in the sidebar, and forgets its news and its failure once it is opened, on every page", async () => {
		const signedIn = await setUp();
		const { accountId, context, workspaceId, writer } = signedIn;
		const page = await home(signedIn);
		const other = await home(signedIn);
		const row = (on: Page) => on.getByRole("button", { name: /^Writer/ });

		await pausedOn(signedIn, [writer, "Writer"], "Ship the launch post", "git push origin main");
		await row(page).getByText("Waiting for you").waitFor();
		await row(page).getByText("Ship the launch post").waitFor();
		const [asked] = await approvals(signedIn);
		if (!asked) throw new Error("Nothing asked");
		await says(signedIn, "Writer", "It stays unpushed.");
		expect((await answer(signedIn, asked, "decline", "desk")).status).toBe(200);
		for (const on of [page, other]) await row(on).getByText("New messages").waitFor();
		await poll(async () => (await turnFor(signedIn, writer, "Ship the launch post"))?.status).toBe(
			"completed",
		);
		await row(page).getByText("Working").waitFor({ state: "detached" });
		await row(page).getByText("Ship the launch post").waitFor();

		await failNextWorkersAiRequest({ status: 400, account: accountId });
		await post(context, workspaceId, writer, "Draw the launch hero");
		for (const on of [page, other]) {
			await row(on).getByText("Failed").waitFor();
			await row(on).getByText("New messages").waitFor();
		}

		await row(page).click();
		for (const on of [page, other]) {
			await row(on).getByText("Failed").waitFor({ state: "detached" });
			await row(on).getByText("New messages").waitFor({ state: "detached" });
			await row(on).getByText("Draw the launch hero").waitFor({ state: "detached" });
		}

		const notLatest = await context.request.post(
			at(workspaceId, `/bots/${writer}/turns/not-the-latest/seen`),
		);
		expect(notLatest.status()).toBe(409);
	});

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
		const answered = await answer(
			{ ...other, workspaceId: signedIn.workspaceId },
			build,
			"approve",
			"desk",
		);
		expect(answered).toMatchObject({ status: 404, body: { error: "No such workspace" } });
		const follows = async ({ context }: Owner) => {
			const page = await context.newPage();
			await open(page, "/");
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

async function tasks({ context, workspaceId }: Owner) {
	const response = await context.request.get(at(workspaceId, "/tasks"));
	expect(response.status()).toBe(200);
	return ((await response.json()) as { tasks: TaskView[] }).tasks;
}

async function completes(signedIn: Owner, message: string) {
	await post(signedIn.context, signedIn.workspaceId, signedIn.botId, message);
	await poll(async () => (await turnFor(signedIn, signedIn.botId, message))?.status).toBe(
		"completed",
	);
}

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
	let turn: string | undefined;
	await poll(async () => {
		const stored = await botStored(signedIn.context, signedIn.workspaceId, signedIn.writer);
		turn = Object.entries(stored)
			.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
			.find((each) => each.status === "paused" && each.waitsForAnswers?.includes(id))?.id;
		return turn;
	}).toBeDefined();
	if (!turn) throw new Error("No paused Writer turn");
	return { ...action, turn };
}

async function writerTurn({ context, workspaceId, writer }: Staged, turn: string) {
	const stored = await botStored(context, workspaceId, writer);
	return (stored[`turn:${turn}`] as Turn | undefined)?.status;
}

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

async function allowSite({ context, workspaceId }: Owner, site: BlockedSite, via: string) {
	const response = await context.request.post(
		at(workspaceId, `/site-requests/${site.task}/${site.host}`),
		{ data: { kind: "site", via, url: site.url } },
	);
	return {
		status: response.status(),
		body: (await response.json()) as BlockedSite & { error?: string; request?: BlockedSite },
	};
}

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

const actionOf = async (signedIn: Owner, id: string) =>
	(await tasks(signedIn)).flatMap(({ actions }) => actions).find((each) => each.id === id);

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
				{ data: { kind: "site", via: "conversation", url: site.url } },
			);
			expect(answered.status()).toBe(200);

			const page = await home(signedIn);
			await openDesk(page);
			const list = page.getByRole("region", { name: /^Answered/ });
			await poll(() => list.getByText(/^Answered in Ditto’s conversation · /).count()).toBe(2);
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

			await replyToNextTurnOf(
				"Writer",
				{ calls: [{ name: "shell", arguments: { command: QUOTE } }] },
				signedIn.accountId,
			);
			await says(signedIn, "Writer", "Requested again.");
			const quoteEntry = entry(page, "Writer", "Request a quote");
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

			await page.getByRole("button", { name: "Open Ditto’s conversation" }).first().click();
			await expect.poll(() => siteCard(page).textContent()).toContain("allowed");
			expect(
				await siteCard(page)
					.getByRole("button", { name: `Allow ${HOST}` })
					.count(),
			).toBe(0);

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
			let live = true;
			await page.routeWebSocket(/\/(desk|socket)(\?.*)?$/, (socket) => {
				const server = socket.connectToServer();
				server.onMessage((message) => {
					if (live) socket.send(message);
				});
			});
			await page.reload({ waitUntil: "networkidle" });

			await says(signedIn, "Ditto", "Here are today’s stories.");
			await siteCard(page)
				.getByRole("button", { name: `Allow ${HOST}` })
				.click();
			const answeredBeforeOpening = "Desk, 1 request waiting";
			await expect.poll(() => deskRow(page).getAttribute("aria-label")).toBe(answeredBeforeOpening);
			await openDesk(page);
			const answered = page.getByRole("region", { name: /^Answered/ });
			await expect.poll(() => answered.getByText(`${HOST} allowed`).isVisible()).toBe(true);
			await expect
				.poll(() => answered.getByText(/^Answered in Ditto’s conversation · /).isVisible())
				.toBe(true);
			expect(await page.getByRole("button", { name: `Allow ${HOST}` }).count()).toBe(0);
			await expect
				.poll(() => deskRow(page).getAttribute("aria-label"))
				.toBe("Desk, 1 request waiting");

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

	it(
		"lists an uncertain action from a bot's own turn, settles it, and lets the turn carry on",
		{ timeout: 90_000 },
		async () => {
			const signedIn = await setUp();
			const { context, workspaceId, accountId, writer } = signedIn;
			const message = "Ask Acme for a quote";
			await computer(context, workspaceId, [], undefined, "unrecorded");
			const page = await home(signedIn);
			await openDesk(page);
			await runs(signedIn, "Writer", QUOTE);
			await replyToNextWorkersAiTurn({
				deltas: ['{"verdict": "allow"}'],
				match: "You review one action",
				account: accountId,
			});
			await post(context, workspaceId, writer, message);
			await poll(async () => (await turnFor(signedIn, writer, message))?.status).toBe("paused");
			await poll(() => deskRow(page).getAttribute("aria-label")).toBe("Desk, 1 request waiting");
			const lost = entry(page, "Writer", message);
			expect(await lost.getByText(QUOTE).isVisible()).toBe(true);
			expect(
				await lost.getByRole("button", { name: "Open Writer’s conversation" }).isVisible(),
			).toBe(true);
			expect(await lost.getByRole("button", { name: /^Open / }).count()).toBe(1);

			await runs(signedIn, "Writer", QUOTE);
			await says(signedIn, "Writer", "Requested, perhaps twice.");
			await lost.getByRole("button", { name: "Try once more" }).click();
			await poll(() => lost.getByText(/^Answered on the Desk · /).isVisible()).toBe(true);
			await poll(() => deskRow(page).getAttribute("aria-label")).toBe("Desk, Nothing waiting");
			await poll(async () => (await turnFor(signedIn, writer, message))?.status).toBe("completed");
			expect(await sent(signedIn, QUOTE)).toBe(2);

			await page.getByRole("button", { name: "Open Writer’s conversation" }).click();
			const settled = page
				.getByLabel("Messages", { exact: true })
				.getByRole("region", { name: "Uncertain action" });
			await poll(() => settled.getByText(/^You allowed one more try\./).isVisible()).toBe(true);
			expect(await settled.getByRole("button").count()).toBe(0);
			await page.getByText("Requested, perhaps twice.").waitFor();
		},
	);
});

const lostApp = (accountId: string, name: string) =>
	replyToNextTurnOf(
		name,
		{
			calls: [
				{
					name: "run_app_action",
					arguments: {
						app: "github",
						action: "GITHUB_LIST_REPOSITORY_ISSUES",
						arguments: { owner: "acme", repo: "web" },
					},
				},
			],
		},
		accountId,
	);

async function withLostApp(...names: ("Ditto" | "Writer")[]) {
	const signedIn = await setUp();
	const { context, workspaceId, accountId, botId, writer } = signedIn;
	const connection = await connected(context, "ada");
	await plan({ repositories: { "acme/web": 1 } });
	const access = appAccess(context, workspaceId);
	for (const name of names) {
		const bot = name === "Ditto" ? botId : writer;
		expect(await access.turn(connection, bot, true)).toBe(204);
		expect(await access.choose(connection, bot, "acme/web")).toBe(204);
	}
	await expireAccess(accountId);
	return signedIn;
}

const reconnectCard = (page: Page) =>
	page
		.getByLabel("Messages", { exact: true })
		.getByRole("region", { name: "Sign in to GitHub again" });

describe("a request to reconnect an app (#153)", () => {
	it(
		"shows in the conversation and on the Desk, and one answer settles both",
		{ timeout: 90_000 },
		async () => {
			const signedIn = await withLostApp("Ditto", "Writer");
			const { context, workspaceId, accountId, botId, writer } = signedIn;
			const message = "What’s open?";
			await lostApp(accountId, "Ditto");
			await post(context, workspaceId, botId, message);
			await poll(async () => (await turnFor(signedIn, botId, message))?.status).toBe("paused");
			await lostApp(accountId, "Writer");
			await post(context, workspaceId, writer, "Count them");
			await poll(async () => (await turnFor(signedIn, writer, "Count them"))?.status).toBe(
				"paused",
			);

			const page = await home(signedIn);
			await poll(() => deskRow(page).getAttribute("aria-label")).toBe("Desk, 2 requests waiting");
			await reconnectCard(page).getByRole("button", { name: "Reconnect" }).waitFor();
			await openDesk(page);
			await entry(page, "Ditto", message).getByRole("button", { name: "Reconnect" }).waitFor();
			await entry(page, "Writer", "Count them").getByRole("button", { name: "Not now" }).waitFor();

			const [asked] = (await reconnectRequests(context, workspaceId)).filter(
				({ bot }) => bot === botId,
			);
			await says(signedIn, "Ditto", "Two are open.");
			await says(signedIn, "Writer", "Counted.");
			await reconnect(context, asked?.id ?? "", { who: "ada" });
			await poll(() => deskRow(page).getAttribute("aria-label")).toBe("Desk, Nothing waiting");
			expect(await page.getByRole("button", { name: "Reconnect" }).count()).toBe(0);
			await poll(async () => (await turnFor(signedIn, botId, message))?.status).toBe("completed");

			await page.getByRole("button", { name: "Open Ditto’s conversation" }).first().click();
			await reconnectCard(page).getByText("GitHub is reconnected").waitFor();
		},
	);

	it(
		"comes back to the Desk it was answered on, and says why nothing changed",
		{ timeout: 90_000 },
		async () => {
			const signedIn = await withLostApp("Ditto");
			const { context, workspaceId, accountId, botId } = signedIn;
			await lostApp(accountId, "Ditto");
			await post(context, workspaceId, botId, "What’s open?");
			await poll(async () => (await reconnectRequests(context, workspaceId)).length).toBe(1);
			const [asked] = await reconnectRequests(context, workspaceId);
			await plan({ repositories: { "acme/web": 1 } });
			const landed = await reconnect(context, asked?.id ?? "", { cancel: true }, "desk");
			const page = await context.newPage();
			await open(page, `${landed.pathname}${landed.search}`);
			await page.getByRole("heading", { name: "Desk", level: 2 }).waitFor();
			await page.getByText("You aren’t signed in again yet").waitFor();
			const waiting = entry(page, "Ditto", "What’s open?");
			await says(signedIn, "Ditto", "I couldn’t look.");
			await waiting.getByRole("button", { name: "Not now" }).click();
			await waiting.getByText(/^Answered on the Desk · /).waitFor();
			await poll(async () => (await turnFor(signedIn, botId, "What’s open?"))?.status).toBe(
				"completed",
			);
			expect(new URL(page.url()).search).toBe("");
		},
	);

	it("shows a delegated task as waiting for the owner", { timeout: 90_000 }, async () => {
		const signedIn = await withLostApp("Writer");
		const { context, workspaceId, accountId, botId } = signedIn;
		await replyToNextTurnOf(
			"Ditto",
			{
				calls: [
					{
						name: "assign_task",
						arguments: { bot: "Writer", title: "List the issues", brief: "Read acme/web." },
					},
				],
			},
			accountId,
		);
		await says(signedIn, "Ditto", "Writer is on it.");
		await lostApp(accountId, "Writer");
		await post(context, workspaceId, botId, "List what’s open");
		await poll(async () => (await tasks(signedIn))[0]?.waitsFor?.kind).toBe("reconnect");
		await watchEvery(context, workspaceId, 300);
		await new Promise((done) => setTimeout(done, 2_000));
		expect(await tasks(signedIn)).toMatchObject([
			{ state: "waiting", waitsFor: { kind: "reconnect", app: "GitHub" } },
		]);
		const page = await home(signedIn);
		await page.locator("button[aria-expanded]", { hasText: "Writer needs your OK" }).click();
		await page
			.getByText("Writer can’t use GitHub until you sign in to it again.")
			.first()
			.waitFor();
		await openDesk(page);
		await entry(page, "Writer", "List the issues")
			.getByRole("button", { name: "Reconnect" })
			.waitFor();
		const [asked] = await reconnectRequests(context, workspaceId);
		await says(signedIn, "Writer", "I couldn’t read them.");
		expect(await declineReconnecting(context, workspaceId, asked?.id ?? "", "desk")).toBe(200);
		await poll(async () => (await tasks(signedIn))[0]?.waitsFor?.kind).not.toBe("reconnect");
	});
});

describe("a work thread's site request (#212)", () => {
	const TITLE = "Read the front page";

	const asksInThread = async (signedIn: Staged) => {
		const { context, workspaceId, accountId, writer } = signedIn;
		await computer(context, workspaceId, [{ host: HOST, kind: "navigation" }]);
		const url = `https://${HOST}/`;
		const calls = [{ name: "open_page", arguments: { url }, id: "call_open" }];
		await replyToNextTurnOf(WORK_THREAD_NAME, { calls }, accountId);
		const started = await context.request.post(at(workspaceId, "/__test/call"), {
			data: {
				call: "startWorkThread",
				args: [
					writer,
					{ operation: TITLE, title: TITLE, brief: "Read it." },
					{ id: "turn-of-the-owner", message: "Read it in a thread" },
				],
			},
		});
		expect(started.status()).toBe(200);
	};

	it.each(["the thread", "the Desk"])(
		"is answered in %s, and shows as answered in both",
		{ timeout: 90_000 },
		async (place) => {
			const signedIn = await setUp();
			const page = await home(signedIn);
			await openDesk(page);
			await asksInThread(signedIn);
			const onDesk = entry(page, "Writer", TITLE);
			const inThread = page.getByRole("region", { name: `Thread: ${TITLE}` });
			const allow = { name: `Allow ${HOST}` };
			await onDesk.getByRole("button", allow).waitFor();
			await says(signedIn, WORK_THREAD_NAME, "Here are today’s stories.");
			await says(signedIn, "Writer", "They’re in.");
			if (place === "the Desk") await onDesk.getByRole("button", allow).click();
			await page.getByRole("button", { name: `Open thread “${TITLE}”` }).click();
			if (place === "the thread") await inThread.getByRole("button", allow).click();
			await inThread.getByRole("button", { name: "Undo" }).waitFor();
			expect(await inThread.getByRole("button", allow).count()).toBe(0);

			await openDesk(page);
			await page
				.getByRole("main")
				.getByText(place === "the Desk" ? /^Answered on the Desk · / : /^Answered in the thread · /)
				.waitFor();
		},
	);
});

describe("a work thread's pull request (#213)", () => {
	const TITLE = "Fix the date";
	const COMMIT = `git add -A && git -c user.name=A -c user.email=a@example.com commit -q -m fix`;

	async function fixes() {
		const signedIn = await withCode("web");
		const { context, workspaceId, accountId, installation, switches } = signedIn;
		const [web = ""] = installation.full;
		await switches(web);
		await start(context, workspaceId);
		onTestFinished(() => stop(context, workspaceId));
		await context.request.post(at(workspaceId, "/rules"), {
			data: { effect: "allow", kind: "shell", pattern: "*" },
		});
		const calls = (name: string, args: Record<string, string>) =>
			replyToNextTurnOf(WORK_THREAD_NAME, { calls: [{ name, arguments: args }] }, accountId);
		const shell = (command: string) => calls("shell", { command });
		const opens = () =>
			calls("open_pull_request", {
				repository: web,
				folder: "web",
				branch: "fix/date",
				title: TITLE,
				body: "It was a day off.",
			});
		const begins = () =>
			call(signedIn, "startWorkThread", [
				signedIn.botId,
				{ operation: "fix", title: TITLE, brief: "Fix the date and open a pull request." },
				{ id: "turn-of-the-owner", message: "Fix it in a thread" },
			]);
		const ends = async () => {
			await says(signedIn, WORK_THREAD_NAME, "The date is right now.");
			await says(signedIn, "Ditto", "It’s ready for you.");
		};
		const page = await home(signedIn);
		const inThread = page.getByRole("region", { name: `Thread: ${TITLE}` });
		const opensThread = () =>
			page
				.getByRole("button", { name: `Open thread “${TITLE}”` })
				.first()
				.click({ timeout: 60_000 });
		const pull = { name: `${TITLE} · ${web} #1` };
		return { ...signedIn, web, shell, opens, begins, ends, page, inThread, opensThread, pull };
	}

	it(
		"says that workflow files can't be pushed, then opens it once approved in the thread",
		{ timeout: 120_000 },
		async () => {
			const code = await fixes();
			const { web, shell, opens, page, inThread, pull } = code;
			await shell(
				`git clone -q ${address(web)} web && cd web && mkdir -p .github/workflows && echo x > .github/workflows/ci.yml && echo y > date.ts && ${COMMIT}`,
			);
			await opens();
			await shell(`cd web && git rm -q --cached -r .github && rm -r .github && ${COMMIT} --amend`);
			await replyToNextWorkersAiTurn({
				deltas: ['{"verdict": "allow"}'],
				match: "You review one action",
				account: code.accountId,
			});
			await opens();
			await opens();
			await code.ends();
			await openDesk(page);
			await code.begins();
			await code.opensThread();
			const refused = inThread.getByRole("region", { name: "Not pushed" });
			await refused.getByText(".github/workflows/ci.yml").waitFor({ timeout: 40_000 });
			await refused.getByRole("link", { name: "Download fix-date.patch" }).waitFor();
			const asked = inThread.getByRole("region", { name: `Approval request: ${TITLE}` });
			await asked.getByRole("button", { name: "Allow once" }).waitFor({ timeout: 40_000 });
			await asked.getByRole("button", { name: /^1 changed file/ }).click();
			await asked.getByText("date.ts", { exact: true }).waitFor();
			expect(await asked.getByRole("button", { name: /always/i }).count()).toBe(0);
			await asked.getByRole("button", { name: "Allow once" }).click();
			await inThread.getByRole("link", pull).first().waitFor({ timeout: 40_000 });
			await openDesk(page);
			await page
				.getByRole("main")
				.getByText(/^Answered in the thread · /)
				.waitFor();
		},
	);

	it(
		"is approved on the Desk, and asks there before a push that didn't arrive is tried again",
		{ timeout: 120_000 },
		async () => {
			const code = await fixes();
			const { web, shell, opens, page, inThread, pull } = code;
			await openDesk(page);
			await shell(`git clone -q ${address(web)} web && cd web && echo y > date.ts && ${COMMIT}`);
			await opens();
			await opens();
			await opens();
			await code.ends();
			await gitHubApp("lose", "PUT", "push-before-it-lands");
			onTestFinished(async () => void (await gitHubApp("lose", "PUT", null)));
			await code.begins();
			const onDesk = entry(page, "Ditto", TITLE);
			await onDesk.getByText(web).waitFor({ timeout: 40_000 });
			await onDesk.getByRole("button", { name: "Allow once" }).click();
			await onDesk.getByText("The push didn’t arrive").waitFor({ timeout: 40_000 });
			await onDesk.getByRole("button", { name: "Try once more" }).click();
			await code.opensThread();
			await inThread.getByRole("link", pull).first().waitFor({ timeout: 40_000 });
			expect(
				((await gitHubApp("pulls")) as { repository: string }[]).filter(
					({ repository }) => repository === web,
				),
			).toHaveLength(1);
		},
	);
});

describe("a schedule that paused itself (#216)", () => {
	const EVERY_DAY = { every: "day", times: ["09:00"] };

	async function setUpWithWriter(browser: BrowserContextOptions = {}) {
		const signedIn = await owner({
			reducedMotion: "reduce",
			timezoneId: "Europe/London",
			...browser,
		});
		onTestFinished(() => retireWorkersAiAccount(signedIn.accountId));
		await scopeWorkersAiAccount(signedIn.accountId);
		await useIncluded(signedIn.context);
		const writer = await addSpecialist(signedIn.context, signedIn.workspaceId, "Writer");
		return { ...signedIn, writer };
	}

	async function keptBy({ context, workspaceId }: Owner, bot: string, what: string) {
		const response = await context.request.get(`${botPath(workspaceId, bot)}/__test/schedules`);
		const found = ((await response.json()) as Schedule[]).find((each) => each.what === what);
		if (!found) throw new Error(`Nothing is scheduled to ${what}`);
		return found;
	}

	async function schedule(signedIn: Owner, [bot, name]: [string, string], what: string) {
		const { context, workspaceId, accountId } = signedIn;
		const order = { name: "schedule", arguments: { what, repeat: EVERY_DAY } };
		await replyToNextTurnOf(name, { calls: [order] }, accountId);
		await says(signedIn, name, "It's set.");
		const asked = await context.request.post(`${botPath(workspaceId, bot)}/turns`, {
			data: { message: `Every day at 9: ${what}`, zone: "Europe/London" },
		});
		await asked.text();
		return (await keptBy(signedIn, bot, what)).id;
	}

	async function fails(signedIn: Owner, bot: string, what: string, times: number) {
		const { context, workspaceId, accountId } = signedIn;
		const { id, failures = 0 } = await keptBy(signedIn, bot, what);
		for (let count = failures + 1; count <= failures + times; count += 1) {
			await failNextWorkersAiRequest({ status: 400, account: accountId });
			const due = `${botPath(workspaceId, bot)}/__test/schedules/${id}/due`;
			expect((await context.request.post(due, { data: {} })).status()).toBe(204);
			await poll(async () => (await keptBy(signedIn, bot, what)).failures).toBe(count);
		}
	}

	const change = ({ context, workspaceId }: Owner, bot: string, id: string, action: string) =>
		context.request.post(`${botPath(workspaceId, bot)}/schedules/${id}/${action}`);

	const act = (page: Page, name: string, what: string) =>
		page.getByRole("button", { name: `${name} “${what}”`, exact: true });

	it("reaches the Desk after an eviction, is no request, and leaves when settled elsewhere", async () => {
		const signedIn = await setUpWithWriter();
		const { context, workspaceId, writer } = signedIn;
		const what = "Draft the update.";
		const id = await schedule(signedIn, [writer, "Writer"], what);
		const page = await home(signedIn);
		await fails(signedIn, writer, what, 2);
		const gate = await holdBot(context, workspaceId, writer, "tell-schedules");
		await fails(signedIn, writer, what, 1);
		await gate.reached();
		expect(await deskRow(page).getAttribute("aria-label")).toBe("Desk, Nothing waiting");
		await evictBot(context, workspaceId, writer);
		const row = () => deskRow(page).getAttribute("aria-label");
		await poll(row).toBe("Desk, 1 paused schedule");
		expect(await page.getByTitle("Waiting for you").count()).toBe(0);

		await openDesk(page);
		await page.getByText("1 schedule paused itself after three failed runs.").waitFor();
		const paused = entry(page, "Writer", what);
		await paused.getByText("Three runs in a row failed").waitFor();
		await paused.getByText("Every day at 9:00 AM, London time").waitFor();
		await page.reload();
		await poll(row).toBe("Desk, 1 paused schedule");
		await openDesk(page);
		await paused.waitFor();

		expect((await change(signedIn, writer, id, "run")).status()).toBe(200);
		await poll(async () => (await keptBy(signedIn, writer, what)).last?.outcome).toBeDefined();
		await poll(row).toBe("Desk, 1 paused schedule");
		expect((await change(signedIn, writer, id, "resume")).status()).toBe(200);
		await poll(row).toBe("Desk, Nothing waiting");
		await paused.waitFor({ state: "detached" });

		await fails(signedIn, writer, what, 3);
		await paused.waitFor();
		expect((await deleteBot(context, workspaceId, writer)).status).toBe(200);
		await poll(row).toBe("Desk, Nothing waiting");
		await paused.waitFor({ state: "detached" });
	}, 120_000);

	it.each([
		["a wide screen", {}],
		["a phone", { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }],
	])(
		"is edited, resumed and deleted by keyboard on %s",
		async (_, browser) => {
			const signedIn = await setUpWithWriter(browser);
			const { writer } = signedIn;
			const [draft, count] = ["Draft the update.", "Count the drafts."];
			await schedule(signedIn, [writer, "Writer"], draft);
			await schedule(signedIn, [writer, "Writer"], count);
			await fails(signedIn, writer, draft, 3);
			await fails(signedIn, writer, count, 3);
			const page = await home(signedIn);
			if ("isMobile" in browser) {
				await page
					.getByRole("button", {
						name: "Toggle Sidebar · 2 paused schedules on the Desk",
						exact: true,
					})
					.or(
						page.getByRole("button", {
							name: /^Toggle Sidebar · 2 paused schedules on the Desk · /,
						}),
					)
					.click();
			}
			await openDesk(page);
			const isFocused = (name: string, what: string) =>
				act(page, name, what).evaluate((button) => button === document.activeElement);

			await act(page, "Edit", draft).press("Enter");
			const sheet = page.getByRole("dialog", { name: "Edit schedule" });
			await sheet.getByText(/^Next run, once you resume it:/).waitFor();
			const better = "Draft a shorter update.";
			await sheet.getByLabel("What to do").fill(better);
			await sheet.getByRole("button", { name: "Save changes" }).press("Enter");
			await sheet.waitFor({ state: "detached" });
			await entry(page, "Writer", better).waitFor();
			await expect.poll(() => isFocused("Edit", better)).toBe(true);
			expect(await keptBy(signedIn, writer, better)).toMatchObject({
				asked: better,
				paused: { by: "failures" },
			});

			await act(page, "Resume", better).press("Enter");
			const resumed = entry(page, "Writer", better);
			await resumed.getByText(/^Resumed\. The next run is .+, 9:00 AM\.$/).waitFor();
			const cardFocused = (what: string) =>
				entry(page, "Writer", what)
					.getByRole("region", { name: "Paused schedule" })
					.evaluate((card) => card === document.activeElement);
			await expect.poll(() => cardFocused(better)).toBe(true);
			expect(await keptBy(signedIn, writer, better)).not.toHaveProperty("paused");

			await act(page, "Delete", count).press("Enter");
			await page.getByRole("button", { name: "Delete schedule" }).press("Enter");
			await entry(page, "Writer", count).getByText("Deleted", { exact: true }).waitFor();
			await expect.poll(() => cardFocused(count)).toBe(true);
			await page.getByText("Nothing is waiting for you.").waitFor();
			expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
				true,
			);
		},
		120_000,
	);
});
