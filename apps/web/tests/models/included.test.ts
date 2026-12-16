import { describe, expect, it } from "vite-plus/test";

import { open } from "../auth/visitor.ts";
import { failNextOpenCodeRequest, openCodeKey, openCodeRequests } from "./opencode.ts";
import { composer, messages, owner, post, send } from "./owner.ts";
import {
	failNextWorkersAiRequest,
	offerIncluded,
	useIncluded,
	workersAiRequests,
} from "./workers-ai.ts";

const DEEPSEEK = "@cf/deepseek-ai/deepseek-v4.1-flash-1017";

const ISO_TIME = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** The fake model asks for the first tool it is offered, then answers with its result: two requests. */
const toolTurn = (model: string, accountId: string) =>
	[model, model].map((each) => ({
		model: each,
		metadata: { dittoAccount: accountId },
		authorization: false,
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
			"assign_task",
			"retry_task",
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

		// The key is the default: a refusal fails the turn, and the included model isn't asked.
		await failNextOpenCodeRequest(key, { status: 400 });
		const onKey = await post(context, workspaceId, botId, "Draft the weekly update.");
		expect(onKey.body).toContain('"status":"failed"');
		await expect(workersAiRequests(accountId)).resolves.toEqual([]);

		// The included model is the default: a refusal fails the turn, and the key isn't used.
		const chosen = await context.request.put("/api/models/default", {
			data: { connectionId: "included", model: "DeepSeek V4.1 Flash" },
		});
		expect(chosen.status()).toBe(204);
		await failNextWorkersAiRequest({ model: DEEPSEEK, status: 400 });
		const onIncluded = await post(context, workspaceId, botId, "Draft the weekly update.");
		expect(onIncluded.body).toContain('"status":"failed"');
		// Withdrawn, it refuses the turn rather than falling to the key.
		await offerIncluded(context, false);
		const withdrawn = await post(context, workspaceId, botId, "Draft the weekly update.");
		expect(withdrawn.status).toBe(409);

		await expect(openCodeRequests(key)).resolves.toHaveLength(2);
		await expect(workersAiRequests(accountId)).resolves.toHaveLength(1);
	});
});
