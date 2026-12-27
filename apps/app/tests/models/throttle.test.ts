import type { Page } from "playwright";
import { describe, expect, it, onTestFinished } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import { OPERATOR_KEY } from "../auth/setup.ts";
import { open } from "../auth/visitor.ts";
import { addressAsked, at, computer, start, stop } from "./computer.ts";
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
	addSpecialist,
	botPath,
	botStored,
	chooseDefault,
	composer,
	connectKey,
	connections,
	disconnectOpenCode,
	evictBot,
	failNext,
	failNextOfCredentials,
	messages,
	modelAccess,
	openCodeId,
	openCodePair,
	owner,
	post,
	PROBE,
	replaceKey,
	send,
	stored as credentialsStored,
	view,
	windowed,
	writeCredentialsStored,
} from "./owner.ts";
import { LARGE, SMALL } from "./provider.ts";
import {
	deploymentSpending,
	failNextWorkersAiRequest,
	includedMonth,
	limitDeployment,
	limitIncluded,
	offerIncluded,
	replyToNextTurnOf,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
	workersAiRequests,
} from "./workers-ai.ts";

const turnsIn = (stored: Record<string, unknown>) =>
	Object.entries(stored).flatMap(([name, value]) => (name.startsWith("turn:") ? [value] : []));

const turnsAsked = async (key: string) =>
	(await openCodeAsked(key)).filter((asked) => asked !== PROBE);

describe("an interrupted turn and its queue", () => {
	it("survive the Bot object's eviction, then resume when the limit lifts", async () => {
		const { context, workspaceId, botId } = await owner();
		const page = await context.newPage();
		const key = await connectKey(context);
		await replyToNextOpenCodeTurn({ deltas: ["Half done."], limited: true });

		const interrupted = await post(context, workspaceId, botId, "Write the brief.");
		expect(interrupted.status).toBe(200);
		expect(interrupted.body).toContain('"status":"interrupted"');
		const queued = await post(context, workspaceId, botId, "Then the summary.");
		expect(queued.status).toBe(202);

		const evicted = await context.request.post(`${botPath(workspaceId, botId)}/__test/evict`);
		expect(evicted.status()).toBe(204);
		const stored = await botStored(context, workspaceId, botId);
		const [turn] = turnsIn(stored) as { id: string }[];
		expect(turn).toMatchObject({
			pair: await openCodePair(context),
			message: "Write the brief.",
			reply: "Half done.",
			status: "interrupted",
			interruption: "Throttled",
		});
		expect(stored.unfinished).toBe(turn?.id);
		expect(stored.queue).toEqual([expect.objectContaining({ message: "Then the summary." })]);

		await open(page, "/");
		await messages(page).getByText("Half done.").waitFor();
		await messages(page).getByText("Limit reached", { exact: true }).waitFor();
		await messages(page).getByText("Queued", { exact: true }).waitFor();

		await replyToNextOpenCodeTurn({ deltas: [" All done."] });
		await replyToNextOpenCodeTurn({ deltas: ["Summary ready."] });
		await clearOpenCodeFault(key);
		await expect
			.poll(
				async () => {
					const after = await botStored(context, workspaceId, botId);
					return turnsIn(after)
						.map((each) => (each as { reply: string }).reply)
						.sort();
				},
				{ timeout: 20_000 },
			)
			.toEqual(["Half done. All done.", "Summary ready."]);
		const after = await botStored(context, workspaceId, botId);
		expect(after.unfinished).toBeUndefined();
		expect(after.queue).toEqual([]);
		await expect(turnsAsked(key)).resolves.toEqual([
			"Write the brief.",
			"Write the brief.",
			"Then the summary.",
		]);
		await messages(page).getByText("Summary ready.").waitFor();
	}, 60_000);
});

