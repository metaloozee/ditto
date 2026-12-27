import { readFile } from "node:fs/promises";

import type { BrowserContext } from "playwright";
import { describe, expect, inject, it, onTestFinished } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import { OPERATOR_KEY } from "../auth/setup.ts";
import { open } from "../auth/visitor.ts";
import {
	clearOpenCodeFault,
	failNextOpenCodeRequest,
	failOpenCode,
	openCodeRequests,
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
	disconnectOpenCode,
	messages,
	modelAccess,
	openCodeId,
	owner,
	post,
	send,
	stored,
	streamedReply,
	view as modelAccessView,
	writeBotStored,
	writeCredentialsStored,
} from "./owner.ts";
import { LARGE, requestsWith, SMALL } from "./provider.ts";
import {
	expectEveryRequestCounted,
	failNextWorkersAiRequest,
	INCLUDED_PAIR,
	includedMonth,
	limitIncluded,
	offerIncluded,
	releaseWorkersAiTurn,
	replyToNextWorkersAiTurn,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
	workersAiRequests,
} from "./workers-ai.ts";

const DEEPSEEK = "@cf/deepseek-ai/deepseek-v4.1-flash-1017";

const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

const toolTurn = (model: string, accountId: string) =>
	[model, model].map((each) => ({
		model: each,
		metadata: { dittoAccount: accountId },
		authorization: false,
		session: expect.stringMatching(/./),
		tools: [
			"current_time",
			"open_page",
			"use_screen",
			"shell",
			"publish_file",
			"history_search",
			"remember",
			"write_memory_file",
			"memory_search",
			"share_with_team",
			"used_shared_preference",
			"test_screenshot",
			"list_team",
			"create_bot",
			"offer_bot",
			"assign_task",
			"retry_task",
			"missing_app",
		],
	}));

describe("the included model", () => {
	it("runs a turn that calls a tool for an owner with no connection, billed to their account", async () => {
		const { context, accountId } = await owner();
		const page = await context.newPage();
		await useIncluded(context);

		await open(page, "/");
		await send(page, "What time is it?");
		await messages(page).getByText(ISO_TIME).waitFor();
		await page.getByRole("button", { name: "Send" }).waitFor();

		await expect(workersAiRequests(accountId)).resolves.toEqual(toolTurn(DEEPSEEK, accountId));
		await expectEveryRequestCounted(context, accountId);
	});

	it("keeps each bot's requests on one Workers AI session, apart from other bots'", async () => {
		const { context, accountId, workspaceId, botId } = await owner();
		await useIncluded(context);
		const researcher = await addSpecialist(context, workspaceId);

		await post(context, workspaceId, botId, "What time is it?");
		await post(context, workspaceId, botId, "And now?");
		const dittos = await workersAiRequests(accountId);
		await post(context, workspaceId, researcher, "What time is it?");
		const researchers = (await workersAiRequests(accountId)).slice(dittos.length);

		const [dittoSession, ...otherDittoSessions] = new Set(dittos.map(({ session }) => session));
		const [researcherSession, ...otherResearcherSessions] = new Set(
			researchers.map(({ session }) => session),
		);
		expect(dittos.length).toBeGreaterThan(2);
		expect(researchers).toHaveLength(2);
		expect([otherDittoSessions, otherResearcherSessions]).toEqual([[], []]);
		expect(dittoSession).toBeTruthy();
		expect(researcherSession).toBeTruthy();
		expect(researcherSession).not.toBe(dittoSession);
		expect([accountId, workspaceId, botId, researcher]).not.toContain(dittoSession);
		expect([...dittos, ...researchers].some(({ authorization }) => authorization)).toBe(false);
	});
});

