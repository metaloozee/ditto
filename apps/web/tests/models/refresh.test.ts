import { readFile } from "node:fs/promises";

import type { BrowserContext } from "playwright";
import { describe, expect, inject, it } from "vite-plus/test";

import {
	chatgptCredential,
	chatgptRefreshes,
	chatgptRequests,
	markerOf,
	planNextRefresh,
	releaseRefresh,
} from "./chatgpt.ts";
import { addSpecialist, botPath, owner, post } from "./owner.ts";

/** A signed-in owner with their Chief of Staff and one specialist. */
async function ownerOfTwo() {
	const signedIn = await owner();
	const specialist = await addSpecialist(signedIn.context, signedIn.workspaceId);
	return { ...signedIn, bots: [signedIn.botId, specialist] as const };
}

/** Imports a ChatGPT plan sign-in whose access token has already expired. */
async function importExpired(context: BrowserContext) {
	const credential = await chatgptCredential({ expired: true });
	const imported = await context.request.post("/api/models/chatgpt", { data: { credential } });
	expect(imported.status()).toBe(204);
	return credential;
}

async function chatgptState(context: BrowserContext) {
	const response = await context.request.get("/api/models");
	const { connections } = (await response.json()) as { connections: { state: string }[] };
	return connections[0]?.state;
}

const rotationCount = (refresh: string) => chatgptRefreshes(refresh).then((all) => all.length);

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("an expired ChatGPT plan token", () => {
	it("is rotated once for two bots asking together, and both turns succeed", async () => {
		const { context, workspaceId, bots } = await ownerOfTwo();
		const credential = await importExpired(context);
		await planNextRefresh({ hold: true });

		const turns = bots.map((botId) => post(context, workspaceId, botId, "Draft the update."));
		await expect.poll(() => rotationCount(credential.refresh)).toBe(1);
		await expect.poll(() => chatgptState(context)).toBe("Refreshing");
		// Both bots are waiting now; the second joins the rotation in flight.
		await pause(1000);
		await releaseRefresh();

		for (const turn of await Promise.all(turns)) {
			expect(turn.status).toBe(200);
			expect(turn.body).toContain('"status":"completed"');
		}
		const [rotation] = await chatgptRefreshes(credential.refresh);
		expect(rotation).toMatchObject({
			presented: credential.refresh,
			clientId: credential.clientId,
			resource: "https://api.openai.com/v1",
		});
		await expect(chatgptRequests(credential.access)).resolves.toEqual([]);
		await expect(chatgptRequests(rotation?.issued?.access ?? "none")).resolves.toHaveLength(2);
		await expect(chatgptState(context)).resolves.toBe("Connected");
		// The replacement was kept: a later turn needs no rotation.
		expect((await post(context, workspaceId, bots[0], "And again.")).status).toBe(200);
		await expect(rotationCount(credential.refresh)).resolves.toBe(1);
	});

	it("saves the replacement before answering either bot, so an eviction between the two loses nothing", async () => {
		const { context, workspaceId, bots } = await ownerOfTwo();
		const credential = await importExpired(context);
		const evicting = await context.request.post("/api/models/__test/evict-after-rotation");
		expect(evicting.status()).toBe(204);
		await planNextRefresh({ hold: true });

		const turns = bots.map((botId) => post(context, workspaceId, botId, "Draft the update."));
		await expect.poll(() => rotationCount(credential.refresh)).toBe(1);
		await pause(1000);
		await releaseRefresh();

		// The object was dropped before it answered; the bots asked again and got the saved token.
		for (const turn of await Promise.all(turns)) {
			expect(turn.status).toBe(200);
			expect(turn.body).toContain('"status":"completed"');
		}
		const rotations = await chatgptRefreshes(credential.refresh);
		expect(rotations).toHaveLength(1);
		await expect(chatgptRequests(rotations[0]?.issued?.access ?? "none")).resolves.toHaveLength(2);
		await expect(chatgptState(context)).resolves.toBe("Connected");
	});

	it("never hands the Bot a refresh token, the original or its replacement", async () => {
		const { context, workspaceId, bots } = await ownerOfTwo();
		const credential = await importExpired(context);

		const turn = await post(context, workspaceId, bots[0], "Summarize my week.");
		expect(turn.status).toBe(200);
		const [rotation] = await chatgptRefreshes(credential.refresh);
		const replacement = rotation?.issued?.refresh ?? "";
		expect(replacement).toContain("MARKER");
		const markers = [markerOf(credential.refresh), markerOf(replacement)];

		const botAtRest = await (
			await context.request.get(`${botPath(workspaceId, bots[0])}/__test/stored`)
		).text();
		expect(botAtRest).toContain('"status":"completed"');
		const atRest = await (await context.request.get("/api/models/__test/stored")).text();
		const view = await (await context.request.get("/api/models")).text();
		const log = await readFile(inject("stageLog"), "utf8");
		for (const marker of markers) {
			for (const seen of [turn.body, botAtRest, atRest, view, log]) {
				expect(seen).not.toContain(marker);
			}
		}
	});
});
