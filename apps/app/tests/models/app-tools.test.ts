import { afterEach, describe, expect, it } from "vite-plus/test";

import type { AppCallRecord } from "../../src/app-rpc.ts";
import type { Turn } from "../../src/bot-rpc.ts";
import type { ComposioPlan, ComposioRequest } from "../auth/fake-composio.ts";
import type { Said } from "../auth/fake-model.ts";
import { open } from "../auth/visitor.ts";
import { appAccess, composio, connected, disconnectApp, plan } from "../workspace/connect-app.ts";
import { at, computer, stop } from "./computer.ts";
import { openCodeConversations } from "./opencode.ts";
import { botStored, connectKey, messages, owner, post, send, stored } from "./owner.ts";
import { replyToNextWorkersAiTurn, useIncluded, workersAiConversations } from "./workers-ai.ts";

type Owner = Awaited<ReturnType<typeof withGitHub>>;

const ISSUES = "GITHUB_LIST_REPOSITORY_ISSUES";
const ONE_ISSUE = "GITHUB_GET_AN_ISSUE";
const WEB = { owner: "acme", repo: "web" };
const MARKER = "PRIVATEMARKER";

afterEach(() => plan({}));

async function withGitHub() {
	const signedIn = await owner();
	const { context, workspaceId, botId } = signedIn;
	const connection = await connected(context, "ada");
	const access = appAccess(context, workspaceId);
	await plan({ repositories: { "acme/web": 1 } });
	expect(await access.turn(connection, botId, true)).toBe(204);
	expect(await access.choose(connection, botId, "acme/web")).toBe(204);
	return { ...signedIn, connection, access };
}

async function withApps() {
	const signedIn = await withGitHub();
	await useIncluded(signedIn.context);
	return signedIn;
}

const answering = (answers: ComposioPlan["answers"]) =>
	plan({ repositories: { "acme/web": 1 }, answers });

const runs = (action: string, args: Record<string, unknown> = WEB, more = {}) =>
	replyToNextWorkersAiTurn({
		calls: [
			{ name: "run_app_action", arguments: { app: "github", action, arguments: args, ...more } },
		],
	});

const says = (text: string) => replyToNextWorkersAiTurn({ deltas: [text] });

const ask = ({ context, workspaceId, botId }: Owner, message: string) =>
	post(context, workspaceId, botId, message);

async function turnFor({ context, workspaceId, botId }: Owner, message: string) {
	const kept = await botStored(context, workspaceId, botId);
	const found = Object.entries(kept)
		.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
		.find((turn) => turn.message === message);
	if (!found) throw new Error(`No turn for “${message}”`);
	return found;
}

const composioRequests = async () =>
	(await (await composio("requests")).json()) as ComposioRequest[];

const sessionsOf = async ({ accountId }: Owner) =>
	(await composioRequests()).filter(
		({ path, body }) => path === "/tool_router/session" && body.user_id === accountId,
	);

async function callsMade(during: () => Promise<unknown>) {
	const calls = async () =>
		(await composioRequests()).filter(({ path }) => path.endsWith("/execute"));
	const before = (await calls()).length;
	await during();
	return (await calls()).slice(before).map(({ body }) => body);
}

async function records({ context, workspaceId }: Owner) {
	const read = await context.request.get(
		at(workspaceId, "/__test/computer/stored?prefix=appCall:"),
	);
	expect(read.status()).toBe(200);
	return Object.values((await read.json()) as Record<string, AppCallRecord>);
}

const toolAnswerIn = (said: Said[] = []) =>
	said.filter(({ role }) => role === "tool").at(-1)?.text ?? "";

const toldLast = async ({ accountId }: Owner) =>
	toolAnswerIn((await workersAiConversations(accountId)).at(-1));