describe("an included model the owner hasn't chosen", () => {
	it("is no default, so a bot is refused rather than moved to it, after a disconnect too", async () => {
		const { context, accountId, workspaceId, botId } = await owner();
		const page = await context.newPage();
		await offerIncluded(context, true);
		const view = async () => (await context.request.get("/api/models")).json() as Promise<unknown>;
		await expect(view()).resolves.toMatchObject({
			defaultPair: null,
			included: { models: [{ id: DEEPSEEK, name: "DeepSeek V4.1 Flash" }] },
		});
		await open(page, "/");
		await expect(composer(page).isDisabled()).resolves.toBe(true);
		expect((await post(context, workspaceId, botId, "Anyone there?")).status).toBe(409);

		await connectKey(context);
		await disconnectOpenCode(context);
		await expect(view()).resolves.toMatchObject({ defaultPair: null });
		expect((await post(context, workspaceId, botId, "Still there?")).status).toBe(409);
		await expect(workersAiRequests(accountId)).resolves.toEqual([]);
	});
});

describe("a failure on one source", () => {
	it("never moves a turn to the other", async () => {
		const { context, accountId, workspaceId, botId } = await owner();
		await offerIncluded(context, true);
		const key = await connectKey(context);

		await failNextOpenCodeRequest(key, { status: 400 });
		const onKey = await post(context, workspaceId, botId, "Draft the weekly update.");
		expect(onKey.body).toContain('"status":"failed"');
		await expect(workersAiRequests(accountId)).resolves.toEqual([]);

		const chosen = await context.request.put("/api/models/default", {
			data: INCLUDED_PAIR,
		});
		expect(chosen.status()).toBe(204);
		await failNextWorkersAiRequest({ model: DEEPSEEK, status: 400 });
		const onIncluded = await post(context, workspaceId, botId, "Draft the weekly update.");
		expect(onIncluded.body).toContain('"status":"failed"');
		await offerIncluded(context, false);
		const withdrawn = await post(context, workspaceId, botId, "Draft the weekly update.");
		expect(withdrawn.status).toBe(409);

		await expect(openCodeRequests(key)).resolves.toHaveLength(2);
		await expect(workersAiRequests(accountId)).resolves.toHaveLength(1);
	});
});

const LARGE_PAIR = { connectionId: "included", model: LARGE };
const SMALL_PAIR = { connectionId: "included", model: SMALL };
const LARGE_REMOVED = "Studio Large is no longer included here. Choose another model.";
const LARGE_UNAVAILABLE = "Studio Large isn’t available right now. Ditto keeps checking.";

const turnsOf = async (context: BrowserContext, workspaceId: string, botId: string) =>
	Object.entries(await botStored(context, workspaceId, botId)).flatMap(([name, value]) =>
		name.startsWith("turn:") ? [value as Turn] : [],
	);

async function ownerOnLarge() {
	const signedIn = await owner();
	await offerIncluded(signedIn.context, [LARGE, SMALL]);
	await chooseDefault(signedIn.context, LARGE_PAIR);
	return signedIn;
}

async function failOperator(fault: Parameters<typeof failOpenCode>[1]) {
	onTestFinished(() => clearOpenCodeFault(OPERATOR_KEY));
	await failOpenCode(OPERATOR_KEY, fault);
}

