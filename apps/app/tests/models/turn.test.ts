import { readFile } from "node:fs/promises";

import type { BrowserContext } from "playwright";
import { describe, expect, inject, it } from "vite-plus/test";

import { CHATGPT_MODELS, type Pair } from "../../src/lib/model-access.ts";
import type { Said } from "../auth/fake-model.ts";
import { newVisitor, open } from "../auth/visitor.ts";
import {
	chatgptCredential,
	chatgptRequests,
	releaseChatGPTTurn,
	replyToNextChatGPTTurn,
} from "./chatgpt.ts";
import {
	openCodeApis,
	openCodeAsked,
	openCodeConversations,
	openCodeRequests,
	openCodeTools,
	openCodeTurnHungUp,
	releaseOpenCodeTurn,
	replyToNextOpenCodeTurn,
} from "./opencode.ts";
import {
	addSpecialist,
	botPath,
	botStored,
	chooseDefault,
	connectKey,
	messages,
	owner,
	post,
	send,
	streamedReply,
} from "./owner.ts";
import {
	releaseWorkersAiTurn,
	replyToNextWorkersAiTurn,
	useIncluded,
	workersAiConversations,
	workersAiRequests,
} from "./workers-ai.ts";

const markerOf = (key: string) => key.slice("sk-oc-MARKER-".length);

const INSTRUCTIONS = /^You are Ditto, the owner's Chief of Staff\./;

const LONG_REPLY = Array.from(
	{ length: 240 },
	(_, index) => `Line ${index + 1} of the reconciliation plan, checked against the March ledger.\n`,
);

const spoken = (said: Said[] = []) => said.map(({ role, text }) => ({ role, text }));

async function switchPair(context: BrowserContext, workspaceId: string, botId: string, pair: Pair) {
	const switched = await context.request.put(`${botPath(workspaceId, botId)}/model`, {
		data: { override: pair },
	});
	expect(switched.status()).toBe(204);
}

describe("a turn on the default pair", () => {
	it("streams the reply in, from one upstream request carrying the account's key", async () => {
		const { context } = await owner();
		const page = await context.newPage();
		const key = await connectKey(context, "glm-5.3");
		await replyToNextOpenCodeTurn({ deltas: ["Here is ", "the weekly ", "update."] });

		await open(page, "/");
		await send(page, "Draft the weekly update.");

		await messages(page).getByText("Draft the weekly update.").waitFor();
		await messages(page).getByText("Here is the weekly update.").waitFor();
		await page.getByRole("button", { name: "Send" }).waitFor();
		await expect(openCodeRequests(key)).resolves.toEqual([
			{ key, model: "glm-5.3" },
			{ key, model: "glm-5.3" },
		]);
	});

	it("keeps no key in the Bot's storage or its answers", async () => {
		const { context, workspaceId, botId } = await owner();
		const page = await context.newPage();
		const key = await connectKey(context);
		const answers: Promise<string>[] = [];
		page.on("response", (response) => answers.push(response.text().catch(() => "")));

		await open(page, "/");
		await send(page, "Summarize my week.");
		await messages(page).getByText("pong").waitFor();
		await page.getByRole("button", { name: "Send" }).waitFor();
		answers.push(post(context, workspaceId, botId, "And next week?").then(({ body }) => body));

		const bodies = await Promise.all(answers);
		expect(bodies.some((body) => body.includes('"type":"delta"'))).toBe(true);
		for (const body of bodies) expect(body).not.toContain(markerOf(key));

		const atRest = JSON.stringify(await botStored(context, workspaceId, botId));
		const turns = Object.values(JSON.parse(atRest) as Record<string, unknown>);
		expect(turns).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					pair: { connectionId: "opencode", model: "deepseek-v4.1-flash" },
					message: "Summarize my week.",
					reply: "pong",
					status: "completed",
				}),
			]),
		);
		expect(atRest).not.toContain(markerOf(key));
		expect(await readFile(inject("stageLog"), "utf8")).not.toContain(markerOf(key));
	});
});

describe("what a turn sends on each route", () => {
	it("on the ChatGPT plan: the instructions as a developer item, none of the refused fields, and a long reply kept whole", async () => {
		const { context, workspaceId, botId } = await owner();
		const credential = await chatgptCredential();
		const imported = await context.request.post("/api/models/chatgpt", { data: { credential } });
		expect(imported.status()).toBe(204);
		await replyToNextChatGPTTurn({ deltas: LONG_REPLY });

		const long = await post(context, workspaceId, botId, "Draft the reconciliation plan.");
		expect(long.body).toContain('"status":"completed"');
		expect(streamedReply(long.body)).toBe(LONG_REPLY.join(""));
		const next = await post(context, workspaceId, botId, "Shorten it.");
		expect(streamedReply(next.body)).toBe("pong");

		const requests = await chatgptRequests(credential.access);
		expect(requests).toHaveLength(2);
		expect(spoken(requests[1]?.said)).toEqual([
			{ role: "developer", text: expect.stringMatching(INSTRUCTIONS) },
			{ role: "user", text: "Draft the reconciliation plan." },
			{ role: "assistant", text: LONG_REPLY.join("") },
			{ role: "user", text: "Shorten it." },
		]);
		for (const { fields } of requests) {
			for (const refused of [
				"temperature",
				"max_output_tokens",
				"previous_response_id",
				"prompt",
			]) {
				expect(fields).not.toContain(refused);
			}
		}
	});
});

