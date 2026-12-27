import { readFile } from "node:fs/promises";

import type { BrowserContext } from "playwright";
import { describe, expect, inject, it } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { ModelConnection } from "../../src/lib/model-connections.ts";
import { CREDENTIALS_ENCRYPTION_KEY } from "../auth/setup.ts";
import { open } from "../auth/visitor.ts";
import {
	clearOpenCodeFault,
	failNextOpenCodeRequest,
	failOpenCode,
	openCodeConversations,
	openCodeKey,
	replyToNextOpenCodeTurn,
} from "./opencode.ts";
import {
	addSpecialist,
	botPath,
	botStored,
	connectKey,
	connections,
	evictBot,
	messages,
	modelAccess,
	openCodeId,
	owner,
	post,
	send,
	stored,
	streamedReply,
	view,
	windowed,
	writeCredentialsStored,
} from "./owner.ts";
import {
	addressOf,
	askToConnect,
	connectProvider,
	LARGE,
	requestsWith,
	SMALL,
} from "./provider.ts";

const NOTHING = { connections: [], defaultPair: null };
const MODEL_GONE =
	"This reply stopped because its model is no longer offered. Choose a model and ask again.";

const markerOf = (key: string) => key.slice("sk-oc-MARKER-".length);

const hostsOf = async (key: string) => (await requestsWith(key)).map(({ host }) => host);

async function turnsOf(context: BrowserContext, workspaceId: string, botId: string) {
	return Object.entries(await botStored(context, workspaceId, botId))
		.flatMap(([name, value]) => (name.startsWith("turn:") ? [value as Turn] : []))
		.sort((a, b) => a.startedAt.localeCompare(b.startedAt));
}

async function useOnBot(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	connectionId: string,
	model: string,
) {
	const chosen = await context.request.put(`${botPath(workspaceId, botId)}/model`, {
		data: { override: { connectionId, model } },
	});
	expect(chosen.status()).toBe(204);
}

async function edit(
	context: BrowserContext,
	id: string,
	change: Partial<Pick<ModelConnection, "name" | "url" | "models">> & { key?: string },
) {
	const now = (await connections(context)).find((each) => each.id === id);
	if (!now) throw new Error(`No connection ${id}`);
	const { name, url, models } = now;
	return context.request.put(`/api/models/${id}`, { data: { name, url, models, ...change } });
}

const listing = (context: BrowserContext, name: string, key: string) =>
	context.request.post("/api/models/listing", {
		data: { kind: "custom", url: addressOf(name), key },
	});

describe("connecting another provider in Settings", () => {
	it("takes a typed model where no list is offered, and a bot answers with it, tools included", async () => {
		const { context, workspaceId, botId } = await owner();
		const page = await context.newPage();
		const key = await openCodeKey();
		await open(page, "/settings?section=models");
		await modelAccess(page).getByRole("button", { name: "Connect a provider" }).click();
		const sheet = page.getByRole("dialog");
		await sheet.getByRole("button", { name: /^Another provider/ }).waitFor();
		expect(await sheet.getByRole("listitem").count()).toBe(2);
		await sheet.getByRole("button", { name: /^Another provider/ }).click();
		await sheet.getByLabel("Address").fill(addressOf("no-list"));
		await sheet.getByLabel("API key").fill(key);
		await sheet.getByRole("button", { name: "Continue" }).click();
		await sheet.getByText("This provider doesn’t list its models.", { exact: false }).waitFor();
		expect(await sheet.getByText("accepted your key", { exact: false }).count()).toBe(0);
		await sheet.getByRole("searchbox", { name: "Models" }).fill(LARGE);
		await page.keyboard.press("Enter");
		await sheet.getByRole("button", { name: "Connect", exact: true }).click();
		await page.getByText("no-list.provider.example is connected").waitFor();
		await modelAccess(page).getByText(LARGE).first().waitFor();

		await replyToNextOpenCodeTurn({ calls: [{ name: "current_time" }] });
		await replyToNextOpenCodeTurn({ deltas: ["It is noon."] });
		const turn = await post(context, workspaceId, botId, "What time is it?");
		expect(streamedReply(turn.body)).toBe("It is noon.");
		const told = (await openCodeConversations(key)).at(-1)?.find(({ role }) => role === "tool");
		expect(told?.text).toMatch(/^\d{4}-\d\d-\d\dT/);
	}, 60_000);

	it("says a wrong key on the key, and stores nothing", async () => {
		const { context } = await owner();
		const page = await context.newPage();
		await open(page, "/settings?section=models");
		await modelAccess(page).getByRole("button", { name: "Connect a provider" }).click();
		const sheet = page.getByRole("dialog");
		await sheet.getByRole("button", { name: /^Another provider/ }).click();
		await sheet.getByLabel("Address").fill(addressOf("studio"));
		await sheet.getByLabel("API key").fill("sk-nobody");
		await sheet.getByRole("button", { name: "Continue" }).click();
		await sheet.getByText("studio.provider.example didn’t accept this key.").waitFor();
		await expect(view(context)).resolves.toEqual(NOTHING);
	});
});

