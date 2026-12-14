// The fake model upstreams answer what a test scripts, on every route a turn can take. Each
// case drives a real turn through the Worker and reads what the fake was sent.
import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { KeptConversation } from "../../src/lib/test-stage.ts";
import type { TaskView } from "../../src/workspace-rpc.ts";
import type { ModelReply, Said } from "../auth/fake-model.ts";
import {
	chatgptConversations,
	chatgptCredential,
	releaseChatGPTTurn,
	replyToNextChatGPTTurn,
} from "./chatgpt.ts";
import { openCodeConversations, releaseOpenCodeTurn, replyToNextOpenCodeTurn } from "./opencode.ts";
import {
	addSpecialist,
	botPath,
	botStored,
	connectKey,
	owner,
	post,
	streamedReply,
	watchEvery,
} from "./owner.ts";
import {
	releaseWorkersAiTurn,
	replyToNextTurnOf,
	replyToNextWorkersAiTurn,
	useIncluded,
	workersAiConversations,
} from "./workers-ai.ts";

/** A way a turn reaches a model, and the fake's controls for it, keyed by who sent a request. */
type Route = {
	name: string;
	/** Makes the route the owner's default pair, and answers who its requests come from. */
	connect(context: BrowserContext, accountId: string): Promise<string>;
	reply(reply: ModelReply): Promise<void>;
	release(who: string): Promise<void>;
	conversations(who: string): Promise<Said[][]>;
};

const openCode = (name: string, model: string): Route => ({
	name,
	connect: (context) => connectKey(context, model),
	reply: replyToNextOpenCodeTurn,
	release: releaseOpenCodeTurn,
	conversations: openCodeConversations,
});

const ROUTES: Route[] = [
	openCode("OpenCode chat completions", "deepseek-v4.1-flash"),
	openCode("OpenCode Responses", "gpt-6-luna"),
	{
		name: "the included model",
		connect: async (context, accountId) => {
			await useIncluded(context);
			return accountId;
		},
		reply: replyToNextWorkersAiTurn,
		release: releaseWorkersAiTurn,
		conversations: workersAiConversations,
	},
	{
		name: "the ChatGPT plan",
		connect: async (context) => {
			const credential = await chatgptCredential();
			const imported = await context.request.post("/api/models/chatgpt", { data: { credential } });
			expect(imported.status()).toBe(204);
			return credential.access;
		},
		reply: replyToNextChatGPTTurn,
		release: releaseChatGPTTurn,
		conversations: chatgptConversations,
	},
];