async function framesArriveTogether(page: Page) {
	await page.addInitScript(() => {
		let holding = false;
		const held: (() => void)[] = [];
		window.addEventListener("test:hold-frames", () => {
			holding = true;
		});
		window.addEventListener("test:deliver-frames", () => {
			holding = false;
			for (const deliver of held.splice(0)) deliver();
		});
		window.WebSocket = class extends WebSocket {
			constructor(url: string | URL, protocols?: string | string[]) {
				super(url, protocols);
				this.addEventListener("message", (event) => {
					if (!holding) return;
					event.stopImmediatePropagation();
					held.push(() => this.dispatchEvent(new MessageEvent("message", { data: event.data })));
				});
			}
		};
	});
	const tell = async (name: string) =>
		page.evaluate((type) => void window.dispatchEvent(new Event(type)), name);
	return {
		hold: async () => tell("test:hold-frames"),
		deliver: async () => tell("test:deliver-frames"),
	};
}

describe("an owner whose only model stops answering", () => {
	it("can write again once it answers, whatever an older read says after that", async () => {
		const { context } = await owner();
		const key = await connectKey(context);
		const page = await context.newPage();
		await open(page, "/");
		await failOpenCode(key, { status: 503 });
		const saysUnavailable = async (response: { url(): string; text(): Promise<string> }) =>
			response.url().endsWith("/api/models") && (await response.text()).includes("Unavailable");
		const shownUnavailable = page.waitForResponse(saysUnavailable);
		await send(page, "Write the brief.");
		await messages(page).getByText("OpenCode isn’t responding. Ditto keeps checking.").waitFor();
		await shownUnavailable;

		let answerOlderRead = () => {};
		const released = new Promise<void>((resolve) => {
			answerOlderRead = resolve;
		});
		await new Promise<void>((held) => {
			void page.route(
				"**/api/models",
				async (route) => {
					const response = await route.fetch();
					held();
					await released;
					await route.fulfill({ response });
				},
				{ times: 1 },
			);
		});

		await replyToNextOpenCodeTurn({ deltas: ["All done."] });
		await clearOpenCodeFault(key);
		await messages(page).getByText("All done.").waitFor({ timeout: 20_000 });
		await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "hidden" });
		await expect.poll(async () => composer(page).isEnabled(), { timeout: 5_000 }).toBe(true);

		const olderAnswer = page.waitForResponse(saysUnavailable);
		answerOlderRead();
		await olderAnswer;
		await page.waitForTimeout(500);
		expect(await composer(page).isEnabled()).toBe(true);
	}, 60_000);

	it("can write again when the turn and the queue behind it catch up in one go", async () => {
		const { context } = await owner();
		const key = await connectKey(context);
		const page = await context.newPage();
		const frames = await framesArriveTogether(page);
		const caughtUp = new Promise<void>((resolve) => {
			page.on("websocket", (socket) =>
				socket.on("framereceived", ({ payload }) => {
					const isLast =
						payload.includes('"status":"completed"') && payload.includes("Summary ready.");
					if (isLast) resolve();
				}),
			);
		});
		await open(page, "/");
		await failOpenCode(key, { status: 503 });
		const outage = page.waitForResponse(
			async (response) =>
				response.url().endsWith("/api/models") && (await response.text()).includes("Unavailable"),
		);
		await send(page, "Write the brief.");
		const body = await (await outage).text();
		await send(page, "Then the summary.");
		await messages(page).getByText("Queued", { exact: true }).waitFor();

		await page.route("**/api/models", async (route) =>
			route.fulfill({ contentType: "application/json", body }),
		);
		await frames.hold();
		await replyToNextOpenCodeTurn({ deltas: ["All done."] });
		await replyToNextOpenCodeTurn({ deltas: ["Summary ready."] });
		await clearOpenCodeFault(key);
		await caughtUp;
		await page.unroute("**/api/models");
		await frames.deliver();

		await messages(page).getByText("Summary ready.").waitFor();
		await page.getByRole("button", { name: "Stop", exact: true }).waitFor({ state: "hidden" });
		await expect.poll(async () => composer(page).isEnabled(), { timeout: 5_000 }).toBe(true);
	}, 60_000);
});