describe("models included from the operator's own provider", () => {
	it("answer an owner without a key, tools included, and the operator's key goes nowhere else", async () => {
		const { context, workspaceId, botId } = await owner();
		await offerIncluded(context, [LARGE, SMALL]);
		const page = await context.newPage();
		await open(page, "/settings?section=models");
		await modelAccess(page).getByText("Studio Large, Studio Small").waitFor();
		await modelAccess(page)
			.getByRole("button", { name: /Default model/ })
			.click();
		await page.getByRole("option", { name: "Studio Small" }).click();
		await expect
			.poll(() => modelAccessView(context))
			.toMatchObject({ defaultPair: { ...SMALL_PAIR, name: "Studio Small" } });

		const before = (await requestsWith(OPERATOR_KEY)).length;
		await replyToNextOpenCodeTurn({ calls: [{ name: "current_time" }] });
		await replyToNextOpenCodeTurn({ deltas: ["It is noon."] });
		const turn = await post(context, workspaceId, botId, "What time is it?");
		expect(streamedReply(turn.body)).toBe("It is noon.");
		const sent = (await requestsWith(OPERATOR_KEY)).slice(before);
		expect(sent.map(({ host, model }) => [host, model])).toEqual([
			["operator.provider.example", SMALL],
			["operator.provider.example", SMALL],
		]);
		expect(sent[1]?.said.find(({ role }) => role === "tool")?.text).toMatch(ISO_TIME);

		const body = { error: { message: `Nothing for ${OPERATOR_KEY} here` } };
		await failNextOpenCodeRequest(OPERATOR_KEY, { status: 400, body });
		const refused = await post(context, workspaceId, botId, "Say it back.");
		expect(refused.body).toContain('"status":"failed"');
		for (const text of [
			turn.body,
			refused.body,
			JSON.stringify(await modelAccessView(context)),
			JSON.stringify(await botStored(context, workspaceId, botId)),
			await stored(context),
			await readFile(inject("stageLog"), "utf8"),
		]) {
			expect(text).not.toContain(OPERATOR_KEY);
		}
	}, 60_000);

	it("read as unavailable while the operator's key is refused, then carry on", async () => {
		const { context } = await ownerOnLarge();
		const page = await context.newPage();
		await open(page, "/");
		await failOperator({ status: 401 });
		await send(page, "Write the brief.");
		await messages(page).getByText(LARGE_UNAVAILABLE).waitFor();
		expect(await messages(page).getByText("Reconnect").count()).toBe(0);
		await expect(modelAccessView(context)).resolves.toMatchObject({
			included: { models: [{ id: LARGE, unavailable: true }, { id: SMALL }] },
		});

		await replyToNextOpenCodeTurn({ deltas: ["All done."] });
		await clearOpenCodeFault(OPERATOR_KEY);
		await messages(page).getByText("All done.").waitFor({ timeout: 20_000 });
		await messages(page).getByText("Carried on with").waitFor();
	}, 60_000);

	it("fail a reply the provider alone refuses, instead of trying it for ever", async () => {
		const { context, workspaceId, botId } = await ownerOnLarge();
		await failNextOpenCodeRequest(OPERATOR_KEY, { status: 403 });
		const refused = await post(context, workspaceId, botId, "Write the brief.");
		expect(refused.body).toContain('"status":"failed"');
	});

	it.each([404, 410])("stay offered after a %s", async (status) => {
		const { context, workspaceId, botId } = await ownerOnLarge();
		await failNextOpenCodeRequest(OPERATOR_KEY, { status });
		const failed = await post(context, workspaceId, botId, "Write the brief.");
		expect(failed.body).toContain('"status":"failed"');
		const again = await post(context, workspaceId, botId, "Again?");
		expect(again.body).toContain('"status":"completed"');
	});
});

