import type { BrowserContext, Page } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import { newVisitor, open } from "../auth/visitor.ts";
import { openCodeRequests, replyToNextOpenCodeTurn } from "./opencode.ts";
import {
	addSpecialist,
	botPath,
	botStored,
	connectKey,
	holdBot,
	messages,
	modelAccess,
	openCodeId,
	owner,
	post,
	replaceKey,
	stored,
	view,
	writeBotStored,
} from "./owner.ts";
import {
	failNextWorkersAiRequest,
	replyToNextTurnOf,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
} from "./workers-ai.ts";

async function disconnectInSettings(page: Page) {
	await open(page, "/settings?section=models");
	await modelAccess(page).getByRole("button", { name: "More for OpenCode" }).click();
	await page.getByRole("menuitem", { name: "Disconnect…" }).click();
	const confirm = page.getByRole("dialog", { name: "Disconnect OpenCode?" });
	await confirm.getByRole("button", { name: "Disconnect", exact: true }).click();
	await confirm.waitFor({ state: "hidden" });
}

const disconnect = async (context: BrowserContext, id?: string) =>
	context.request.delete(`/api/models/${id ?? (await openCodeId(context))}`);

const markerOf = (key: string) => key.slice("sk-oc-MARKER-".length);
const NOTHING = { connections: [], defaultPair: null };

describe("disconnecting OpenCode in Settings", () => {
	it("asks first, then shows no connection and forgets the stored key", async () => {
		const { context } = await owner();
		const page = await context.newPage();
		const key = await connectKey(context);

		await disconnectInSettings(page);
		await modelAccess(page).getByRole("button", { name: "Connect a provider" }).waitFor();
		await expect(
			modelAccess(page).getByRole("button", { name: "More for OpenCode" }).count(),
		).resolves.toBe(0);

		await expect(view(context)).resolves.toEqual(NOTHING);
		const atRest = await stored(context);
		expect(atRest).not.toContain("connection:");
		expect(atRest).not.toContain(markerOf(key));

		await open(page, "/settings?section=models");
		await modelAccess(page).getByRole("button", { name: "Connect a provider" }).waitFor();
	});
});

describe("after a disconnect", () => {
	it("refuses a turn without calling the upstream", async () => {
		const { context, workspaceId, botId } = await owner();
		const key = await connectKey(context);
		expect((await post(context, workspaceId, botId, "Before")).status).toBe(200);
		const before = await openCodeRequests(key);
		expect(before).toHaveLength(2);

		expect((await disconnect(context)).status()).toBe(204);
		const refused = await post(context, workspaceId, botId, "After");
		expect(refused.status).toBe(409);
		expect(JSON.parse(refused.body)).toEqual({ error: "Connect a model in Settings first" });
		await expect(openCodeRequests(key)).resolves.toEqual(before);
	});
});

describe("a connection changed while a turn waits for its model", () => {
	it.each(["disconnect", "replace"] as const)("honors the owner's %s", async (action) => {
		const { context, workspaceId, botId } = await owner();
		const original = await connectKey(context);
		const checked = await openCodeRequests(original);
		const grant = await holdBot(context, workspaceId, botId, "grant");
		const pending = post(context, workspaceId, botId, "Draft the update.");
		await grant.reached();
		let newer: string | undefined;
		try {
			if (action === "replace") newer = await replaceKey(context);
			else expect((await disconnect(context)).status()).toBe(204);
		} finally {
			await grant.release();
		}

		const turn = await pending;
		await expect(openCodeRequests(original)).resolves.toEqual(checked);
		if (newer) {
			expect(turn.body).toContain('"status":"completed"');
			await expect(openCodeRequests(newer)).resolves.toHaveLength(2);
		} else {
			expect(turn.status).toBe(409);
			await expect(view(context)).resolves.toEqual(NOTHING);
		}
	});
});

describe("another account", () => {
	it("cannot disconnect this owner's connection", async () => {
		const alice = await owner();
		const bob = await owner();
		const key = await connectKey(alice.context);
		const anonymous = await newVisitor();

		const id = await openCodeId(alice.context);
		expect((await disconnect(bob.context, id)).status()).toBe(404);
		expect((await disconnect(anonymous.context, id)).status()).toBe(401);

		await expect(view(alice.context)).resolves.toMatchObject({
			connections: [{ id }],
		});
		const { status } = await post(alice.context, alice.workspaceId, alice.botId, "Still here?");
		expect(status).toBe(200);
		await expect(openCodeRequests(key)).resolves.toHaveLength(2);
	});
});

const CONNECTION_REMOVED =
	"This reply stopped because its model connection was removed. Choose a model and ask again.";
const ENDED_REPLY = {
	reply: "Half done.",
	status: "failed",
	problem: CONNECTION_REMOVED,
};