describe("asking a provider for its models", () => {
	it.each([
		["studio", { listed: [LARGE, SMALL], accepted: true }],
		["open-list", { listed: [LARGE, SMALL], accepted: false }],
		["no-list", { listed: "none", accepted: false }],
		["broken-list", { listed: "none", accepted: false }],
		["slow-list", { listed: "none", accepted: false }],
		["redirects", { listed: "none", accepted: false }],
	])("says the key was accepted only when %s proved it", async (name, answer) => {
		const { context } = await owner();
		const asked = await listing(context, name, await openCodeKey());
		expect(asked.status()).toBe(200);
		await expect(asked.json()).resolves.toEqual(answer);
	});

	it("says which of the address and the key is wrong", async () => {
		const { context } = await owner();
		const refused = await listing(context, "studio", "sk-nobody");
		await expect(refused.json()).resolves.toEqual({ failure: "KeyRefused" });
		const silent = await listing(context, "silent", "sk-nobody");
		await expect(silent.json()).resolves.toEqual({ failure: "AddressSilent" });
	});
});

describe("a connection that can't be proved", () => {
	it.each([
		["a wrong key", { key: "sk-nobody" }, "KeyRefused"],
		["an unknown model", { models: windowed(["studio-unheard-of"]) }, "ModelUnknown"],
		["an address nobody answers", { name: "silent" }, "AddressSilent"],
		["an address that redirects", { name: "redirects" }, "AddressSilent"],
	])("is not stored for %s", async (_, asked, failure) => {
		const { context } = await owner();
		const key = await openCodeKey();
		const refused = await askToConnect(context, { key, ...asked });
		expect(refused.status()).toBe(422);
		expect(await refused.text()).toBe(JSON.stringify({ failure }));
		await expect(stored(context)).resolves.toBe("{}");
		expect(await hostsOf(key)).not.toContain("catcher.provider.example");
	});

	it("is not stored while the provider is down", async () => {
		const { context } = await owner();
		const key = await openCodeKey();
		await failNextOpenCodeRequest(key, { status: 503 });
		const refused = await askToConnect(context, { key });
		await expect(refused.json()).resolves.toEqual({ failure: "Unavailable" });
		await expect(stored(context)).resolves.toBe("{}");
	});

	it.each(["http://studio.provider.example/v1", "https://2130706433/v1", "https://[::1]/v1"])(
		"is never tried at %s",
		async (url) => {
			const { context } = await owner();
			const key = await openCodeKey();
			for (const path of ["/api/models", "/api/models/listing"]) {
				const refused = await context.request.post(path, {
					data: { kind: "custom", url, key, models: windowed([LARGE]) },
				});
				expect(refused.status()).toBe(422);
				await expect(refused.json()).resolves.toEqual({ failure: "AddressRefused" });
			}
			await expect(requestsWith(key)).resolves.toEqual([]);
			await expect(stored(context)).resolves.toBe("{}");
		},
	);
});

describe("two connections side by side", () => {
	it("serve different bots, and disconnecting one leaves the other", async () => {
		const { context, workspaceId, botId } = await owner();
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const studio = await connectProvider(context, { name: "studio" });
		const annex = await connectProvider(context, { name: "annex" });
		await useOnBot(context, workspaceId, writer, annex.id, SMALL);

		expect((await post(context, workspaceId, botId, "Plan my day")).body).toContain("completed");
		expect((await post(context, workspaceId, writer, "Draft it")).body).toContain("completed");
		expect((await requestsWith(studio.key)).map(({ host, model }) => [host, model])).toEqual([
			["studio.provider.example", LARGE],
			["studio.provider.example", LARGE],
		]);
		expect((await requestsWith(annex.key)).map(({ host, model }) => [host, model])).toEqual([
			["annex.provider.example", LARGE],
			["annex.provider.example", SMALL],
		]);

		expect((await context.request.delete(`/api/models/${annex.id}`)).status()).toBe(204);
		expect((await post(context, workspaceId, writer, "And now?")).status).toBe(409);
		expect((await post(context, workspaceId, botId, "Still there?")).status).toBe(200);
		await expect(requestsWith(studio.key)).resolves.toHaveLength(3);
		await expect(connections(context)).resolves.toMatchObject([{ id: studio.id }]);
	});
});