describe("an included model the operator removed", () => {
	it("is named, and its waiting reply moves only to the model the owner picks", async () => {
		const { context, workspaceId, botId } = await ownerOnLarge();
		const page = await context.newPage();
		await open(page, "/");
		await failOperator({ status: 503 });
		await replyToNextOpenCodeTurn({ deltas: ["All done."] });
		await send(page, "Write the brief.");
		await messages(page).getByText(LARGE_UNAVAILABLE).waitFor();

		await offerIncluded(context, [SMALL]);
		await clearOpenCodeFault(OPERATOR_KEY);
		await messages(page).getByText(LARGE_REMOVED).waitFor();
		await messages(page).getByRole("link", { name: "Model settings" }).waitFor();
		await page.waitForTimeout(3000);
		await expect(turnsOf(context, workspaceId, botId)).resolves.toMatchObject([
			{ status: "interrupted", pair: { ...LARGE_PAIR, name: "Studio Large" } },
		]);
		const settings = await context.newPage();
		await open(settings, "/settings?section=models");
		await modelAccess(settings).getByText(LARGE_REMOVED).waitFor();

		await chooseDefault(context, SMALL_PAIR);
		await messages(page).getByRole("button", { name: "Resume on Studio Small · Included" }).click();
		await messages(page).getByText("All done.").waitFor();
		await messages(page).getByText("Carried on with Studio Small · Included").waitFor();
	}, 60_000);

	it("carries on by itself once it is back and the owner checks", async () => {
		const { context, workspaceId, botId } = await ownerOnLarge();
		await failOperator({ status: 503 });
		await post(context, workspaceId, botId, "Write the brief.");
		await offerIncluded(context, [SMALL]);
		await expect.poll(() => stored(context), { timeout: 15_000 }).toContain("waiting:");
		await clearOpenCodeFault(OPERATOR_KEY);
		await offerIncluded(context, [LARGE, SMALL]);
		await replyToNextOpenCodeTurn({ deltas: ["All done."] });
		expect((await context.request.post("/api/models/included/check")).status()).toBe(200);
		await expect
			.poll(() => turnsOf(context, workspaceId, botId), { timeout: 15_000 })
			.toMatchObject([{ status: "completed", reply: "All done." }]);
	}, 60_000);

	it("refuses a new message, and keeps its name on the bot that used it", async () => {
		const { context, workspaceId, botId } = await ownerOnLarge();
		const path = `${botPath(workspaceId, botId)}/model`;
		const set = await context.request.put(path, { data: { override: LARGE_PAIR } });
		expect(set.status()).toBe(204);
		await offerIncluded(context, [SMALL]);
		expect((await post(context, workspaceId, botId, "Anyone there?")).status).toBe(409);
		await expect((await context.request.get(path)).json()).resolves.toEqual({
			override: { ...LARGE_PAIR, name: "Studio Large" },
		});
	});

	it("is what Workers AI retiring its model looks like", async () => {
		const { context, workspaceId, botId, accountId } = await owner();
		await useIncluded(context);
		const page = await context.newPage();
		await open(page, "/");
		await failNextWorkersAiRequest({ status: 410, account: accountId });
		await send(page, "Write the brief.");
		await messages(page)
			.getByText("DeepSeek V4.1 Flash is no longer included here. Choose another model.")
			.waitFor();
		await expect(modelAccessView(context)).resolves.not.toHaveProperty("included");
		await expect(turnsOf(context, workspaceId, botId)).resolves.toHaveLength(1);
	}, 60_000);
});

describe("a pair stored before an operator could include several models", () => {
	const BEFORE = { connectionId: "included", model: "DeepSeek V4.1 Flash" };

	it("keeps working, as the default and as a bot's own", async () => {
		const { context, workspaceId, botId, accountId } = await owner();
		await offerIncluded(context, true);
		await writeCredentialsStored(context, { defaultPair: BEFORE });
		const writer = await addSpecialist(context, workspaceId, "Writer");
		await writeBotStored(context, workspaceId, writer, { override: BEFORE });

		for (const bot of [botId, writer]) {
			await replyToNextWorkersAiTurn({ deltas: ["Here."], account: accountId });
			const turn = await post(context, workspaceId, bot, "Are you there?");
			expect(streamedReply(turn.body)).toBe("Here.");
		}
		await expect(modelAccessView(context)).resolves.toMatchObject({ defaultPair: INCLUDED_PAIR });
		expect((await workersAiRequests(accountId)).map(({ model }) => model)).toEqual([
			DEEPSEEK,
			DEEPSEEK,
		]);
	});
});

const LONGEST_LARGE_ANSWER = 16_000;
const USED_UP = 1;
const resetDay = (resetsAt: string) =>
	new Date(resetsAt).toLocaleDateString("en-US", {
		month: "long",
		day: "numeric",
		timeZone: "UTC",
	});

