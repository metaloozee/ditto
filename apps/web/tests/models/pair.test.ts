import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import { openCodeRequests } from "./opencode.ts";
import { addSpecialist, botPath, chooseDefault, connectKey, owner, post } from "./owner.ts";

async function setOverride(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	override: unknown,
) {
	const response = await context.request.put(`${botPath(workspaceId, botId)}/model`, {
		data: { override },
	});
	return response.status();
}

async function override(context: BrowserContext, workspaceId: string, botId: string) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/model`);
	return { status: response.status(), body: (await response.json()) as unknown };
}

/** The model each turn named at the upstream, after the connect check. */
async function turnModels(key: string) {
	return (await openCodeRequests(key)).slice(1).map((request) => request.model);
}

describe("a bot's pair", () => {
	it("is the default without an override and its own with one, observed at the upstream", async () => {
		const { context, workspaceId, botId } = await owner();
		const key = await connectKey(context, "deepseek-v4.1-flash");
		const specialist = await addSpecialist(context, workspaceId);
		const pinned = { connectionId: "opencode", model: "glm-5.3-flash" };
		expect(await setOverride(context, workspaceId, specialist, pinned)).toBe(204);

		expect((await post(context, workspaceId, botId, "Plan my day")).status).toBe(200);
		expect((await post(context, workspaceId, specialist, "Find sources")).status).toBe(200);
		await expect(turnModels(key)).resolves.toEqual(["deepseek-v4.1-flash", "glm-5.3-flash"]);

		// A new default reaches only the bot that inherits it.
		await chooseDefault(context, { connectionId: "opencode", model: "glm-5.3" });
		expect((await post(context, workspaceId, botId, "And tomorrow?")).status).toBe(200);
		expect((await post(context, workspaceId, specialist, "More sources")).status).toBe(200);
		await expect(turnModels(key)).resolves.toEqual([
			"deepseek-v4.1-flash",
			"glm-5.3-flash",
			"glm-5.3",
			"glm-5.3-flash",
		]);

		// Clearing the override hands the bot back to the default.
		expect(await setOverride(context, workspaceId, specialist, null)).toBe(204);
		await expect(override(context, workspaceId, specialist)).resolves.toEqual({
			status: 200,
			body: { override: null },
		});
		expect((await post(context, workspaceId, specialist, "Once more")).status).toBe(200);
		await expect(turnModels(key)).resolves.toHaveLength(5);
		expect((await turnModels(key)).at(-1)).toBe("glm-5.3");
	});
	it("keeps one account's override from another account", async () => {
		const alice = await owner();
		const bob = await owner();
		await Promise.all([connectKey(alice.context), connectKey(bob.context)]);
		const pinned = { connectionId: "opencode", model: "glm-5.3-flash" };
		expect(await setOverride(alice.context, alice.workspaceId, alice.botId, pinned)).toBe(204);

		for (const workspaceId of [alice.workspaceId, bob.workspaceId]) {
			await expect(override(bob.context, workspaceId, alice.botId)).resolves.toMatchObject({
				status: 404,
			});
			await expect(setOverride(bob.context, workspaceId, alice.botId, null)).resolves.toBe(404);
		}
		await expect(override(alice.context, alice.workspaceId, alice.botId)).resolves.toEqual({
			status: 200,
			body: { override: pinned },
		});
	});
});