describe("a tool on each connection", () => {
	const callsTheClock = { calls: [{ name: "current_time" }] };
	const told = (said: Said[] = []) => said.find(({ role }) => role === "tool")?.text;

	it.each(["deepseek-v4.1-flash", "gpt-6-luna"])("runs for %s on OpenCode", async (model) => {
		const { context, workspaceId, botId } = await owner();
		const key = await connectKey(context, model);
		const checked = (await openCodeRequests(key)).length;
		await replyToNextOpenCodeTurn(callsTheClock);
		await replyToNextOpenCodeTurn({ deltas: ["It is noon."] });

		const turn = await post(context, workspaceId, botId, "What time is it?");
		expect(streamedReply(turn.body)).toBe("It is noon.");
		expect((await openCodeTools(key))[checked]).toEqual(
			expect.arrayContaining(["open_page", "use_screen", "shell"]),
		);
		expect(told((await openCodeConversations(key)).at(-1))).toMatch(/^\d{4}-\d\d-\d\dT/);
	});

	it.each(CHATGPT_MODELS)("runs for %s on the ChatGPT plan", async (model) => {
		const { context, workspaceId, botId } = await owner();
		const credential = await chatgptCredential();
		const imported = await context.request.post("/api/models/chatgpt", { data: { credential } });
		expect(imported.status()).toBe(204);
		await chooseDefault(context, { connectionId: "chatgpt", model });
		await replyToNextChatGPTTurn(callsTheClock);
		await replyToNextChatGPTTurn({ deltas: ["It is noon."] });

		const turn = await post(context, workspaceId, botId, "What time is it?");
		expect(streamedReply(turn.body)).toBe("It is noon.");
		const requests = await chatgptRequests(credential.access);
		expect(requests).toHaveLength(2);
		expect(requests[0]?.tools).toEqual(
			expect.arrayContaining(["open_page", "use_screen", "shell"]),
		);
		expect(told(requests[1]?.said)).toMatch(/^\d{4}-\d\d-\d\dT/);
	});

	it("still runs on the ChatGPT plan after the bot used it on another model", async () => {
		const { context, workspaceId, botId } = await owner();
		await connectKey(context);
		await replyToNextOpenCodeTurn(callsTheClock);
		await replyToNextOpenCodeTurn({ deltas: ["It is noon."] });
		await post(context, workspaceId, botId, "What time is it?");
		const credential = await chatgptCredential();
		await context.request.post("/api/models/chatgpt", { data: { credential } });
		await chooseDefault(context, { connectionId: "chatgpt", model: "gpt-5.4" });

		await replyToNextChatGPTTurn({ deltas: ["Still noon."] });
		const next = await post(context, workspaceId, botId, "And now?");
		expect(streamedReply(next.body)).toBe("Still noon.");
	});
});

