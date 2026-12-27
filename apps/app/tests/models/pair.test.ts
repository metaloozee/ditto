import type { BrowserContext } from "playwright";
import { describe, expect, it } from "vite-plus/test";

import { OPERATOR_KEY } from "../auth/setup.ts";
import { openCodeRequests } from "./opencode.ts";
import {
	addSpecialist,
	botPath,
	chooseDefault,
	connectKey,
	openCodePair,
	owner,
	post,
} from "./owner.ts";
import { LARGE, requestsWith, SMALL } from "./provider.ts";
import { offerIncluded } from "./workers-ai.ts";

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

async function turnModels(key: string) {
	return (await openCodeRequests(key)).slice(1).map((request) => request.model);
}

describe("a bot's pair", () => {
	it("is the default without an override and its own with one, observed at the upstream", async () => {
		const { context, workspaceId, botId } = await owner();
		const key = await connectKey(context, "deepseek-v4.1-flash");
		const specialist = await addSpecialist(context, workspaceId);
		const pinned = await openCodePair(context, "glm-5.3-flash");
		expect(await setOverride(context, workspaceId, specialist, pinned)).toBe(204);

		expect((await post(context, workspaceId, botId, "Plan my day")).status).toBe(200);
		expect((await post(context, workspaceId, specialist, "Find sources")).status).toBe(200);
		await expect(turnModels(key)).resolves.toEqual(["deepseek-v4.1-flash", "glm-5.3-flash"]);

		await chooseDefault(context, await openCodePair(context, "glm-5.3"));
		expect((await post(context, workspaceId, botId, "And tomorrow?")).status).toBe(200);
		expect((await post(context, workspaceId, specialist, "More sources")).status).toBe(200);
		await expect(turnModels(key)).resolves.toEqual([
			"deepseek-v4.1-flash",
			"glm-5.3-flash",
			"glm-5.3",
			"glm-5.3-flash",
		]);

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
		const pinned = await openCodePair(alice.context, "glm-5.3-flash");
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

	it("can be one included model while another bot's is a different one", async () => {
		const { context, workspaceId, botId } = await owner();
		await offerIncluded(context, [LARGE, SMALL]);
		await chooseDefault(context, { connectionId: "included", model: LARGE });
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const small = { connectionId: "included", model: SMALL };
		expect(await setOverride(context, workspaceId, writer, small)).toBe(204);
		const unlisted = { connectionId: "included", model: "studio-unheard-of" };
		expect(await setOverride(context, workspaceId, writer, unlisted)).not.toBe(204);

		const before = (await requestsWith(OPERATOR_KEY)).length;
		await post(context, workspaceId, botId, "Plan my day");
		await post(context, workspaceId, writer, "Draft it");
		const sent = (await requestsWith(OPERATOR_KEY)).slice(before);
		expect(sent.map(({ model }) => model)).toEqual([LARGE, SMALL]);
	});
});