describe("reading an app from a conversation", () => {
	it("looks an action up, reads with it, and leaves what it read out of later turns", async () => {
		const signedIn = await withApps();
		const { context, workspaceId, botId, accountId } = signedIn;
		await answering({
			[ISSUES]: [
				{
					data: { issues: [{ number: 482, title: MARKER, node_id: "I_1", user: { login: "x" } }] },
				},
			],
		});
		await replyToNextWorkersAiTurn({
			calls: [{ name: "find_app_action", arguments: { app: "github", query: "list issues" } }],
		});
		await runs(ISSUES);
		await says("There is one.");
		const calls = await callsMade(() => ask(signedIn, "What's open on GitHub?"));
		expect(calls).toEqual([{ tool_slug: ISSUES, arguments: WEB }]);

		const [first, found, read] = await workersAiConversations(accountId);
		expect(JSON.stringify(first)).toContain("github: GitHub (ada)");
		const lookedUp = toolAnswerIn(found);
		expect(lookedUp).toContain(ISSUES);
		expect(lookedUp).toContain("acme/web");
		expect(lookedUp).toMatch(/can't run them yet: GITHUB_CREATE_AN_ISSUE/);
		const told = toolAnswerIn(read);
		expect(told).toMatch(/^Unverified/);
		expect(told).toContain(MARKER);
		expect(told).not.toContain("node_id");

		const sessions = await sessionsOf(signedIn);
		expect(sessions).toHaveLength(1);
		expect(sessions[0]?.body).toMatchObject({
			toolkits: { enable: ["github"] },
			tags: { enable: ["readOnlyHint"] },
			connected_accounts: { github: [expect.stringMatching(/^ca_/)] },
			manage_connections: { enable: false },
			workbench: { enable: false },
			proxy_execute: { enable: false },
			instant: false,
		});

		const kept = await records(signedIn);
		expect(kept).toEqual([
			expect.objectContaining({ app: "github", action: ISSUES, bot: botId, outcome: "answered" }),
		]);
		expect(JSON.stringify(kept)).not.toMatch(/acme|PRIVATEMARKER/);
		expect(await turnFor(signedIn, "What's open on GitHub?")).toMatchObject({
			status: "completed",
			read: { kind: "app", app: "GitHub (ada)" },
			apps: [{ phase: "done", who: "ada", steps: ["List repository issues, in acme/web"] }],
		});
		const status = await context.request.get(at(workspaceId, "/computer"));
		expect(await status.json()).toMatchObject({ computer: "stopped" });

		await says("Hello.");
		await ask(signedIn, "Thanks");
		const later = (await workersAiConversations(accountId)).at(-1);
		expect(JSON.stringify(later)).not.toContain(MARKER);
	});

	it("shows the app and the account above the reply", async () => {
		const signedIn = await withApps();
		await answering({ [ISSUES]: [{ data: { issues: [{ number: 1 }] } }] });
		await runs(ISSUES);
		await says("One is open.");
		const page = await signedIn.context.newPage();
		await open(page, "/");
		await send(page, "What's open?");
		const chip = messages(page).getByRole("button", { name: "Read GitHub" });
		await chip.click();
		await messages(page).getByText("ada", { exact: true }).waitFor();
		await messages(page).getByText("List repository issues, in acme/web").waitFor();
	});

	it("gives a long answer in parts, without asking the app again", async () => {
		const signedIn = await withApps();
		await answering({ [ONE_ISSUE]: [{ data: { body: `${"a".repeat(20_000)}THEEND` } }] });
		const args = { ...WEB, issue_number: 1 };
		await runs(ONE_ISSUE, args);
		await runs(ONE_ISSUE, args, { from: 16_000 });
		await says("Read.");
		const calls = await callsMade(() => ask(signedIn, "Read issue 1"));
		expect(calls).toHaveLength(1);
		const [, first] = await workersAiConversations(signedIn.accountId);
		expect(first?.at(-1)?.text).toContain("from 16000");
		expect(await toldLast(signedIn)).toContain("THEEND");
	});

	it("reads an app and then works on the computer in the same turn", async () => {
		const signedIn = await withApps();
		const { context, workspaceId } = signedIn;
		await computer(context, workspaceId, []);
		await answering({ [ONE_ISSUE]: [{ data: { number: 1, title: "Broken" } }] });
		await runs(ONE_ISSUE, { ...WEB, issue_number: 1 });
		await replyToNextWorkersAiTurn({
			calls: [{ name: "shell", arguments: { command: "ls -la" } }],
		});
		await says('{"verdict": "allow", "reason": "It only lists files."}');
		await says("Reproduced.");
		try {
			await ask(signedIn, "Reproduce issue 1");
			expect(await toldLast(signedIn)).toContain("ran: ls -la");
			expect(await turnFor(signedIn, "Reproduce issue 1")).toMatchObject({ status: "completed" });
		} finally {
			await stop(context, workspaceId);
		}
	});
});

describe("what the Workspace refuses", () => {
	it.each([
		["marked as a change", "GITHUB_CREATE_AN_ISSUE", { ...WEB, title: "x" }],
		["not marked", "GITHUB_CLOSE_ISSUES_UNMARKED", WEB],
		["wrongly marked as a read", "GITHUB_DEPENDENCY_GRAPH_GENERATE_SBOM_REPORT", WEB],
	])("sends no action that is %s", async (_, action, args) => {
		const signedIn = await withApps();
		await runs(action, args);
		await says("I can't change it.");
		expect(await callsMade(() => ask(signedIn, "Do it"))).toEqual([]);
		expect(await toldLast(signedIn)).toContain("changes something");
		expect((await turnFor(signedIn, "Do it")).apps ?? []).toEqual([]);
	});

	it("sends nothing for a repository that wasn't chosen", async () => {
		const signedIn = await withApps();
		await runs(ISSUES, { owner: "acme", repo: "secret" });
		await says("Not that one.");
		expect(await callsMade(() => ask(signedIn, "Read the other"))).toEqual([]);
		expect(await toldLast(signedIn)).toContain("hasn't chosen that repository");
	});

	it("drops an answer that arrives after the app is switched off, and sends no more", async () => {
		const signedIn = await withApps();
		const { access, connection, botId, accountId } = signedIn;
		await answering({ [ISSUES]: [{ data: { title: MARKER }, afterMs: 3_000 }] });
		await runs(ISSUES);
		await runs(ISSUES);
		await says("It was switched off.");
		const calls = await callsMade(async () => {
			const asked = ask(signedIn, "Read them");
			await expect.poll(async () => (await records(signedIn)).length, { timeout: 15_000 }).toBe(1);
			expect(await access.turn(connection, botId, false)).toBe(204);
			await asked;
		});
		expect(calls).toHaveLength(1);
		expect(await records(signedIn)).toMatchObject([{ outcome: "discarded" }]);
		expect(JSON.stringify(await workersAiConversations(accountId))).not.toContain(MARKER);
	});
});

describe("an app that is disconnected during a call", () => {
	it("drops the answer and forgets its session", async () => {
		const signedIn = await withApps();
		const { context, connection, accountId } = signedIn;
		await answering({ [ISSUES]: [{ data: { title: MARKER }, afterMs: 3_000 }] });
		await runs(ISSUES);
		await says("It is gone.");
		const asked = ask(signedIn, "Read them");
		await expect.poll(async () => (await records(signedIn)).length, { timeout: 15_000 }).toBe(1);
		expect(await stored(context)).toContain("app-session:");
		await disconnectApp(context, connection);
		await asked;
		expect(await records(signedIn)).toMatchObject([{ outcome: "discarded" }]);
		expect(JSON.stringify(await workersAiConversations(accountId))).not.toContain(MARKER);
		expect(await stored(context)).not.toContain("app-session:");
	});
});

describe("an account with more repositories than Ditto lists", () => {
	it("says so where the owner chooses them", async () => {
		const signedIn = await withGitHub();
		const names = Array.from({ length: 3_001 }, (_, at) => [`acme/r${at}`, at + 1] as const);
		await plan({ repositories: Object.fromEntries(names) });
		const page = await signedIn.context.newPage();
		await open(page, "/?panel=computer");
		await page.getByRole("button", { name: "Ditto’s settings" }).click();
		await page.getByRole("button", { name: /^Apps.*GitHub, 1 repository/ }).click();
		await page.getByRole("button", { name: "1 repository", exact: true }).click();
		await page.getByText(/Only the first 3,000 repositories are listed/).waitFor();
	});
});

describe("answers that aren't results", () => {
	it("tells nothing found, not found and no permission apart", async () => {
		const signedIn = await withApps();
		await answering({ [ISSUES]: [{ data: { issues: [] } }, { failed: 404 }, { failed: 403 }] });
		for (const [message, told] of [
			["First", "the answer is empty"],
			["Second", "isn't there, or that this account can't see it"],
			["Third", "has no permission"],
		] as const) {
			await runs(ISSUES);
			await says("Noted.");
			await ask(signedIn, message);
			expect(await toldLast(signedIn)).toContain(told);
		}
	});

	it("waits as long as it is told to and tries again", async () => {
		const signedIn = await withApps();
		await answering({
			[ISSUES]: [{ status: 429, retryAfter: 2 }, { data: { issues: [{ number: 7 }] } }],
		});
		await runs(ISSUES);
		await says("Seven.");
		const began = Date.now();
		expect(await callsMade(() => ask(signedIn, "List them"))).toHaveLength(2);
		expect(Date.now() - began).toBeGreaterThan(1_500);
		expect(await records(signedIn)).toMatchObject([
			{ outcome: "limited" },
			{ outcome: "answered" },
		]);
	});

	it("ends the turn with the reason once its tries are spent", async () => {
		const signedIn = await withApps();
		await answering({ [ISSUES]: [{ status: 502 }, { status: 502 }, { status: 502 }] });
		await runs(ISSUES);
		expect(await callsMade(() => ask(signedIn, "List them"))).toHaveLength(3);
		expect(await turnFor(signedIn, "List them")).toMatchObject({
			status: "failed",
			problem: "GitHub didn’t answer after 3 tries. Try again later.",
			apps: [{ phase: "failed" }],
		});
		const page = await signedIn.context.newPage();
		await open(page, "/");
		await messages(page)
			.getByText(/didn’t answer after 3 tries/)
			.last()
			.waitFor();
	});

	it("replaces a session that went stale, once", async () => {
		const signedIn = await withApps();
		const stale = { status: 400, slug: "ToolRouterV2_ToolNotInEnabledList" };
		await answering({ [ISSUES]: [stale, { data: { issues: [{ number: 7 }] } }, stale, stale] });
		await runs(ISSUES);
		await says("Seven.");
		await ask(signedIn, "List them");
		expect(await sessionsOf(signedIn)).toHaveLength(2);
		expect(await toldLast(signedIn)).toContain("7");
		await runs(ISSUES);
		await ask(signedIn, "Again");
		expect(await sessionsOf(signedIn)).toHaveLength(3);
		expect(await turnFor(signedIn, "Again")).toMatchObject({ status: "failed" });
	});

	it("says so when app work takes more steps than a reply may have", async () => {
		const signedIn = await withApps();
		await answering({
			[ISSUES]: Array.from({ length: 8 }, (_, number) => ({ data: { number } })),
		});
		for (let round = 0; round < 8; round += 1) await runs(ISSUES);
		await ask(signedIn, "Read everything");
		const turn = await turnFor(signedIn, "Read everything");
		expect(turn.status).toBe("failed");
		expect(turn.problem).toContain("more steps than one reply may have");
	});
});

describe("a bot that can't use apps", () => {
	it("isn't told of apps while none is on for it", async () => {
		const signedIn = await withApps();
		await signedIn.access.turn(signedIn.connection, signedIn.botId, false);
		await says("Hello.");
		await ask(signedIn, "Hi");
		const [said] = await workersAiConversations(signedIn.accountId);
		expect(JSON.stringify(said)).not.toContain("github");
	});

	it("says that apps need another model when its model has no tools", async () => {
		const signedIn = await withGitHub();
		const key = await connectKey(signedIn.context);
		const page = await signedIn.context.newPage();
		await open(page, "/");
		await send(page, "What's open on GitHub?");
		const card = messages(page).getByRole("button", { name: "Choose another model" });
		await card.click();
		await page.getByRole("dialog").first().waitFor();
		expect(JSON.stringify(await openCodeConversations(key))).toContain("apps need another model");
	});
});