async function turnsOf(context: BrowserContext, workspaceId: string, botId: string) {
	const records = Object.entries(await botStored(context, workspaceId, botId));
	return records
		.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
		.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

async function interrupt(context: BrowserContext, workspaceId: string, botId: string) {
	await replyToNextOpenCodeTurn({ deltas: ["Half done."], limited: true });
	const { body } = await post(context, workspaceId, botId, "Write the brief.");
	expect(body).toContain('"status":"interrupted"');
}

describe("a reply interrupted on the connection that is removed", () => {
	it("ends with its text and the reason on the open page, which stops asking for model access", async () => {
		const { context, workspaceId, botId } = await owner();
		const page = await context.newPage();
		await connectKey(context);
		await interrupt(context, workspaceId, botId);
		await open(page, "/");
		await messages(page).getByText("Limit reached", { exact: true }).waitFor();

		expect((await disconnect(context)).status()).toBe(204);
		await messages(page).getByText(CONNECTION_REMOVED).waitFor();
		await messages(page).getByText("Half done.").waitFor();
		expect(await messages(page).getByText("Limit reached", { exact: true }).count()).toBe(0);
		expect(await messages(page).getByText("Carried on with").count()).toBe(0);

		await page.waitForTimeout(1000);
		const asked: string[] = [];
		page.on("request", (request) => {
			if (request.url().endsWith("/api/models")) asked.push(request.url());
		});
		await page.waitForTimeout(6000);
		expect(asked).toEqual([]);

		await open(page, "/");
		await messages(page).getByText(CONNECTION_REMOVED).waitFor();
		await messages(page).getByText("Half done.").waitFor();
	}, 60_000);

	it("lets the messages behind it carry on, and leaves a reply waiting on another connection", async () => {
		const { context, accountId, workspaceId, botId } = await owner();
		onTestFinished(() => retireWorkersAiAccount(accountId));
		await scopeWorkersAiAccount(accountId);
		await connectKey(context);
		await interrupt(context, workspaceId, botId);
		await useIncluded(context);
		expect((await post(context, workspaceId, botId, "Then the summary.")).status).toBe(202);

		await replyToNextTurnOf("Ditto", { deltas: ["Summary ready."] }, accountId);
		expect((await disconnect(context)).status()).toBe(204);
		await expect
			.poll(async () => turnsOf(context, workspaceId, botId), { timeout: 20_000 })
			.toMatchObject([ENDED_REPLY, { reply: "Summary ready.", status: "completed" }]);

		const writer = await addSpecialist(context, workspaceId, "Writer");
		await connectKey(context);
		for (let limited = 0; limited < 4; limited += 1) {
			await failNextWorkersAiRequest({ status: 429, account: accountId });
		}
		await post(context, workspaceId, writer, "Draft the summary.");
		expect((await disconnect(context)).status()).toBe(204);
		await new Promise((resolve) => setTimeout(resolve, 2000));
		await expect(turnsOf(context, workspaceId, writer)).resolves.toMatchObject([
			{ status: "interrupted", interruption: "Throttled" },
		]);
	}, 60_000);
});

describe("a reply already stuck on a removed connection", () => {
	const stuck = (): Turn => ({
		id: crypto.randomUUID(),
		pair: { connectionId: "opencode", model: "deepseek-v4.1-flash" },
		message: "Write the brief.",
		reply: "Half done.",
		status: "interrupted",
		interruption: "Throttled",
		startedAt: "2026-12-20T09:00:00.000Z",
		endedAt: "2026-12-20T09:01:00.000Z",
	});

	it("ends when its bot's conversation is next opened", async () => {
		const { context, workspaceId } = await owner();
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const turn = stuck();
		await writeBotStored(context, workspaceId, writer, { [`turn:${turn.id}`]: turn });
		const path = botPath(workspaceId, writer);
		expect((await context.request.post(`${path}/__test/log-stored`)).status()).toBe(204);

		const history = await context.request.get(`${path}/history`);
		const { turns } = (await history.json()) as { turns: Turn[] };
		expect(turns).toMatchObject([ENDED_REPLY]);
		expect(turns[0]).not.toHaveProperty("interruption");
	});

	it("ends when its bot is next sent a message, if it still held up the queue", async () => {
		const { context, workspaceId } = await owner();
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const turn = stuck();
		await writeBotStored(context, workspaceId, writer, {
			[`turn:${turn.id}`]: turn,
			unfinished: turn.id,
		});

		expect((await post(context, workspaceId, writer, "Are you there?")).status).toBe(409);
		await expect
			.poll(async () => turnsOf(context, workspaceId, writer))
			.toMatchObject([ENDED_REPLY]);
		expect(await botStored(context, workspaceId, writer)).not.toHaveProperty("unfinished");
	});
});
