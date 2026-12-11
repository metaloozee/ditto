import { readFile } from "node:fs/promises";

import type { BrowserContext } from "playwright";
import { describe, expect, inject, it } from "vite-plus/test";

import type { Pair } from "../../src/lib/model-access.ts";
import type { Said } from "../auth/fake-model.ts";
import { newVisitor, open } from "../auth/visitor.ts";
import {
	chatgptCredential,
	chatgptRequests,
	releaseChatGPTTurn,
	replyToNextChatGPTTurn,
} from "./chatgpt.ts";
import {
	clearOpenCodeFault,
	openCodeApis,
	openCodeAsked,
	openCodeConversations,
	openCodeRequests,
	openCodeTools,
	openCodeTurnHungUp,
	releaseOpenCodeTurn,
	replyToNextOpenCodeTurn,
	startOpenCodeOutage,
} from "./opencode.ts";
import {
	addSpecialist,
	botPath,
	botStored,
	chooseDefault,
	composer,
	connectKey,
	messages,
	owner,
	PHONE,
	post,
	PROBE,
	send,
	streamedReply,
} from "./owner.ts";
import {
	INCLUDED_PAIR,
	offerIncluded,
	releaseWorkersAiTurn,
	replyToNextWorkersAiTurn,
	useIncluded,
	workersAiConversations,
	workersAiRequests,
} from "./workers-ai.ts";

const markerOf = (key: string) => key.slice("sk-oc-MARKER-".length);

/** How every bot's instructions begin. */
const INSTRUCTIONS = /^You are Ditto, the owner's Chief of Staff\./;

/** A reply that streams in 240 pieces, about 17,000 characters. */
const LONG_REPLY = Array.from(
	{ length: 240 },
	(_, index) => `Line ${index + 1} of the reconciliation plan, checked against the March ledger.\n`,
);

/** The tools a bot offers the model on the included model. */
const BOT_TOOLS = [
	"current_time",
	"open_page",
	"use_screen",
	"shell",
	"fill_login",
	"ask_owner_to_sign_in",
	"publish_file",
	"history_search",
	"remember",
	"write_memory_file",
	"memory_search",
	"share_with_team",
];

/** Who said what in a request, without tool calls or images. */
const spoken = (said: Said[] = []) => said.map(({ role, text }) => ({ role, text }));

const UNDER_150 = "The owner wants updates under 150 words.";

/** Puts the bot on `pair` from its next turn, whatever the account's default. */
async function switchPair(context: BrowserContext, workspaceId: string, botId: string, pair: Pair) {
	const switched = await context.request.put(`${botPath(workspaceId, botId)}/model`, {
		data: { override: pair },
	});
	expect(switched.status()).toBe(204);
}

