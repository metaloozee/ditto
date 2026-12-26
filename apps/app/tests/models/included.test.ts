import { describe, expect, it } from "vite-plus/test";

import { open } from "../auth/visitor.ts";
import { failNextOpenCodeRequest, openCodeKey, openCodeRequests } from "./opencode.ts";
import { addSpecialist, composer, messages, owner, post, send } from "./owner.ts";
import {
	failNextWorkersAiRequest,
	offerIncluded,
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
			included: "DeepSeek V4.1 Flash",
		});
		await open(page, "/");
		await expect(composer(page).isDisabled()).resolves.toBe(true);
		expect((await post(context, workspaceId, botId, "Anyone there?")).status).toBe(409);

		const key = await openCodeKey();
		const connected = await context.request.post("/api/models/opencode", {
			data: { key, model: "deepseek-v4.1-flash" },
		});
		expect(connected.status()).toBe(204);
		expect((await context.request.delete("/api/models/opencode")).status()).toBe(204);
		await expect(view()).resolves.toMatchObject({ defaultPair: null });
		expect((await post(context, workspaceId, botId, "Still there?")).status).toBe(409);
		await expect(workersAiRequests(accountId)).resolves.toEqual([]);
	});
});

describe("a failure on one source", () => {
	it("never moves a turn to the other", async () => {
		const { context, accountId, workspaceId, botId } = await owner();
		await offerIncluded(context, true);
		const key = await openCodeKey();
		await context.request.post("/api/models/opencode", {
			data: { key, model: "deepseek-v4.1-flash" },
		});

		await failNextOpenCodeRequest(key, { status: 400 });
		const onKey = await post(context, workspaceId, botId, "Draft the weekly update.");
		expect(onKey.body).toContain('"status":"failed"');
		await expect(workersAiRequests(accountId)).resolves.toEqual([]);

		const chosen = await context.request.put("/api/models/default", {
			data: { connectionId: "included", model: "DeepSeek V4.1 Flash" },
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