describe("a provider's key", () => {
	it("is sealed, and stays out of answers, logs and every other host", async () => {
		const { context, workspaceId, botId } = await owner();
		const { id, key } = await connectProvider(context);
		const marker = markerOf(key);
		const catcher = `${inject("upstreamUrl")}/catcher.provider.example/v1/chat/completions`;
		await failNextOpenCodeRequest(key, { status: 307, location: catcher });
		const redirected = await post(context, workspaceId, botId, "Follow me.");
		expect(redirected.body).toContain('"status":"failed"');

		const body = { error: { message: `Nothing for ${key} here` } };
		await failNextOpenCodeRequest(key, { status: 400, body });
		const refused = await post(context, workspaceId, botId, "Say it back.");
		expect(refused.body).toContain('"status":"failed"');

		expect(new Set(await hostsOf(key))).toEqual(new Set(["studio.provider.example"]));
		const seen = [
			redirected.body,
			refused.body,
			await stored(context),
			JSON.stringify(await botStored(context, workspaceId, botId)),
			JSON.stringify(await view(context)),
			await (await context.request.get(`/api/models/${id}/listing`)).text(),
			await readFile(inject("stageLog"), "utf8"),
		];
		for (const text of seen) expect(text).not.toContain(marker);
	});
});

describe("a turn on another provider", () => {
	it.each([
		{ fault: { status: 429 }, interruption: "Throttled" },
		{ fault: { status: 503 }, interruption: "Unavailable" },
	])(
		"waits through a $fault.status and carries on by itself, even after an eviction",
		async ({ fault, interruption }) => {
			const { context, workspaceId, botId } = await owner();
			const { key } = await connectProvider(context);
			await failOpenCode(key, fault);
			await post(context, workspaceId, botId, "Write the brief.");
			await expect(turnsOf(context, workspaceId, botId)).resolves.toMatchObject([
				{ status: "interrupted", interruption },
			]);
			await evictBot(context, workspaceId, botId);
			await replyToNextOpenCodeTurn({ deltas: ["All done."] });
			await clearOpenCodeFault(key);
			await expect
				.poll(() => turnsOf(context, workspaceId, botId), { timeout: 20_000 })
				.toMatchObject([{ status: "completed", reply: "All done." }]);
		},
		60_000,
	);

	it("waits for a new key once the old one is refused, then carries on", async () => {
		const { context, workspaceId, botId } = await owner();
		const { id, key } = await connectProvider(context);
		await failOpenCode(key, { status: 401 });
		await post(context, workspaceId, botId, "Write the brief.");
		await expect(connections(context)).resolves.toMatchObject([{ trouble: "ReconnectNeeded" }]);

		const wrong = await edit(context, id, { key: "sk-nobody" });
		await expect(wrong.json()).resolves.toEqual({ failure: "KeyRefused" });
		const newer = await openCodeKey();
		await replyToNextOpenCodeTurn({ deltas: ["All done."] });
		expect((await edit(context, id, { key: newer })).status()).toBe(204);
		await expect
			.poll(() => turnsOf(context, workspaceId, botId), { timeout: 20_000 })
			.toMatchObject([{ status: "completed", reply: "All done." }]);
		expect((await connections(context))[0]).not.toHaveProperty("trouble");
	}, 60_000);

	it("answers when the provider leaves out its usage", async () => {
		const { context, workspaceId, botId } = await owner();
		await connectProvider(context);
		await replyToNextOpenCodeTurn({ deltas: ["Noted."], withoutUsage: true });
		const turn = await post(context, workspaceId, botId, "Remember the invoices.");
		expect(streamedReply(turn.body)).toBe("Noted.");
		expect(turn.body).toContain('"status":"completed"');
	});

	it("never takes a stream that was cut off for a finished reply", async () => {
		const { context, workspaceId, botId } = await owner();
		await connectProvider(context);
		await replyToNextOpenCodeTurn({ deltas: ["Half done."], cut: true });
		await post(context, workspaceId, botId, "Write the brief.");
		const [turn] = await turnsOf(context, workspaceId, botId);
		expect(turn).toMatchObject({ reply: "Half done." });
		expect(turn?.status).not.toBe("completed");
	});

	it("compacts within the context window its owner set", async () => {
		const { context, workspaceId, botId } = await owner();
		const { key } = await connectProvider(context, { contextWindow: 32_000 });
		const first = "The task is PLAT-482. Start with the March invoices.";
		const notes = "the invoices reconcile ".repeat(1_250);
		for (const message of [first, notes, notes]) {
			await replyToNextOpenCodeTurn({ deltas: ["Noted."], usage: { input: 18_000 } });
			expect((await post(context, workspaceId, botId, message)).body).toContain("completed");
		}
		const before = (await openCodeConversations(key)).length;
		await replyToNextOpenCodeTurn({ deltas: ["Reconciling the March invoices."] });
		await replyToNextOpenCodeTurn({ deltas: ["Next: April."] });
		const turn = await post(context, workspaceId, botId, `What's next? ${notes}`);
		expect(streamedReply(turn.body)).toBe("Next: April.");
		const [, asked] = (await openCodeConversations(key)).slice(before);
		const carried = asked?.map(({ text }) => text).join("\n");
		expect(carried).toContain("Reconciling the March invoices.");
		expect(carried).not.toContain(first);
	}, 60_000);
});

