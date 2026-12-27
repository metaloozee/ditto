import { readFile } from "node:fs/promises";

import type { BrowserContext, Page } from "playwright";
import { describe, expect, inject, it } from "vite-plus/test";

import { newVisitor, open } from "../auth/visitor.ts";
import {
	openCodeConversations,
	openCodeKey,
	openCodeRequests,
	replyToNextOpenCodeTurn,
} from "./opencode.ts";
import {
	botStored,
	chooseDefault,
	connections,
	messages,
	post,
	send,
	streamedReply,
	windowed,
	connectOpenCode,
	modelAccess,
	openCodeId,
	openCodePair,
	owner,
	stored,
	view,
} from "./owner.ts";
import { addressOf, requestsWith } from "./provider.ts";

async function connectInSettings(page: Page, key: string, model: string) {
	await open(page, "/settings?section=models");
	page.setDefaultTimeout(8000);
	const section = modelAccess(page);
	await section.getByRole("button", { name: "Connect a provider" }).click();
	const sheet = page.getByRole("dialog");
	await sheet.getByRole("button", { name: /^OpenCode/ }).click();
	await sheet.getByLabel("API key").fill(key);
	await sheet.getByRole("button", { name: "Continue" }).click();
	await sheet.getByText("OpenCode accepted your key.").waitFor();
	await sheet.getByRole("checkbox", { name: model, exact: true }).click();
	await sheet.getByRole("button", { name: "Connect", exact: true }).click();
	await page.getByText("OpenCode is connected").waitFor();
}

const NOTHING = { connections: [], defaultPair: null };

describe("the stored key", () => {
	it("is encrypted at rest and appears in no answer to a browser and no log line", async () => {
		const { context } = await owner();
		const page = await context.newPage();
		const key = await openCodeKey();
		const answers: Promise<string>[] = [];
		page.on("response", (response) => answers.push(response.text().catch(() => "")));

		await connectInSettings(page, key, "deepseek-v4.1-flash");
		await modelAccess(page).getByRole("button", { name: "More for OpenCode" }).waitFor();
		await open(page, "/settings?section=models");
		answers.push((await context.request.get("/api/models")).text());

		const marker = key.slice("sk-oc-MARKER-".length);
		const bodies = await Promise.all(answers);
		expect(bodies.length).toBeGreaterThan(3);
		for (const body of bodies) expect(body).not.toContain(marker);

		const atRest = await stored(context);
		expect(JSON.parse(atRest)).toMatchObject({
			[`connection:${await openCodeId(context)}`]: {
				kind: "opencode",
				key: { iv: expect.any(String) },
			},
		});
		expect(atRest).not.toContain(marker);

		expect(await readFile(inject("stageLog"), "utf8")).not.toContain(marker);
	});

	it("belongs to one account: another sees no connection and can't choose it", async () => {
		const alice = await owner();
		const bob = await owner();
		const key = await openCodeKey();
		expect((await connectOpenCode(alice.context, key)).status()).toBe(201);

		await expect(view(bob.context)).resolves.toEqual(NOTHING);
		await expect(stored(bob.context)).resolves.toBe("{}");
		const borrowed = await bob.context.request.put("/api/models/default", {
			data: await openCodePair(alice.context),
		});
		expect(borrowed.status()).toBe(404);
		const page = await bob.context.newPage();
		await open(page, "/settings?section=models");
		await modelAccess(page).getByRole("button", { name: "Connect a provider" }).waitFor();

		await expect(openCodeRequests(key)).resolves.toHaveLength(1);
		await expect(view(alice.context)).resolves.toMatchObject({
			connections: [{ kind: "opencode" }],
		});
	});
});

describe("model access without a session", () => {
	it("refuses every request and never reaches OpenCode", async () => {
		const { context } = await newVisitor();
		const key = await openCodeKey();
		const requests = [
			context.request.get("/api/models"),
			connectOpenCode(context, key),
			context.request.put("/api/models/default", {
				data: { connectionId: "opencode", model: "deepseek-v4.1-flash" },
			}),
			context.request.get("/api/models/__test/stored"),
			context.request.get("/api/models/anything-else"),
		];
		for (const response of await Promise.all(requests)) expect(response.status()).toBe(401);
		await expect(openCodeRequests(key)).resolves.toEqual([]);
	});
});