describe("a turn whose connection fault can't be recorded in full", () => {
	it.each([
		{ alarms: 1, grants: 0 },
		{ alarms: 4, grants: 0 },
		{ alarms: 2, grants: 1 },
	])(
		"shows as interrupted, then carries on, when $alarms alarm writes and $grants grants fail",
		async ({ alarms, grants }) => {
			const { context, workspaceId, botId } = await owner();
			const key = await connectKey(context);
			const page = await context.newPage();
			await open(page, "/");
			const watching = await context.newPage();
			await open(watching, "/");
			await replyToNextOpenCodeTurn({ deltas: ["Half done."], limited: true });
			await failNextOfCredentials(context, { alarms });
			await send(page, "Write the brief.");

			for (const each of [page, watching]) {
				await messages(each).getByText("Half done.").waitFor();
				await messages(each)
					.getByText("Limit reached", { exact: true })
					.waitFor({ timeout: 4_000 });
			}

			await failNext(context, workspaceId, botId, { grants });
			await replyToNextOpenCodeTurn({ deltas: [" All done."] });
			await clearOpenCodeFault(key);
			for (const each of [page, watching]) {
				await messages(each).getByText("Half done. All done.").waitFor({ timeout: 20_000 });
			}
			await expect(turnsAsked(key)).resolves.toEqual(["Write the brief.", "Write the brief."]);
		},
		60_000,
	);
});

describe("a turn whose connection fault isn't saved at all", () => {
	it.each([
		{ fault: { status: 401 }, trouble: { trouble: "ReconnectNeeded" } },
		{
			fault: { status: 429, retryAfter: 600 },
			trouble: { trouble: "Throttled", resetsAt: expect.any(String) },
		},
	])(
		"isn't sent again before the fault of its $fault.status is",
		async ({ fault, trouble }) => {
			const { context, workspaceId, botId } = await owner();
			const key = await connectKey(context);
			await failNextOpenCodeRequest(key, fault);
			await failNextOfCredentials(context, { records: 2 });
			const { body } = await post(context, workspaceId, botId, "Write the brief.");
			expect(body).toContain('"status":"interrupted"');
			await evictBot(context, workspaceId, botId);

			await expect
				.poll(async () => view(context), { timeout: 20_000 })
				.toMatchObject({ connections: [trouble] });
			await expect(turnsAsked(key)).resolves.toEqual(["Write the brief."]);
		},
		60_000,
	);

	it("carries on with a key connected since, which that fault says nothing of", async () => {
		const { context, workspaceId, botId } = await owner();
		await failNextOpenCodeRequest(await connectKey(context), { status: 401 });
		await failNextOfCredentials(context, { records: 1 });
		await post(context, workspaceId, botId, "Write the brief.");

		const key = await replaceKey(context);
		await replyToNextOpenCodeTurn({ deltas: ["All done."] });
		await expect
			.poll(async () => turnsIn(await botStored(context, workspaceId, botId)), { timeout: 20_000 })
			.toMatchObject([{ status: "completed", reply: "All done." }]);
		await expect(turnsAsked(key)).resolves.toEqual(["Write the brief."]);
	}, 60_000);
});

describe("a turn that meets a limit after its connection was removed", () => {
	it("ends, and leaves no fault behind to check", async () => {
		const { context, workspaceId, botId } = await owner();
		const key = await connectKey(context);
		await replyToNextOpenCodeTurn({ deltas: ["Half done."], limited: true, hold: true });
		const answered = post(context, workspaceId, botId, "Write the brief.");
		await expect.poll(async () => turnsAsked(key)).toEqual(["Write the brief."]);

		await disconnectOpenCode(context);
		await releaseOpenCodeTurn(key);
		await answered;
		await expect
			.poll(async () => turnsIn(await botStored(context, workspaceId, botId)), { timeout: 20_000 })
			.toMatchObject([
				{
					reply: "Half done.",
					status: "failed",
					problem:
						"This reply stopped because its model connection was removed. Choose a model and ask again.",
				},
			]);
		expect(await credentialsStored(context)).not.toContain("fault:");
	}, 60_000);
});

