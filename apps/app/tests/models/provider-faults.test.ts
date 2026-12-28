import type { BrowserContext } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import { OPERATOR_KEY } from "../auth/setup.ts";
import {
	clearOpenCodeFault,
	failNextOpenCodeRequest,
	failOpenCode,
	openCodeAsked,
	openCodeKey,
	releaseOpenCodeTurn,
	replyToNextOpenCodeTurn,
} from "./opencode.ts";
import {
	botPath,
	botStored,
	chooseDefault,
	connectKey,
	connections,
	disconnectOpenCode,
	failNext,
	holdBot,
	owner,
	post,
	PROBE,
	replaceKey,
	stored,
	view,
	writeBotStored,
	writeCredentialsStored,
} from "./owner.ts";
import { connectProvider, LARGE } from "./provider.ts";
import { limitIncluded, offerIncluded } from "./workers-ai.ts";

const BRIEF = "Write the brief.";
const REFUSED = "This reply stopped because the provider refused the request.";
const CONNECTION_REMOVED =
	"This reply stopped because its model connection was removed. Choose a model and ask again.";

const turnsAsked = async (key: string) =>
	(await openCodeAsked(key)).filter((asked) => asked !== PROBE);

const turnsOf = async (context: BrowserContext, workspaceId: string, botId: string) =>
	Object.entries(await botStored(context, workspaceId, botId))
		.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
		.sort((a, b) => a.startedAt.localeCompare(b.startedAt));

const seconds = (count: number) => new Promise((passed) => setTimeout(passed, count * 1_000));

async function onOwnKey() {
	const signedIn = await owner();
	return { ...signedIn, key: await connectKey(signedIn.context) };
}

async function onIncluded() {
	const signedIn = await owner();
	onTestFinished(() => clearOpenCodeFault(OPERATOR_KEY));
	await offerIncluded(signedIn.context, [LARGE]);
	await chooseDefault(signedIn.context, { connectionId: "included", model: LARGE });
	return { ...signedIn, key: OPERATOR_KEY };
}

describe("a request too large for a provider that answers small ones", () => {
	it.each([
		{ on: "an own model", setUp: onOwnKey, status: 429 },
		{ on: "an own model", setUp: onOwnKey, status: 402 },
		{ on: "an included model", setUp: onIncluded, status: 429 },
	])(
		"is sent less and less often on $on after a $status, until one is answered",
		async ({ setUp, status }) => {
			const { context, workspaceId, botId, key } = await setUp();
			const before = (await turnsAsked(key)).length;
			const sent = async () => (await turnsAsked(key)).length - before;
			await failOpenCode(key, { status, only: "large" });
			await post(context, workspaceId, botId, BRIEF);
			await seconds(12);
			const tries = await sent();
			expect(tries).toBeGreaterThan(2);
			expect(tries).toBeLessThan(6);

			await clearOpenCodeFault(key);
			await expect
				.poll(() => turnsOf(context, workspaceId, botId), { timeout: 30_000 })
				.toMatchObject([{ status: "completed" }]);

			await failNextOpenCodeRequest(key, { status: 429 });
			await post(context, workspaceId, botId, "And the summary.");
			await expect
				.poll(() => turnsOf(context, workspaceId, botId), { timeout: 6_000 })
				.toMatchObject([{ status: "completed" }, { status: "completed" }]);
		},
		90_000,
	);
});

describe("a key replaced while a turn still uses it", () => {
	it("is refused without a word against the new one, and the turn carries on with that", async () => {
		const { context, workspaceId, botId, key } = await onOwnKey();
		await replyToNextOpenCodeTurn({ calls: [{ name: "current_time" }], hold: true });
		const answered = post(context, workspaceId, botId, "What time is it?");
		await expect.poll(() => turnsAsked(key)).toHaveLength(1);
		const newer = await replaceKey(context);
		await failOpenCode(key, { status: 401 });
		await replyToNextOpenCodeTurn({ deltas: ["It is noon."] });
		await releaseOpenCodeTurn(key);
		await answered;

		await expect
			.poll(() => turnsOf(context, workspaceId, botId), { timeout: 15_000 })
			.toMatchObject([{ status: "completed", reply: "It is noon." }]);
		expect(await turnsAsked(newer)).toHaveLength(1);
		expect(await stored(context)).not.toContain("ReconnectNeeded");
	}, 60_000);
});

describe("a provider that times out", () => {
	it.each([
		{ on: "an own model", setUp: onOwnKey },
		{ on: "an included model", setUp: onIncluded },
	])(
		"keeps the reply waiting on $on, and carries on once it answers",
		async ({ setUp }) => {
			const { context, workspaceId, botId, key } = await setUp();
			await failOpenCode(key, { status: 408 });
			await post(context, workspaceId, botId, BRIEF);
			await expect(turnsOf(context, workspaceId, botId)).resolves.toMatchObject([
				{ status: "interrupted", interruption: "Unavailable" },
			]);
			await replyToNextOpenCodeTurn({ deltas: ["All done."] });
			await clearOpenCodeFault(key);
			await expect
				.poll(() => turnsOf(context, workspaceId, botId), { timeout: 20_000 })
				.toMatchObject([{ status: "completed", reply: "All done." }]);
		},
		60_000,
	);
});