describe("connecting a listed provider in Settings", () => {
	it.each([
		{ name: "OpenAI", kind: "openai", model: "gpt-6.2-sol", host: "api.openai.com" },
		{ name: "OpenRouter", kind: "openrouter", model: "z-ai/glm-5.3", host: "openrouter.ai" },
	])(
		"takes only a key for $name, and a bot answers with it, tools included",
		async ({ name, kind, model, host }) => {
			const { context, workspaceId, botId } = await owner();
			const page = await context.newPage();
			const key = await openCodeKey();
			await open(page, "/settings?section=models");
			await modelAccess(page).getByRole("button", { name: "Connect a provider" }).click();
			const sheet = page.getByRole("dialog");
			await sheet.getByRole("button", { name: new RegExp(`^${name}`) }).click();
			expect(await sheet.getByLabel("Address").count()).toBe(0);
			await sheet.getByLabel("API key").fill("sk-nobody");
			await sheet.getByRole("button", { name: "Continue" }).click();
			await sheet.getByText(`${name} didn’t accept this key.`).waitFor();
			await sheet.getByLabel("API key").fill(key);
			await sheet.getByRole("button", { name: "Continue" }).click();
			await sheet.getByText(`${name} accepted your key.`).waitFor();
			expect(await sheet.getByRole("checkbox", { name: "studio/no-tools" }).count()).toBe(0);
			await sheet.getByRole("checkbox", { name: model, exact: true }).click();
			await sheet.getByRole("button", { name: "Connect", exact: true }).click();
			await page.getByText(`${name} is connected`).waitFor();
			await expect(connections(context)).resolves.toMatchObject([{ kind, name }]);

			await replyToNextOpenCodeTurn({ calls: [{ name: "current_time" }] });
			await replyToNextOpenCodeTurn({ deltas: ["It is noon."] });
			const turn = await post(context, workspaceId, botId, "What time is it?");
			expect(streamedReply(turn.body)).toBe("It is noon.");
			const told = (await openCodeConversations(key)).at(-1)?.find(({ role }) => role === "tool");
			expect(told?.text).toMatch(/^\d{4}-\d\d-\d\dT/);
			expect(new Set((await requestsWith(key)).map((each) => each.host))).toEqual(new Set([host]));
		},
		60_000,
	);
});

describe("a listed provider's address", () => {
	it("can't be replaced, when connecting or later", async () => {
		const { context } = await owner();
		const key = await openCodeKey();
		const elsewhere = addressOf("studio");
		const asked = { kind: "openrouter", url: elsewhere, key, models: windowed(["z-ai/glm-5.3"]) };
		expect((await context.request.post("/api/models", { data: asked })).status()).toBe(201);
		const [connection] = await connections(context);
		expect(connection?.url).toBe("https://openrouter.ai/api/v1");

		const moved = await context.request.put(`/api/models/${connection?.id}`, {
			data: { name: "OpenRouter", models: asked.models, url: elsewhere, key },
		});
		expect(moved.status()).toBe(422);
		await expect(moved.json()).resolves.toEqual({ failure: "AddressRefused" });
		await expect(connections(context)).resolves.toMatchObject([
			{ url: "https://openrouter.ai/api/v1" },
		]);
		expect(new Set((await requestsWith(key)).map(({ host }) => host))).toEqual(
			new Set(["openrouter.ai"]),
		);
	});
});

describe("a model that can't use tools", () => {
	const connect = (context: BrowserContext, key: string, ids: string[]) =>
		context.request.post("/api/models", {
			data: { kind: "openrouter", url: "", key, models: windowed(ids) },
		});

	it("is refused when it is tried", async () => {
		const { context } = await owner();
		const refused = await connect(context, await openCodeKey(), ["studio/no-tools"]);
		await expect(refused.json()).resolves.toEqual({ failure: "ModelWithoutTools" });
		await expect(stored(context)).resolves.toBe("{}");
	});

	it("is named when a bot first uses it", async () => {
		const { context, workspaceId, botId } = await owner();
		const key = await openCodeKey();
		const connected = await connect(context, key, ["z-ai/glm-5.3", "studio/no-tools"]);
		const { id } = (await connected.json()) as { id: string };
		await chooseDefault(context, { connectionId: id, model: "studio/no-tools" });
		const page = await context.newPage();
		await open(page, "/");
		await send(page, "Write the brief.");
		await messages(page)
			.getByText(
				"This reply stopped because its model can’t use tools. Choose another model and ask again.",
			)
			.waitFor();
		expect((await connections(context))[0]).not.toHaveProperty("trouble");
		expect(JSON.stringify(await botStored(context, workspaceId, botId))).not.toContain(key);
	});
});