describe("a turn on the default pair", () => {
	it("streams the reply in, from one upstream request carrying the account's key", async () => {
		const { page, context } = await owner();
		const key = await connectKey(context, "glm-5.3");
		await replyToNextOpenCodeTurn({ deltas: ["Here is ", "the weekly ", "update."] });

		await open(page, "/");
		await send(page, "Draft the weekly update.");

		await messages(page).getByText("Draft the weekly update.").waitFor();
		await messages(page).getByText("Here is the weekly update.").waitFor();
		await page.getByRole("button", { name: "Send" }).waitFor();
		// The first request is the key check on connect; the turn adds exactly one.
		await expect(openCodeRequests(key)).resolves.toEqual([
			{ key, model: "glm-5.3" },
			{ key, model: "glm-5.3" },
		]);
	});

	it("keeps no key in the Bot's storage or its answers", async () => {
		const { page, context, workspaceId, botId } = await owner();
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

	it("holds the key in memory only while its turn runs", async () => {
		const { context, workspaceId, botId } = await owner();
		const key = await connectKey(context);
		const held = async () => {
			const response = await context.request.get(
				`${botPath(workspaceId, botId)}/__test/credentials`,
			);
			expect(response.status()).toBe(200);
			return (await response.json()) as string[];
		};
		await replyToNextOpenCodeTurn({ deltas: ["Working on it."], hold: true });

		const streaming = post(context, workspaceId, botId, "Draft the weekly update.");
		await expect.poll(held).toContain("opencode");
		await releaseOpenCodeTurn(key);
		expect((await streaming).body).toContain('"status":"completed"');

		await expect(held()).resolves.not.toContain("opencode");
	});

	it("uses each account's own key", async () => {
		const alice = await owner();
		const bob = await owner();
		const aliceKey = await connectKey(alice.context, "glm-5.3");
		const bobKey = await connectKey(bob.context, "glm-5.3-flash");

		const [fromAlice, fromBob] = await Promise.all([
			post(alice.context, alice.workspaceId, alice.botId, "Hello from Alice"),
			post(bob.context, bob.workspaceId, bob.botId, "Hello from Bob"),
		]);
		expect(fromAlice.status).toBe(200);
		expect(fromBob.status).toBe(200);

		await expect(openCodeRequests(aliceKey)).resolves.toEqual([
			{ key: aliceKey, model: "glm-5.3" },
			{ key: aliceKey, model: "glm-5.3" },
		]);
		await expect(openCodeRequests(bobKey)).resolves.toEqual([
			{ key: bobKey, model: "glm-5.3-flash" },
			{ key: bobKey, model: "glm-5.3-flash" },
		]);
	});
});

describe("each API Pi catalogues an OpenCode model under", () => {
	it.each([
		["deepseek-v4.1-flash", "chat-completions"],
		["gpt-6-luna", "responses"],
	])("checks the key, runs a turn and probes %s on %s", async (model, api) => {
		const { context, workspaceId, botId } = await owner();
		const key = await connectKey(context, model);
		await replyToNextOpenCodeTurn({ deltas: ["Here is ", "the update."] });

		const turn = await post(context, workspaceId, botId, "Draft the update.");
		expect(streamedReply(turn.body)).toBe("Here is the update.");
		expect(turn.body).toContain('"status":"completed"');

		await startOpenCodeOutage(key);
		const interrupted = await post(context, workspaceId, botId, "And the next one?");
		expect(interrupted.body).toContain('"status":"interrupted"');
		await clearOpenCodeFault(key);
		const checked = await context.request.post("/api/models/opencode/check");
		expect(await checked.json()).toEqual({ state: "Connected" });

		const asked = await openCodeAsked(key);
		expect(asked.slice(0, 3)).toEqual([PROBE, "Draft the update.", "And the next one?"]);
		expect(asked.filter((each) => each === PROBE).length).toBeGreaterThanOrEqual(2);
		const apis = await openCodeApis(key);
		expect(apis).toEqual(apis.map(() => api));
		const requests = await openCodeRequests(key);
		expect(requests).toEqual(requests.map(() => ({ key, model })));
	});
});

describe("what a turn sends on each route", () => {
	it("on the included model: the instructions, the bot's tools, a call with arguments, its result then another call, and a long reply", async () => {
		const { context, accountId, workspaceId, botId } = await owner();
		await useIncluded(context);
		const before = (await workersAiRequests(accountId)).length;
		await replyToNextWorkersAiTurn({
			calls: [{ name: "history_search", arguments: { query: "PLAT-482" }, id: "call_find" }],
		});
		await replyToNextWorkersAiTurn({ calls: [{ name: "current_time", id: "call_time" }] });
		await replyToNextWorkersAiTurn({ deltas: LONG_REPLY });

		const turn = await post(context, workspaceId, botId, "Where are we on PLAT-482?");
		expect(turn.body).toContain('"status":"completed"');
		expect(streamedReply(turn.body)).toBe(LONG_REPLY.join(""));

		const requests = (await workersAiRequests(accountId)).slice(before);
		expect(requests).toHaveLength(3);
		for (const request of requests)
			expect(request.tools).toEqual(expect.arrayContaining(BOT_TOOLS));
		const [first = [], second = [], third = []] = (await workersAiConversations(accountId)).slice(
			before,
		);
		expect(spoken(first)).toEqual([
			{ role: "system", text: expect.stringMatching(INSTRUCTIONS) },
			{ role: "user", text: "Where are we on PLAT-482?" },
		]);
		// The call went out with its arguments, and its result came back before the next call.
		expect(second.flatMap((said) => said.calls ?? [])).toEqual([
			{ id: "call_find", name: "history_search", arguments: { query: "PLAT-482" } },
		]);
		expect(second.at(-1)).toMatchObject({ role: "tool", answers: "call_find" });
		expect(third.flatMap((said) => said.calls ?? []).map((call) => call.id)).toEqual([
			"call_find",
			"call_time",
		]);
		expect(third.filter((said) => said.role === "tool").map((said) => said.answers)).toEqual([
			"call_find",
			"call_time",
		]);
	});

	it.each([
		["deepseek-v4.1-flash", "chat-completions", "system"],
		["gpt-6-luna", "responses", "developer"],
	])(
		"on OpenCode %s over %s: the instructions as a %s message, no tools, and a long reply kept whole",
		async (model, api, role) => {
			const { context, workspaceId, botId } = await owner();
			const key = await connectKey(context, model);
			const before = (await openCodeConversations(key)).length;
			await replyToNextOpenCodeTurn({ deltas: LONG_REPLY });

			const long = await post(context, workspaceId, botId, "Draft the reconciliation plan.");
			expect(long.body).toContain('"status":"completed"');
			expect(streamedReply(long.body)).toBe(LONG_REPLY.join(""));
			const next = await post(context, workspaceId, botId, "Shorten it.");
			expect(streamedReply(next.body)).toBe("pong");

			const [, asked] = (await openCodeConversations(key)).slice(before);
			expect(spoken(asked)).toEqual([
				{ role, text: expect.stringMatching(INSTRUCTIONS) },
				{ role: "user", text: "Draft the reconciliation plan." },
				{ role: "assistant", text: LONG_REPLY.join("") },
				{ role: "user", text: "Shorten it." },
			]);
			expect((await openCodeTools(key)).slice(before)).toEqual([[], []]);
			expect((await openCodeApis(key)).slice(before)).toEqual([api, api]);
		},
	);

	it("on the ChatGPT plan: the instructions as a developer item, no tools, none of the refused fields, and a long reply kept whole", async () => {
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
				"tools",
				"temperature",
				"max_output_tokens",
				"previous_response_id",
				"prompt",
			]) {
				expect(fields).not.toContain(refused);
			}
		}
	});

	it("on the ChatGPT plan: memory saved mid-conversation goes out as a later developer item, never a system one", async () => {
		const { context, workspaceId, botId } = await owner();
		const credential = await chatgptCredential();
		const imported = await context.request.post("/api/models/chatgpt", { data: { credential } });
		expect(imported.status()).toBe(204);
		await offerIncluded(context, true);
		expect(streamedReply((await post(context, workspaceId, botId, "Good morning.")).body)).toBe(
			"pong",
		);

		// Saving is a tool call, which the bot makes on the included model.
		await switchPair(context, workspaceId, botId, INCLUDED_PAIR);
		await replyToNextWorkersAiTurn({
			calls: [{ name: "remember", arguments: { text: UNDER_150 } }],
		});
		await replyToNextWorkersAiTurn({ deltas: ["Noted."] });
		const saved = await post(context, workspaceId, botId, "Keep my updates under 150 words.");
		expect(streamedReply(saved.body)).toBe("Noted.");

		await switchPair(context, workspaceId, botId, {
			connectionId: "chatgpt",
			model: "gpt-5.6-luna",
		});
		const after = await post(context, workspaceId, botId, "Draft today's update.");
		expect(after.body).toContain('"status":"completed"');

		const asked = (await chatgptRequests(credential.access)).at(-1);
		expect(asked?.roles).not.toContain("system");
		expect(asked?.said[0]).toMatchObject({
			role: "developer",
			text: expect.stringMatching(INSTRUCTIONS),
		});
		const memory = asked?.said.findIndex(
			(said) => said.role === "developer" && said.text.includes(UNDER_150),
		);
		expect(memory).toBeGreaterThan(0);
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

		// Each turn is held mid-reply before the next one starts, so all four are in flight at once.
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

		// Alice's key carried both of her bots' turns, each on its own pair and endpoint.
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
		// Bob's turn was billed to Bob alone, with no key of anyone's.
		expect(await workersAiRequests(bob.accountId)).toEqual([
			expect.objectContaining({ metadata: { dittoAccount: bob.accountId }, authorization: false }),
		]);
		expect(spoken((await workersAiConversations(bob.accountId))[0]).at(-1)).toEqual({
			role: "user",
			text: "Ditto, from Bob",
		});
		await expect(workersAiRequests(alice.accountId)).resolves.toEqual([]);
		await expect(workersAiRequests(carol.accountId)).resolves.toEqual([]);
		// Carol's token carried her turn alone, on her pair.
		const [carols] = await chatgptRequests(credential.access);
		expect(carols?.model).toBe("gpt-5.5");
		expect(spoken(carols?.said).at(-1)).toEqual({ role: "user", text: "Ditto, from Carol" });
		const elsewhere = await openCodeAsked();
		expect(elsewhere).not.toContain("Ditto, from Bob");
		expect(elsewhere).not.toContain("Ditto, from Carol");

		// No credential reached what the owners were sent.
		for (const { body } of turns) {
			expect(body).not.toContain(markerOf(aliceKey));
			expect(body).not.toContain(credential.access.slice("at-MARKER-".length));
		}
	});
});

