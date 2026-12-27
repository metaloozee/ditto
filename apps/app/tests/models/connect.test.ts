import { readFile } from "node:fs/promises";

import type { Page } from "playwright";
import { describe, expect, inject, it } from "vite-plus/test";

import { newVisitor, open } from "../auth/visitor.ts";
import { openCodeKey, openCodeRequests } from "./opencode.ts";
import {
	connectOpenCode,
	modelAccess,
	openCodeId,
	openCodePair,
	owner,
	stored,
	view,
} from "./owner.ts";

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
