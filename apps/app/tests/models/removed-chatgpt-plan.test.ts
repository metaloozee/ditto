import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import { newVisitor, open } from "../auth/visitor.ts";
import {
	addSpecialist,
	botPath,
	botStored,
	chooseDefault,
	composer,
	connectKey,
	messages,
	openCodePair,
	owner,
	post,
	send,
	stored,
	view,
	writeBotStored,
	writeCredentialsStored,
} from "./owner.ts";

const PLAN_PAIR = { connectionId: "chatgpt", model: "gpt-5.5" };
const NO_MODEL = "Connect a model in Settings to message Ditto";
const CONNECTION_REMOVED =
	"This reply stopped because its model connection was removed. Choose a model and ask again.";

const plan = {
	"connection:chatgpt": {
		provider: "chatgpt",
		signIn: { iv: "iv-MARKER", data: "data-MARKER" },
		expires: 1_800_000_000_000,
		connectedAt: "2026-12-01T09:00:00.000Z",
	},
	"heard:chatgpt": "2026-12-20T09:01:00.000Z",
	defaultPair: PLAN_PAIR,
};

const fault = (accountId: string, bots: string[]) => ({
	state: "ReconnectNeeded",
	accountId,
	model: PLAN_PAIR.model,
	attempt: 0,
	probeAt: 0,
	bots,
});

const interrupted = (): Turn => ({
	id: crypto.randomUUID(),
	pair: PLAN_PAIR,
	message: "Write the brief.",
	reply: "Half done.",
	status: "interrupted",
	interruption: "ReconnectNeeded",
	startedAt: "2026-12-20T09:00:00.000Z",
	endedAt: "2026-12-20T09:01:00.000Z",
});

async function turn(context: BrowserContext, workspaceId: string, botId: string, id: string) {
	return (await botStored(context, workspaceId, botId))[`turn:${id}`];
}

describe("an account that still holds a ChatGPT plan", () => {
	it("loses the sign-in and its fault when its Credentials object is next used, and the interrupted reply ends", async () => {
		const { context, accountId, workspaceId, botId } = await owner();
		const waiting = interrupted();
		await writeBotStored(context, workspaceId, botId, {
			[`turn:${waiting.id}`]: waiting,
			unfinished: waiting.id,
		});
		await writeCredentialsStored(context, {
			...plan,
			"fault:chatgpt": fault(accountId, [botId]),
		});

		await expect(view(context)).resolves.toEqual({ connections: [], defaultPair: null });
		const atRest = await stored(context);
		expect(atRest).not.toContain("chatgpt");
		expect(atRest).not.toContain("MARKER");
		await expect
			.poll(() => turn(context, workspaceId, botId, waiting.id), { timeout: 15_000 })
			.toMatchObject({ reply: "Half done.", status: "failed", problem: CONNECTION_REMOVED });
	});

	it("says a bot on the default needs a model, until the owner connects one", async () => {
		const { context } = await owner();
		await writeCredentialsStored(context, plan);
		const page = await context.newPage();
		await open(page, "/");
		await expect.poll(() => composer(page).getAttribute("placeholder")).toBe(NO_MODEL);

		await connectKey(context);
		await open(page, "/");
		await send(page, "Are you back?");
		await messages(page).getByText("pong").waitFor();
	});

	it("says a bot that chose the plan needs a model, though another connection works", async () => {
		const { context, workspaceId, botId } = await owner();
		const other = await addSpecialist(context, workspaceId);
		await connectKey(context);
		await writeBotStored(context, workspaceId, botId, { override: PLAN_PAIR });
		await writeCredentialsStored(context, { "connection:chatgpt": plan["connection:chatgpt"] });

		const page = await context.newPage();
		await open(page, "/");
		await expect.poll(() => composer(page).getAttribute("placeholder")).toBe(NO_MODEL);
		expect((await post(context, workspaceId, botId, "Hello?")).status).toBe(409);
		expect((await post(context, workspaceId, other, "Hello?")).status).toBe(200);

		const chosen = await context.request.put(`${botPath(workspaceId, botId)}/model`, {
			data: { override: await openCodePair(context, "glm-5.3") },
		});
		expect(chosen.status()).toBe(204);
		await open(page, "/");
		await send(page, "Are you back?");
		await messages(page).getByText("pong").waitFor();
	});

	it("keeps a default pair on another connection", async () => {
		const { context } = await owner();
		await connectKey(context);
		const pair = await openCodePair(context, "glm-5.3");
		await chooseDefault(context, pair);
		await writeCredentialsStored(context, { "connection:chatgpt": plan["connection:chatgpt"] });
		await expect(view(context)).resolves.toMatchObject({
			connections: [{ id: pair.connectionId, kind: "opencode" }],
			defaultPair: pair,
		});
	});
});

describe("the ChatGPT plan's old routes", () => {
	it("answer 404 to an owner", async () => {
		const { context } = await owner();
		const anonymous = await newVisitor();
		const path = "/api/models/chatgpt";
		const credential = { type: "oauth" };
		expect((await context.request.post(path, { data: { credential } })).status()).toBe(404);
		expect((await context.request.delete(path)).status()).toBe(404);
		expect((await context.request.post(`${path}/check`)).status()).toBe(404);
		expect((await anonymous.context.request.post(path, { data: { credential } })).status()).toBe(
			401,
		);
	});
});