describe("without a usable connection", () => {
	it("disables the composer, refuses a direct request and never reaches the upstream", async () => {
		const { page, context, workspaceId, botId } = await owner(PHONE);
		// No key exists yet, so only this test's own words could mark a request it caused.
		const message = `Anyone there? ${crypto.randomUUID()}`;

		await open(page, "/");
		await expect(composer(page).getAttribute("placeholder")).resolves.toBe(
			"Connect a model in Settings to message Ditto",
		);
		await expect(composer(page).isDisabled()).resolves.toBe(true);
		await expect(page.getByRole("button", { name: "Send" }).isDisabled()).resolves.toBe(true);

		const refused = await post(context, workspaceId, botId, message);
		expect(refused.status).toBe(409);
		expect(JSON.parse(refused.body)).toEqual({ error: "Connect a model in Settings first" });
		await expect(botStored(context, workspaceId, botId)).resolves.toEqual({});
		await expect(openCodeAsked()).resolves.not.toContain(message);

		// Once a key is connected, the same phone gets a working composer.
		await connectKey(context);
		await open(page, "/");
		await expect(composer(page).getAttribute("placeholder")).resolves.toBe("Message Ditto");
		await send(page, "Now?");
		await messages(page).getByText("pong").waitFor();
	});
});

describe("stopping a turn", () => {
	it("ends the stream and aborts the upstream request", async () => {
		const { page, context, workspaceId, botId } = await owner();
		const key = await connectKey(context);
		await replyToNextOpenCodeTurn({ deltas: ["Reading the notes now."], hold: true });

		await open(page, "/");
		await send(page, "Draft the weekly update.");
		await messages(page).getByText("Reading the notes now.").waitFor();
		await page.getByRole("button", { name: "Stop" }).click();

		await messages(page).getByText("Stopped", { exact: true }).waitFor();
		await page.getByRole("button", { name: "Send" }).waitFor();
		await expect.poll(() => openCodeTurnHungUp(key), { timeout: 10_000 }).toBe(true);
		const turns = Object.values(await botStored(context, workspaceId, botId));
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
			// Bob's own workspace, naming Alice's bot.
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