describe("a connection out of credit", () => {
	it.each([
		{ kind: "openrouter", name: "OpenRouter", model: "z-ai/glm-5.3", fault: { status: 402 } },
		{
			kind: "openai",
			name: "OpenAI",
			model: "gpt-6.2-sol",
			fault: { status: 429, body: { error: { code: "credit_balance_exhausted" } } },
		},
	])(
		"asks for credit at $name, never for another key, and its reply carries on after",
		async ({ kind, name, model, fault }) => {
			const { context } = await owner();
			const key = await openCodeKey();
			const connect = () =>
				context.request.post("/api/models", {
					data: { kind, url: "", key, models: windowed([model]) },
				});
			await failNextOpenCodeRequest(key, fault);
			await expect((await connect()).json()).resolves.toEqual({ failure: "OutOfCredit" });
			expect((await connect()).status()).toBe(201);
			await failOpenCode(key, fault);

			const page = await context.newPage();
			await open(page, "/");
			await send(page, "Write the brief.");
			const advice = `Add credit at ${name}. Your key still works, and paused replies carry on.`;
			await messages(page).getByText(advice).waitFor();
			await messages(page).getByText("Out of credit", { exact: true }).waitFor();
			const [connection] = await connections(context);
			const checked = await context.request.post(`/api/models/${connection?.id}/check`);
			await expect(checked.json()).resolves.toEqual({ state: "OutOfCredit" });
			const settings = await context.newPage();
			await open(settings, "/settings?section=models");
			await modelAccess(settings).getByText(advice).waitFor();
			expect(await modelAccess(settings).getByRole("button", { name: "Reconnect" }).count()).toBe(
				0,
			);

			await replyToNextOpenCodeTurn({ deltas: ["All done."] });
			await clearOpenCodeFault(key);
			await messages(page).getByText("All done.").waitFor({ timeout: 20_000 });
		},
		60_000,
	);
});

describe("a recorded fault the bot reports again", () => {
	async function reportedTwice(fault: { status: number; retryAfter?: number }) {
		const signedIn = await owner();
		const { context, workspaceId, botId } = signedIn;
		const key = await connectKey(context);
		await failNextOpenCodeRequest(key, fault);
		await failNextOfCredentials(context, { answers: 1 });
		await post(context, workspaceId, botId, "Write the brief.");
		expect(await botStored(context, workspaceId, botId)).toHaveProperty("unrecorded");
		const connectionId = await openCodeId(context);
		const check = async () => {
			const checked = await context.request.post(`/api/models/${connectionId}/check`);
			return ((await checked.json()) as { state: string }).state;
		};
		return { ...signedIn, key, check };
	}

	it("never replaces what a check found since", async () => {
		const { context, workspaceId, botId, key, check } = await reportedTwice({ status: 503 });
		await failNextOpenCodeRequest(key, { status: 401 });
		await expect(check()).resolves.toBe("ReconnectNeeded");

		await expect
			.poll(async () => botStored(context, workspaceId, botId), { timeout: 15_000 })
			.not.toHaveProperty("unrecorded");
		await expect(view(context)).resolves.toMatchObject({
			connections: [{ trouble: "ReconnectNeeded" }],
		});
		await expect(turnsAsked(key)).resolves.toEqual(["Write the brief."]);
	}, 60_000);

	it("never brings back a limit that lifted since", async () => {
		const { context, workspaceId, botId, check } = await reportedTwice({
			status: 429,
			retryAfter: 600,
		});
		await replyToNextOpenCodeTurn({ deltas: ["All done."] });
		await expect(check()).resolves.toBe("Connected");

		await expect
			.poll(async () => turnsIn(await botStored(context, workspaceId, botId)), { timeout: 15_000 })
			.toMatchObject([{ status: "completed", reply: "All done." }]);
	}, 60_000);
});

