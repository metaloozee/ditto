import { readFile } from "node:fs/promises";

import type { BrowserContext, Page } from "playwright";
import { describe, expect, inject, it } from "vite-plus/test";

import { newVisitor, open } from "../auth/visitor.ts";
import { openCodeKey, openCodeRequests } from "./opencode.ts";
import { modelAccess, owner, stored, view } from "./owner.ts";

/** Fills the connect form in Settings with `key` on `model` and presses Connect. */
async function connectInSettings(page: Page, key: string, model: string) {
	await open(page, "/settings");
	const section = modelAccess(page);
	await section.getByRole("button", { name: "Connect an OpenCode API key" }).click();
	await section.getByLabel("API key").fill(key);
	await section.getByRole("combobox", { name: "Model" }).click();
	await page.getByRole("option", { name: model, exact: true }).click();
	await section.getByRole("button", { name: "Connect", exact: true }).click();
}

const connect = (context: BrowserContext, key: string, model: string) =>
	context.request.post("/api/models/opencode", { data: { key, model } });

const NOTHING = { connections: [], defaultPair: null };

describe("the stored key", () => {
	it("is encrypted at rest and appears in no answer to a browser and no log line", async () => {
		const { context } = await owner();
		const page = await context.newPage();
		const key = await openCodeKey();
		const answers: Promise<string>[] = [];
		page.on("response", (response) => answers.push(response.text().catch(() => "")));

		await connectInSettings(page, key, "deepseek-v4.1-flash");
		await modelAccess(page).getByText("Connected", { exact: true }).waitFor();
		await open(page, "/settings");
		answers.push((await context.request.get("/api/models")).text());

		const marker = key.slice("sk-oc-MARKER-".length);
		const bodies = await Promise.all(answers);
		expect(bodies.length).toBeGreaterThan(3);
		for (const body of bodies) expect(body).not.toContain(marker);

		const atRest = await stored(context);
		expect(JSON.parse(atRest)).toMatchObject({
			"connection:opencode": { provider: "opencode", key: { iv: expect.any(String) } },
		});
		expect(atRest).not.toContain(marker);

		expect(await readFile(inject("stageLog"), "utf8")).not.toContain(marker);
	});

	it("belongs to one account: another sees no connection and can't choose it", async () => {
		const alice = await owner();
		const bob = await owner();
		const key = await openCodeKey();
		expect((await connect(alice.context, key, "deepseek-v4.1-flash")).status()).toBe(204);

		await expect(view(bob.context)).resolves.toEqual(NOTHING);
		await expect(stored(bob.context)).resolves.toBe("{}");
		const borrowed = await bob.context.request.put("/api/models/default", {
			data: { connectionId: "opencode", model: "deepseek-v4.1-flash" },
		});
		expect(borrowed.status()).toBe(404);
		const page = await bob.context.newPage();
		await open(page, "/settings");
		await modelAccess(page).getByRole("button", { name: "Connect an OpenCode API key" }).waitFor();

		await expect(openCodeRequests(key)).resolves.toHaveLength(1);
		await expect(view(alice.context)).resolves.toMatchObject({
			connections: [{ id: "opencode", state: "Connected" }],
		});
	});
});

describe("model access without a session", () => {
	it("refuses every request and never reaches OpenCode", async () => {
		const { context } = await newVisitor();
		const key = await openCodeKey();
		const requests = [
			context.request.get("/api/models"),
			connect(context, key, "deepseek-v4.1-flash"),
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