describe("editing a connection", () => {
	it("asks for the key again when the address changes, and proves it there", async () => {
		const { context, workspaceId, botId } = await owner();
		const { id, key } = await connectProvider(context);
		const kept = await edit(context, id, { url: addressOf("annex") });
		await expect(kept.json()).resolves.toEqual({ failure: "KeyRefused" });
		await expect(connections(context)).resolves.toMatchObject([{ url: addressOf("studio") }]);
		expect(await hostsOf(key)).toEqual(["studio.provider.example"]);

		const newer = await openCodeKey();
		const moved = await edit(context, id, { url: addressOf("annex"), key: newer, name: "Annex" });
		expect(moved.status()).toBe(204);
		expect((await post(context, workspaceId, botId, "Hello?")).status).toBe(200);
		expect(await hostsOf(newer)).toEqual(["annex.provider.example", "annex.provider.example"]);
		await expect(connections(context)).resolves.toMatchObject([
			{ id, name: "Annex", url: addressOf("annex") },
		]);
	});

	it("ends a waiting reply whose model was taken out, says so, and moves nothing", async () => {
		const { context, workspaceId, botId } = await owner();
		const page = await context.newPage();
		const { id, key } = await connectProvider(context);
		await useOnBot(context, workspaceId, botId, id, SMALL);
		await failOpenCode(key, { status: 429 });
		await open(page, "/");
		await send(page, "Write the brief.");
		await messages(page).getByText("Limit reached", { exact: true }).waitFor();

		expect((await edit(context, id, { models: windowed([LARGE]) })).status()).toBe(204);
		await messages(page).getByText(MODEL_GONE).waitFor();
		await clearOpenCodeFault(key);
		await expect
			.poll(() => turnsOf(context, workspaceId, botId))
			.toMatchObject([{ status: "failed", problem: MODEL_GONE, pair: { model: SMALL } }]);
		expect((await post(context, workspaceId, botId, "Again?")).status).toBe(409);
	}, 60_000);

	it("leaves no default behind when the default model is taken out", async () => {
		const { context, workspaceId, botId } = await owner();
		const { id } = await connectProvider(context);
		await expect(view(context)).resolves.toMatchObject({
			defaultPair: { connectionId: id, model: LARGE },
		});
		expect((await edit(context, id, { models: windowed([SMALL]) })).status()).toBe(204);
		await expect(view(context)).resolves.toMatchObject({ defaultPair: null });
		expect((await post(context, workspaceId, botId, "Hello?")).status).toBe(409);
	});
});

describe("an OpenCode key connected before connections had an address", () => {
	it("still answers without reconnecting, and can be edited", async () => {
		const { context, accountId, workspaceId, botId } = await owner();
		const key = await openCodeKey();
		await writeCredentialsStored(context, {
			"connection:opencode": {
				provider: "opencode",
				key: await sealedAsBefore(accountId, key),
				connectedAt: "2026-12-01T09:00:00.000Z",
			},
			defaultPair: { connectionId: "opencode", model: "glm-5.3" },
		});
		expect(await openCodeId(context)).toBe("opencode");
		expect((await post(context, workspaceId, botId, "Are you there?")).body).toContain("completed");
		expect((await edit(context, "opencode", { name: "Work" })).status()).toBe(204);
		expect((await post(context, workspaceId, botId, "And now?")).body).toContain("completed");
		expect((await requestsWith(key)).map(({ host, model }) => [host, model])).toEqual([
			["opencode.ai", "glm-5.3"],
			["opencode.ai", "glm-5.3"],
		]);

		await connectKey(context);
		await expect(connections(context)).resolves.toMatchObject([
			{ id: "opencode", name: "Work" },
			{ kind: "opencode" },
		]);
	});
});

async function sealedAsBefore(accountId: string, key: string) {
	const encode = (text: string) => new TextEncoder().encode(text);
	const base64 = (bytes: ArrayBuffer | Uint8Array<ArrayBuffer>) =>
		Buffer.from(new Uint8Array(bytes)).toString("base64");
	const digest = await crypto.subtle.digest("SHA-256", encode(CREDENTIALS_ENCRYPTION_KEY));
	const secret = await crypto.subtle.importKey("raw", digest, "AES-GCM", false, ["encrypt"]);
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const scope = { name: "AES-GCM", iv, additionalData: encode(`${accountId}:opencode`) };
	return { iv: base64(iv), data: base64(await crypto.subtle.encrypt(scope, secret, encode(key))) };
}