describe("a 403", () => {
	it("fails only the reply when the key still works", async () => {
		const { context, workspaceId, botId, key } = await onOwnKey();
		await failOpenCode(key, { status: 403, only: "large" });
		await post(context, workspaceId, botId, BRIEF);
		await expect(turnsOf(context, workspaceId, botId)).resolves.toMatchObject([
			{ status: "failed", problem: REFUSED },
		]);
		expect(await stored(context)).not.toContain("fault:");
		await clearOpenCodeFault(key);
		expect((await post(context, workspaceId, botId, "Again?")).body).toContain("completed");
	});

	it("asks for another key when this one no longer works", async () => {
		const { context, workspaceId, botId, key } = await onOwnKey();
		await failOpenCode(key, { status: 403 });
		await post(context, workspaceId, botId, BRIEF);
		await expect(turnsOf(context, workspaceId, botId)).resolves.toMatchObject([
			{ status: "interrupted", interruption: "ReconnectNeeded" },
		]);
		expect(JSON.stringify(await view(context))).toContain("ReconnectNeeded");
	});
});

describe("a model that allows shorter answers than Ditto asks for", () => {
	it("connects, and answers turns", async () => {
		const { context, workspaceId, botId } = await owner();
		const key = await openCodeKey();
		const message = "max_tokens is too large: 16384. This model supports at most 4096.";
		await failOpenCode(key, { status: 400, only: "limited", body: { error: { message } } });
		await connectProvider(context, { key });
		await replyToNextOpenCodeTurn({ deltas: ["All done."] });
		await post(context, workspaceId, botId, BRIEF);
		await expect(turnsOf(context, workspaceId, botId)).resolves.toMatchObject([
			{ status: "completed", reply: "All done." },
		]);
	});
});

describe("a queued message met by a spending limit", () => {
	it("stays stopped when the owner stops it meanwhile", async () => {
		const { context, workspaceId, botId, key } = await onIncluded();
		await replyToNextOpenCodeTurn({ deltas: ["Done."], hold: true });
		const first = post(context, workspaceId, botId, BRIEF);
		await expect
			.poll(() => turnsOf(context, workspaceId, botId), { timeout: 10_000 })
			.toMatchObject([{ reply: "Done." }]);
		const path = botPath(workspaceId, botId);
		const id = crypto.randomUUID();
		const data = { message: "Then the summary.", key: id };
		expect((await context.request.post(`${path}/turns`, { data })).status()).toBe(202);
		await limitIncluded(context, 1);
		const limit = await holdBot(context, workspaceId, botId, "at-limit");
		await releaseOpenCodeTurn(key);
		await first;
		await limit.reached();
		const stopped = await context.request.post(`${path}/stop`, { data: { turn: id } });
		expect(stopped.status()).toBe(200);
		await limit.release();
		await expect
			.poll(async () => (await turnsOf(context, workspaceId, botId)).map(({ status }) => status))
			.toEqual(["completed", "stopped"]);
	}, 60_000);
});

describe("a bot that couldn't be woken when its fault ended", () => {
	it.each([
		{
			after: "a check",
			fault: 429,
			end: async (context: BrowserContext, key: string) => {
				await clearOpenCodeFault(key);
				const [connection] = await connections(context);
				await context.request.post(`/api/models/${connection?.id}/check`);
			},
			ends: { status: "completed", reply: "All done." },
		},
		{
			after: "a new key",
			fault: 401,
			end: (context: BrowserContext) => replaceKey(context),
			ends: { status: "completed", reply: "All done." },
		},
		{
			after: "a disconnect",
			fault: 401,
			end: (context: BrowserContext) => disconnectOpenCode(context),
			ends: { status: "failed", problem: CONNECTION_REMOVED },
		},
	])(
		"is woken again after $after",
		async ({ fault, end, ends }) => {
			const { context, workspaceId, botId, key } = await onOwnKey();
			await failOpenCode(key, { status: fault, retryAfter: 600 });
			await post(context, workspaceId, botId, BRIEF);
			await failNext(context, workspaceId, botId, { wakes: 2 });
			if (ends.reply) await replyToNextOpenCodeTurn({ deltas: [ends.reply] });
			await end(context, key);
			await expect
				.poll(() => turnsOf(context, workspaceId, botId), { timeout: 20_000 })
				.toMatchObject([ends]);
		},
		60_000,
	);

	it("is woken again after the ChatGPT plan is forgotten", async () => {
		const { context, accountId, workspaceId, botId } = await owner();
		const pair = { connectionId: "chatgpt", model: "gpt-5.5" };
		const id = crypto.randomUUID();
		await writeBotStored(context, workspaceId, botId, {
			[`turn:${id}`]: {
				id,
				pair,
				message: BRIEF,
				reply: "Half done.",
				status: "interrupted",
				interruption: "ReconnectNeeded",
				startedAt: "2026-12-20T09:00:00.000Z",
			},
			unfinished: id,
		});
		await failNext(context, workspaceId, botId, { wakes: 2 });
		await writeCredentialsStored(context, {
			"fault:chatgpt": {
				state: "ReconnectNeeded",
				accountId,
				model: pair.model,
				attempt: 0,
				probeAt: 0,
				bots: [botId],
			},
		});
		await view(context);
		await expect
			.poll(() => turnsOf(context, workspaceId, botId), { timeout: 20_000 })
			.toMatchObject([{ status: "failed", problem: CONNECTION_REMOVED }]);
	}, 60_000);
});