describe("an account at its spending limit", () => {
	it("keeps the reply waiting with its date, then carries on once the operator raises the limit", async () => {
		const { context, workspaceId, botId } = await ownerOnLarge();
		await replyToNextOpenCodeTurn({ deltas: ["Hello."], usage: { input: 20_000, output: 1_000 } });
		await post(context, workspaceId, botId, "Say hello.");
		await expect(includedMonth(context)).resolves.toMatchObject({ used: 12_000 });
		await limitIncluded(context, 20_000);

		const page = await context.newPage();
		await open(page, "/");
		const before = (await requestsWith(OPERATOR_KEY)).length;
		await send(page, "Write the brief about Marmalade.");
		const { resetsAt } = await includedMonth(context);
		const day = resetDay(resetsAt);
		await messages(page)
			.getByText(
				`You’ve used this month’s included models. This reply carries on ${day}, or you can move it to your own model.`,
			)
			.waitFor();
		await messages(page).getByRole("link", { name: "Connect a provider" }).waitFor();
		expect((await requestsWith(OPERATOR_KEY)).length).toBe(before);
		expect(await stored(context)).not.toContain("Marmalade");

		const settings = await context.newPage();
		await open(settings, "/settings?section=models");
		await modelAccess(settings).getByText("$0.01 of $0.02").waitFor();
		await modelAccess(settings).getByText(`Back on ${day}.`).first().waitFor();
		await settings.close();

		await replyToNextOpenCodeTurn({ deltas: ["All done."] });
		await limitIncluded(context, 1_000_000);
		await messages(page).getByText("All done.").waitFor({ timeout: 20_000 });
		await messages(page).getByText("Carried on with Studio Large · Included").waitFor();
	}, 60_000);

	it("never reserves more than the limit at once, and lets the rest carry on as answers settle", async () => {
		const { context, workspaceId, botId, accountId } = await owner();
		onTestFinished(() => retireWorkersAiAccount(accountId));
		await scopeWorkersAiAccount(accountId);
		await useIncluded(context);
		await limitIncluded(context, 110_000);
		const bots = [botId];
		for (const name of ["Ada", "Bo", "Cy", "Di", "Ed"]) {
			bots.push(await addSpecialist(context, workspaceId, name));
		}
		for (const _ of bots) {
			await replyToNextWorkersAiTurn({ deltas: ["Done."], hold: true, account: accountId });
		}
		const answers = bots.map((bot) => post(context, workspaceId, bot, "Write the brief."));
		await expect
			.poll(async () => (await includedMonth(context)).reached, { timeout: 15_000 })
			.toBe("account");
		await Promise.race([Promise.all(answers), new Promise((done) => setTimeout(done, 2_000))]);
		expect(await workersAiRequests(accountId)).toHaveLength(2);
		await expect(includedMonth(context)).resolves.toMatchObject({ used: 0, reached: "account" });

		await expect
			.poll(
				async () => {
					await releaseWorkersAiTurn(accountId).catch(() => {});
					const turns = await Promise.all(bots.map((bot) => turnsOf(context, workspaceId, bot)));
					return turns.flat().map(({ status, reply }) => `${status}: ${reply}`);
				},
				{ timeout: 40_000 },
			)
			.toEqual(bots.map(() => "completed: Done."));
		await expectEveryRequestCounted(context, accountId);
		await expect(includedMonth(context)).resolves.not.toHaveProperty("reached");
	}, 90_000);

	it("never moves a reply to the owner's key, which has no limit, until they ask", async () => {
		const { context, workspaceId, botId } = await ownerOnLarge();
		await limitIncluded(context, USED_UP);
		const key = await connectKey(context);
		const page = await context.newPage();
		await open(page, "/");
		await send(page, "Write the brief.");
		const resume = messages(page).getByRole("button", {
			name: "Resume on deepseek-v4.1-flash · OpenCode",
		});
		await resume.waitFor();
		await page.waitForTimeout(3_000);
		await expect(openCodeRequests(key)).resolves.toHaveLength(1);

		await replyToNextOpenCodeTurn({ deltas: ["All done."] });
		await resume.click();
		await messages(page).getByText("All done.").waitFor();
		await chooseDefault(context, { connectionId: await openCodeId(context), model: "glm-5.3" });
		const own = await post(context, workspaceId, botId, "And the summary.");
		expect(own.body).toContain('"status":"completed"');
		await expect(includedMonth(context)).resolves.toMatchObject({ used: 0 });
	}, 60_000);

	it("carries on by itself when the next month starts", async () => {
		const { context, workspaceId, botId } = await ownerOnLarge();
		await limitIncluded(context, 1_000_000);
		const spending = { month: new Date().toISOString().slice(0, 7), spent: 1_000_000, held: {} };
		await writeCredentialsStored(context, { "included:spending": spending });
		const stopped = await post(context, workspaceId, botId, "Write the brief.");
		expect(stopped.body).toContain('"status":"interrupted"');

		await replyToNextOpenCodeTurn({ deltas: ["All done."] });
		await writeCredentialsStored(context, {
			"included:spending": { ...spending, month: "2026-01" },
		});
		await expect(includedMonth(context)).resolves.not.toHaveProperty("reached");
		await expect
			.poll(() => turnsOf(context, workspaceId, botId), { timeout: 15_000 })
			.toMatchObject([{ status: "completed", reply: "All done." }]);
	}, 60_000);
});