describe("overlapping turns with distinct grants", () => {
	it("sends each request with its own account's credential, on its own bot's pair", async () => {
		const alice = await owner();
		const bob = await owner();
		const carol = await owner();
		const aliceKey = await connectKey(alice.context, "glm-5.3");
		const researcher = await addSpecialist(alice.context, alice.workspaceId);
		await switchPair(alice.context, alice.workspaceId, researcher, {
			connectionId: "opencode",
			model: "gpt-6-luna",
		});
		await useIncluded(bob.context);
		const credential = await chatgptCredential();
		const imported = await carol.context.request.post("/api/models/chatgpt", {
			data: { credential },
		});
		expect(imported.status()).toBe(204);
		await chooseDefault(carol.context, { connectionId: "chatgpt", model: "gpt-5.5" });
		const checked = (await openCodeRequests(aliceKey)).length;

		await replyToNextOpenCodeTurn({ deltas: ["Ditto, for Alice."], hold: true });
		const fromDitto = post(alice.context, alice.workspaceId, alice.botId, "Ditto, from Alice");
		await expect.poll(async () => (await openCodeRequests(aliceKey)).length).toBe(checked + 1);
		await replyToNextOpenCodeTurn({ deltas: ["Researcher, for Alice."], hold: true });
		const fromResearcher = post(
			alice.context,
			alice.workspaceId,
			researcher,
			"Researcher, from Alice",
		);
		await expect.poll(async () => (await openCodeRequests(aliceKey)).length).toBe(checked + 2);
		await replyToNextWorkersAiTurn({ deltas: ["Ditto, for Bob."], hold: true });
		const fromBob = post(bob.context, bob.workspaceId, bob.botId, "Ditto, from Bob");
		await expect.poll(async () => (await workersAiRequests(bob.accountId)).length).toBe(1);
		await replyToNextChatGPTTurn({ deltas: ["Ditto, for Carol."], hold: true });
		const fromCarol = post(carol.context, carol.workspaceId, carol.botId, "Ditto, from Carol");
		await expect.poll(async () => (await chatgptRequests(credential.access)).length).toBe(1);

		await releaseChatGPTTurn(credential.access);
		await releaseWorkersAiTurn(bob.accountId);
		await releaseOpenCodeTurn(aliceKey);
		const turns = await Promise.all([fromDitto, fromResearcher, fromBob, fromCarol]);
		expect(turns.map((turn) => streamedReply(turn.body))).toEqual([
			"Ditto, for Alice.",
			"Researcher, for Alice.",
			"Ditto, for Bob.",
			"Ditto, for Carol.",
		]);

		expect((await openCodeRequests(aliceKey)).slice(checked)).toEqual([
			{ key: aliceKey, model: "glm-5.3" },
			{ key: aliceKey, model: "gpt-6-luna" },
		]);
		expect((await openCodeApis(aliceKey)).slice(checked)).toEqual([
			"chat-completions",
			"responses",
		]);
		expect((await openCodeAsked(aliceKey)).slice(checked)).toEqual([
			"Ditto, from Alice",
			"Researcher, from Alice",
		]);
		expect(await workersAiRequests(bob.accountId)).toEqual([
			expect.objectContaining({ metadata: { dittoAccount: bob.accountId }, authorization: false }),
		]);
		expect(spoken((await workersAiConversations(bob.accountId))[0]).at(-1)).toEqual({
			role: "user",
			text: "Ditto, from Bob",
		});
		await expect(workersAiRequests(alice.accountId)).resolves.toEqual([]);
		await expect(workersAiRequests(carol.accountId)).resolves.toEqual([]);
		const [carols] = await chatgptRequests(credential.access);
		expect(carols?.model).toBe("gpt-5.5");
		expect(spoken(carols?.said).at(-1)).toEqual({ role: "user", text: "Ditto, from Carol" });
		const elsewhere = await openCodeAsked();
		expect(elsewhere).not.toContain("Ditto, from Bob");
		expect(elsewhere).not.toContain("Ditto, from Carol");

		for (const { body } of turns) {
			expect(body).not.toContain(markerOf(aliceKey));
			expect(body).not.toContain(credential.access.slice("at-MARKER-".length));
		}
	});
});

describe("stopping a turn", () => {
	it("ends the stream and aborts the upstream request", async () => {
		const { context, workspaceId, botId } = await owner();
		const page = await context.newPage();
		const key = await connectKey(context);
		await replyToNextOpenCodeTurn({ deltas: ["Reading the notes now."], hold: true });

		await open(page, "/");
		await send(page, "Draft the weekly update.");
		await messages(page).getByText("Reading the notes now.").waitFor();
		await page.getByRole("button", { name: "Stop" }).click();

		await messages(page).getByText("Stopped", { exact: true }).waitFor();
		await page.getByRole("button", { name: "Send" }).waitFor();
		await expect.poll(() => openCodeTurnHungUp(key), { timeout: 10_000 }).toBe(true);
		const stored = await botStored(context, workspaceId, botId);
		const turns = Object.entries(stored).flatMap(([name, value]) =>
			name.startsWith("turn:") ? [value] : [],
		);
		expect(turns).toEqual([
			expect.objectContaining({ reply: "Reading the notes now.", status: "stopped" }),
		]);
	});
});

describe("another account", () => {
	it("cannot send to or stop this owner's bot", async () => {
		const alice = await owner();
		const bob = await owner();
		const aliceKey = await connectKey(alice.context);
		await connectKey(bob.context);
		const anonymous = await newVisitor();

		const attempts = [
			post(bob.context, alice.workspaceId, alice.botId, "Let me in"),
			post(bob.context, bob.workspaceId, alice.botId, "Let me in"),
			bob.context.request
				.post(`${botPath(alice.workspaceId, alice.botId)}/stop`)
				.then((response) => ({ status: response.status() })),
		];
		for (const { status } of await Promise.all(attempts)) expect(status).toBe(404);
		const signedOut = await post(anonymous.context, alice.workspaceId, alice.botId, "Let me in");
		expect(signedOut.status).toBe(401);

		await expect(openCodeRequests(aliceKey)).resolves.toHaveLength(1);
		await expect(botStored(alice.context, alice.workspaceId, alice.botId)).resolves.toEqual({});
	});
});