describe("a paused turn whose answer comes while its model is limited", () => {
	it.each([
		{ alarms: 8, grants: 0 },
		{ alarms: 0, grants: 3 },
	])(
		"still carries on when $alarms alarm writes and $grants grants fail",
		async (failing) => {
			const { context, accountId, workspaceId, botId } = await owner();
			onTestFinished(async () => {
				await stop(context, workspaceId);
				await retireWorkersAiAccount(accountId);
			});
			await scopeWorkersAiAccount(accountId);
			await useIncluded(context);
			const host = "news.ycombinator.com";
			await computer(context, workspaceId, [{ host, kind: "navigation" }]);
			await start(context, workspaceId);
			const writer = await addSpecialist(context, workspaceId, "Writer");
			const turnOf = async (bot: string) =>
				(turnsIn(await botStored(context, workspaceId, bot)) as Turn[])[0];

			await replyToNextTurnOf(
				"Ditto",
				{
					deltas: ["On it."],
					calls: [{ name: "open_page", arguments: { url: `https://${host}/` }, id: "call_open" }],
				},
				accountId,
			);
			await post(context, workspaceId, botId, "Read the front page.");
			const paused = await turnOf(botId);
			expect(paused?.status).toBe("paused");

			for (let limited = 0; limited < 4; limited += 1) {
				await failNextWorkersAiRequest({ status: 429, account: accountId });
			}
			await replyToNextTurnOf("Writer", { deltas: ["Drafted."] }, accountId);
			await post(context, workspaceId, writer, "Draft the summary.");
			expect((await turnOf(writer))?.status).toBe("interrupted");

			await failNextOfCredentials(context, { alarms: failing.alarms });
			await failNext(context, workspaceId, botId, { grants: failing.grants });
			await replyToNextTurnOf("Ditto", { deltas: ["Front page read."] }, accountId);
			const url = await addressAsked(context, workspaceId, { task: paused?.id ?? "", host });
			const answered = await context.request.post(
				at(workspaceId, `/site-requests/${paused?.id}/${host}`),
				{ data: { kind: "site", url } },
			);
			expect(answered.status(), await answered.text()).toBe(200);
			await expect
				.poll(async () => turnOf(botId), { timeout: 45_000 })
				.toMatchObject({ status: "completed", reply: "On it.Front page read." });
		},
		90_000,
	);
});

