import type { BrowserContext, Page } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import { newVisitor, open } from "../auth/visitor.ts";
import { openCodeRequests } from "./opencode.ts";
import { connectKey, modelAccess, owner, post, stored, view } from "./owner.ts";

/** Presses Disconnect on the OpenCode row in Settings and confirms it. */
async function disconnectInSettings(page: Page) {
	await open(page, "/settings");
	await modelAccess(page).getByRole("button", { name: "Disconnect OpenCode" }).click();
	const confirm = page.getByRole("dialog", { name: "Disconnect OpenCode?" });
	await confirm.getByRole("button", { name: "Disconnect", exact: true }).click();
	await confirm.waitFor({ state: "hidden" });
}

const disconnect = (context: BrowserContext) => context.request.delete("/api/models/opencode");

const markerOf = (key: string) => key.slice("sk-oc-MARKER-".length);
const NOTHING = { connections: [], defaultPair: null };

describe("disconnecting OpenCode in Settings", () => {
	it("asks first, then shows no connection and forgets the stored key", async () => {
		const { context } = await owner();
		const page = await context.newPage();
		const key = await connectKey(context);

		await disconnectInSettings(page);
		await modelAccess(page).getByRole("button", { name: "Connect an OpenCode API key" }).waitFor();
		await expect(
			modelAccess(page).getByRole("button", { name: "Disconnect OpenCode" }).count(),
		).resolves.toBe(0);

		await expect(view(context)).resolves.toEqual(NOTHING);
		const atRest = await stored(context);
		expect(atRest).not.toContain("connection:opencode");
		expect(atRest).not.toContain(markerOf(key));

		await open(page, "/settings");
		await modelAccess(page).getByRole("button", { name: "Connect an OpenCode API key" }).waitFor();
	});
});

describe("after a disconnect", () => {
	it("refuses a turn without calling the upstream", async () => {
		const { context, workspaceId, botId } = await owner();
		const key = await connectKey(context);
		expect((await post(context, workspaceId, botId, "Before")).status).toBe(200);
		const before = await openCodeRequests(key);
		expect(before).toHaveLength(2);

		expect((await disconnect(context)).status()).toBe(204);
		const refused = await post(context, workspaceId, botId, "After");
		expect(refused.status).toBe(409);
		expect(JSON.parse(refused.body)).toEqual({ error: "Connect a model in Settings first" });
		await expect(openCodeRequests(key)).resolves.toEqual(before);
	});
});

describe("another account", () => {
	it("cannot disconnect this owner's connection", async () => {
		const alice = await owner();
		const bob = await owner();
		const key = await connectKey(alice.context);
		const anonymous = await newVisitor();

		expect((await disconnect(bob.context)).status()).toBe(404);
		expect((await disconnect(anonymous.context)).status()).toBe(401);

		await expect(view(alice.context)).resolves.toMatchObject({
			connections: [{ id: "opencode", state: "Connected" }],
		});
		const { status } = await post(alice.context, alice.workspaceId, alice.botId, "Still here?");
		expect(status).toBe(200);
		await expect(openCodeRequests(key)).resolves.toHaveLength(2);
	});
});