/** What the bot keeps of its conversation. */
async function kept(context: BrowserContext, workspaceId: string, botId: string) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/__test/conversation`);
	expect(response.status()).toBe(200);
	return (await response.json()) as KeptConversation;
}

/** The bot's turn records, as stored. */
async function turns(context: BrowserContext, workspaceId: string, botId: string) {
	const stored = await botStored(context, workspaceId, botId);
	return Object.entries(stored).flatMap(([name, value]) =>
		name.startsWith("turn:") ? [value] : [],
	);
}

describe.each(ROUTES)("a scripted model on $name", (route) => {
	/** A signed-in owner on this route, and the requests the route got before this test's turn. */
	async function setUp() {
		const signedIn = await owner();
		const who = await route.connect(signedIn.context, signedIn.accountId);
		const before = (await route.conversations(who)).length;
		const sent = async () => (await route.conversations(who)).slice(before);
		return { ...signedIn, who, sent };
	}

	it("calls tools with arguments, and calls again after a tool's result", async () => {
		const { context, workspaceId, botId, sent } = await setUp();
		await route.reply({
			calls: [{ name: "current_time", arguments: { zone: "Europe/Paris" }, id: "call_paris" }],
		});
		await route.reply({
			calls: [{ name: "current_time", arguments: { zone: "Asia/Tokyo" }, id: "call_tokyo" }],
		});
		await route.reply({ deltas: ["Both ", "times noted."] });

		const turn = await post(context, workspaceId, botId, "What time is it in Paris and Tokyo?");
		expect(streamedReply(turn.body)).toBe("Both times noted.");

		const requests = await sent();
		expect(requests).toHaveLength(3);
		const last = requests[2] ?? [];
		expect(last.flatMap((each) => each.calls ?? [])).toEqual([
			{ id: "call_paris", name: "current_time", arguments: { zone: "Europe/Paris" } },
			{ id: "call_tokyo", name: "current_time", arguments: { zone: "Asia/Tokyo" } },
		]);
		expect(last.filter((each) => each.role === "tool").map((each) => each.answers)).toEqual([
			"call_paris",
			"call_tokyo",
		]);
	});

	it("streams deltas, pauses on a hold, and resumes once released", async () => {
		const { context, workspaceId, botId, who } = await setUp();
		await route.reply({
			deltas: ["Checking ", "the ledger"],
			hold: true,
			resume: [" — all ", "settled."],
		});

		const turn = post(context, workspaceId, botId, "Is the ledger settled?");
		await expect
			.poll(() => turns(context, workspaceId, botId))
			.toEqual([expect.objectContaining({ reply: "Checking the ledger", status: "running" })]);
		await route.release(who);

		const { body } = await turn;
		expect(streamedReply(body)).toBe("Checking the ledger — all settled.");
		expect(body).toContain('"status":"completed"');
	});

	it("reports the scripted token usage", async () => {
		const { context, workspaceId, botId } = await setUp();
		await route.reply({ deltas: ["Noted."], usage: { input: 990_000, output: 12 } });

		const turn = await post(context, workspaceId, botId, "Note the ticket.");
		expect(streamedReply(turn.body)).toBe("Noted.");

		const { usage } = await kept(context, workspaceId, botId);
		expect(usage.at(-1)).toEqual({ input: 990_000, output: 12 });
	});
});

describe("a specialist whose model goes silent (#102)", () => {
	/** Writer on a task, its model silent after "Acme is", and looked after every second. */
	async function silent() {
		const { context, workspaceId, botId, accountId } = await owner();
		await useIncluded(context);
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const path = `/api/workspaces/${workspaceId}`;
		await replyToNextTurnOf("Writer", { deltas: ["Acme is"], hold: true });
		const order = { operation: "o-1", bot: "Writer", title: "Compare vendors", brief: "Three." };
		await context.request.post(`${path}/__test/orders/assign`, {
			data: { requester: botId, order, turn: { id: "t-1", message: "Compare vendors" } },
		});
		const turnsOf = async (bot: string) =>
			(await turns(context, workspaceId, bot)).map((turn) => turn as Turn);
		await expect
			.poll(async () => (await turnsOf(writer)).map(({ reply }) => reply), { timeout: 15_000 })
			.toEqual(["Acme is"]);
		const task = async () => {
			const response = await context.request.get(`${path}/tasks`);
			return ((await response.json()) as { tasks: TaskView[] }).tasks[0];
		};
		const asked = async () =>
			(await workersAiConversations(accountId)).filter((said) =>
				said.some(({ text }) => text.includes("You are Writer,")),
			).length;
		const watch = (quietMs: number) => watchEvery(context, workspaceId, quietMs);
		return { writer, botId, accountId, turnsOf, task, asked, watch };
	}

	it("asks it again in the same turn, which carries on from what it said", async () => {
		const { writer, turnsOf, task, asked, watch } = await silent();
		await replyToNextTurnOf("Writer", { deltas: [" the cheapest."] });
		await replyToNextTurnOf("Ditto", { deltas: ["Not checked yet."] });
		await watch(2_000);

		await expect.poll(task, { timeout: 25_000 }).toMatchObject({
			state: "waiting",
			waitsFor: { kind: "check" },
			notices: [{ state: "assigned" }, { state: "waiting" }],
		});
		await watch(60 * 60_000);
		expect(await turnsOf(writer)).toMatchObject([
			{ status: "completed", reply: "Acme is the cheapest." },
		]);
		expect(await asked()).toBe(2);
	}, 60_000);

	it("gives up after two more tries, and tells Ditto once who went quiet on what", async () => {
		const { writer, botId, accountId, turnsOf, task, asked, watch } = await silent();
		await replyToNextTurnOf("Writer", { hold: true });
		await replyToNextTurnOf("Writer", { hold: true });
		await replyToNextTurnOf("Ditto", { deltas: ["Writer went quiet. Shall I ask again?"] });
		await watch(1_000);

		await expect.poll(task, { timeout: 40_000 }).toMatchObject({
			state: "stalled",
			bot: { id: writer },
			notices: [{ state: "assigned" }, { state: "stalled" }],
		});
		// Nothing more comes of it, however often it is looked at.
		await new Promise((resolve) => setTimeout(resolve, 6_000));
		expect(await task()).toMatchObject({ state: "stalled", notices: [{}, {}] });
		expect(await asked()).toBe(3);
		expect(await turnsOf(writer)).toMatchObject([{ status: "failed", reply: "Acme is" }]);
		expect(await turnsOf(botId)).toMatchObject([
			{ status: "completed", reply: "Writer went quiet. Shall I ask again?" },
		]);
		const told = (await workersAiConversations(accountId)).at(-1)?.at(-1)?.text;
		expect(told).toContain("Writer stopped without a result");
		expect(told).toContain("Compare vendors");
		await releaseWorkersAiTurn(accountId);
	}, 60_000);
});
