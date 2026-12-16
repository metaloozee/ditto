import type { BrowserContext, Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import { open } from "../auth/visitor.ts";
import { chatgptCredential, chatgptRequests } from "./chatgpt.ts";
import { modelAccess, owner, post } from "./owner.ts";

interface Deployment {
	mode: "self-deployed" | "hosted";
	license?: string;
	approval?: string;
}

/** Runs this account as if the stage were configured as `deployment`. */
async function deployAs(context: BrowserContext, deployment: Deployment) {
	const response = await context.request.put("/api/models/__test/deployment", {
		data: deployment,
	});
	expect(response.status()).toBe(204);
}

const importCredential = (context: BrowserContext, credential: unknown) =>
	context.request.post("/api/models/chatgpt", { data: { credential } });

async function connections(context: BrowserContext) {
	const response = await context.request.get("/api/models");
	expect(response.status()).toBe(200);
	return ((await response.json()) as { connections: unknown[] }).connections;
}

/** Waits for Settings' ChatGPT plan row to say the plan isn't offered, with nothing to press. */
async function expectNotOffered(page: Page) {
	await open(page, "/settings");
	const section = modelAccess(page);
	await section.getByText("Not offered on this deployment.").waitFor();
	await expect(section.getByRole("button", { name: /ChatGPT plan/ }).count()).resolves.toBe(0);
}

const LICENSE = "AGPL-3.0-only";

describe("a self-deployed Ditto", () => {
	it("doesn't offer the ChatGPT plan until its license is recorded, and refuses the import", async () => {
		const { context } = await owner();
		const page = await context.newPage();
		await deployAs(context, { mode: "self-deployed" });

		await expectNotOffered(page);
		const refused = await importCredential(context, await chatgptCredential());
		expect(refused.status()).toBe(403);
		await expect(connections(context)).resolves.toEqual([]);
	});
});

describe("a hosted Ditto", () => {
	it("doesn't offer the plan on the license alone, even after a successful Responses call", async () => {
		const { context, workspaceId, botId } = await owner();
		const page = await context.newPage();
		// The plan works on this stage: a turn reaches the Responses API and succeeds.
		await deployAs(context, { mode: "self-deployed", license: LICENSE });
		const credential = await chatgptCredential();
		expect((await importCredential(context, credential)).status()).toBe(204);
		expect((await post(context, workspaceId, botId, "Hello")).status).toBe(200);
		await expect(chatgptRequests(credential.access)).resolves.toHaveLength(1);
		expect((await context.request.delete("/api/models/chatgpt")).status()).toBe(204);

		await deployAs(context, { mode: "hosted", license: LICENSE });
		await expectNotOffered(page);
		const refused = await importCredential(context, await chatgptCredential());
		expect(refused.status()).toBe(403);
		await expect(connections(context)).resolves.toEqual([]);
	});
});

describe("a gate that closes", () => {
	it("refuses turns on an imported plan without sending a request", async () => {
		const { context, workspaceId, botId } = await owner();
		await deployAs(context, { mode: "self-deployed", license: LICENSE });
		const credential = await chatgptCredential();
		expect((await importCredential(context, credential)).status()).toBe(204);

		await deployAs(context, { mode: "hosted", license: LICENSE });
		const refused = await post(context, workspaceId, botId, "Hello");
		expect(refused.status).toBe(409);
		expect(JSON.parse(refused.body)).toEqual({ error: "Connect a model in Settings first" });
		await expect(chatgptRequests(credential.access)).resolves.toEqual([]);
	});
});