describe("an included answer that never says what it used", () => {
	const counted = async (context: BrowserContext) => {
		await expect
			.poll(async () => (await includedMonth(context)).used, { timeout: 15_000 })
			.toBeGreaterThan(LONGEST_LARGE_ANSWER);
		await new Promise((settled) => setTimeout(settled, 1_000));
		expect((await includedMonth(context)).used).toBeLessThan(2 * LONGEST_LARGE_ANSWER);
	};

	it.each([{ cut: true }, { withoutUsage: true }])("counts in full, once, when %j", async (how) => {
		const { context, workspaceId, botId } = await ownerOnLarge();
		await replyToNextOpenCodeTurn({ deltas: ["Half done."], ...how });
		await post(context, workspaceId, botId, "Write the brief.");
		await counted(context);
	});

	it("counts in full, once, when the owner stops it", async () => {
		const { context, workspaceId, botId } = await ownerOnLarge();
		await replyToNextOpenCodeTurn({ deltas: ["Half done."], hold: true });
		const answered = post(context, workspaceId, botId, "Write the brief.");
		await expect
			.poll(() => turnsOf(context, workspaceId, botId))
			.toMatchObject([{ reply: "Half done." }]);
		await expect(includedMonth(context)).resolves.toMatchObject({ used: 0 });
		const [turn] = await turnsOf(context, workspaceId, botId);
		const stop = await context.request.post(`${botPath(workspaceId, botId)}/stop`, {
			data: { turn: turn?.id },
		});
		expect(stop.status()).toBe(200);
		await answered;
		await counted(context);
		await releaseOpenCodeTurn(OPERATOR_KEY).catch(() => {});
	});

	it("counts in full, once, when the account's object was reset meanwhile", async () => {
		const { context, workspaceId, botId } = await ownerOnLarge();
		await replyToNextOpenCodeTurn({ deltas: ["Half done."], hold: true });
		const answered = post(context, workspaceId, botId, "Write the brief.");
		await expect
			.poll(() => turnsOf(context, workspaceId, botId))
			.toMatchObject([{ reply: "Half done." }]);
		expect((await context.request.post("/api/apps/__test/evict")).status()).toBe(204);
		await counted(context);
		await releaseOpenCodeTurn(OPERATOR_KEY).catch(() => {});
		await answered;
	}, 60_000);

	it("counts nothing when the provider refused the request", async () => {
		const { context, workspaceId, botId } = await ownerOnLarge();
		await failNextOpenCodeRequest(OPERATOR_KEY, { status: 400 });
		await post(context, workspaceId, botId, "Write the brief.");
		await expect(includedMonth(context)).resolves.toMatchObject({ used: 0 });
	});
});