describe("an included model that stops answering", () => {
	it("leaves the operator's other models to the bots that use them", async () => {
		const { context, workspaceId, botId } = await owner();
		onTestFinished(() => clearOpenCodeFault(OPERATOR_KEY));
		await offerIncluded(context, [LARGE, SMALL]);
		await chooseDefault(context, { connectionId: "included", model: LARGE });
		await failOpenCode(OPERATOR_KEY, { status: 503 });
		const stopped = await post(context, workspaceId, botId, "Write the brief.");
		expect(stopped.body).toContain('"status":"interrupted"');

		const writer = await addSpecialist(context, workspaceId, "Writer");
		const chosen = await context.request.put(`${botPath(workspaceId, writer)}/model`, {
			data: { override: { connectionId: "included", model: SMALL } },
		});
		expect(chosen.status()).toBe(204);
		await clearOpenCodeFault(OPERATOR_KEY);
		const answered = await post(context, workspaceId, writer, "Draft the summary.");
		expect(answered.body).toContain('"status":"completed"');
		await expect
			.poll(async () => turnsIn(await botStored(context, workspaceId, botId)), { timeout: 20_000 })
			.toMatchObject([{ status: "completed" }]);
	}, 60_000);

	it("isn't checked while the account is at its spending limit, then carries on", async () => {
		const { context, accountId, workspaceId, botId } = await owner();
		onTestFinished(() => retireWorkersAiAccount(accountId));
		await scopeWorkersAiAccount(accountId);
		await useIncluded(context);
		for (let failed = 0; failed < 3; failed += 1) {
			await failNextWorkersAiRequest({ status: 503, account: accountId });
		}
		const stopped = await post(context, workspaceId, botId, "Write the brief.");
		expect(stopped.body).toContain('"status":"interrupted"');
		await limitIncluded(context, 0);
		const writer = await addSpecialist(context, workspaceId, "Writer");
		await post(context, workspaceId, writer, "Draft the summary.");
		await expect(includedMonth(context)).resolves.toMatchObject({ reached: "account" });
		const before = (await workersAiRequests(accountId)).length;
		expect((await context.request.post("/api/models/included/check")).status()).toBe(200);
		await new Promise((passed) => setTimeout(passed, 9_000));
		expect((await workersAiRequests(accountId)).length).toBe(before);

		await limitIncluded(context, null);
		await replyToNextTurnOf("Writer", { deltas: ["Drafted."] }, accountId);
		await expect
			.poll(
				async () => {
					await context.request.post("/api/models/included/check");
					const bots = [botId, writer].map((bot) => botStored(context, workspaceId, bot));
					return (await Promise.all(bots)).flatMap(turnsIn).map((turn) => (turn as Turn).status);
				},
				{ timeout: 30_000 },
			)
			.toEqual(["completed", "completed"]);
	}, 90_000);

	it("waits when the deployment's spending can't be counted, sends nothing meanwhile, then carries on", async () => {
		const { context, accountId, workspaceId, botId } = await owner();
		onTestFinished(() => retireWorkersAiAccount(accountId));
		onTestFinished(() => limitDeployment(context, null));
		await scopeWorkersAiAccount(accountId);
		await useIncluded(context);
		const before = await deploymentSpending(context);
		await limitDeployment(context, before + 10_000_000);
		await replyToNextTurnOf("Ditto", { deltas: ["All done."] }, accountId);
		await failNextOfCredentials(context, { alarms: 1 });
		const stopped = await post(context, workspaceId, botId, "Write the brief.");
		expect(stopped.body).toContain('"status":"interrupted"');
		await expect
			.poll(async () => turnsIn(await botStored(context, workspaceId, botId)), { timeout: 20_000 })
			.toMatchObject([{ status: "completed", reply: "All done." }]);
		await expect
			.poll(async () => {
				const { used } = await includedMonth(context);
				return (await deploymentSpending(context)) - before - used;
			})
			.toBe(0);
	}, 60_000);

	it("still wakes the bots it had stopped before faults were kept for each model", async () => {
		const { context, accountId, workspaceId, botId } = await owner();
		onTestFinished(() => retireWorkersAiAccount(accountId));
		await scopeWorkersAiAccount(accountId);
		await useIncluded(context);
		await failNextWorkersAiRequest({ status: 429, account: accountId });
		await replyToNextTurnOf("Ditto", { deltas: ["All done."] }, accountId);
		await failNextOfCredentials(context, { records: 4 });
		await post(context, workspaceId, botId, "Write the brief.");
		await writeCredentialsStored(context, {
			"fault:included": {
				state: "Throttled",
				accountId,
				model: "DeepSeek V4.1 Flash",
				attempt: 0,
				probeAt: 0,
				bots: [botId],
			},
		});
		expect(await credentialsStored(context)).not.toContain('"fault:included"');
		expect((await context.request.post("/api/models/included/check")).status()).toBe(200);
		await expect
			.poll(async () => turnsIn(await botStored(context, workspaceId, botId)), { timeout: 20_000 })
			.toMatchObject([{ status: "completed", reply: "All done." }]);
	}, 60_000);
});
