// A signed-in owner on the test stage, and what the model tests do as one.

import type { BrowserContext, BrowserContextOptions, Page, WebSocketRoute } from "playwright";
import { expect } from "vite-plus/test";

import type { LoggedMessage } from "../../src/bot-rpc.ts";
import type { Pair } from "../../src/lib/model-access.ts";
import type { BotFaults, CredentialsFaults } from "../../src/lib/test-stage.ts";
import type { GitHubIdentity } from "../auth/fake-upstream.ts";
import { signInWithGitHub, gitHubUser, keepSignedIn, newVisitorContext } from "../auth/visitor.ts";
import { openCodeKey } from "./opencode.ts";

/**
 * A signed-in owner, as `user` on a browser with `options`, who has opened their personal
 * workspace: their account ID, the workspace and its Chief of Staff's ID.
 */
export async function owner({
	user = gitHubUser(),
	...options
}: BrowserContextOptions & { user?: GitHubIdentity } = {}) {
	const context = await newVisitorContext(options);
	await signInWithGitHub(context, user);
	keepSignedIn(context);
	const opened = await context.request.post("/api/workspaces/open");
	expect(opened.status()).toBe(200);
	const { workspaceId, chiefOfStaff } = (await opened.json()) as {
		workspaceId: string;
		chiefOfStaff: { id: string };
	};
	const session = await context.request.get("/api/auth/get-session");
	const { user: account } = (await session.json()) as { user: { id: string } };
	return { context, user, accountId: account.id, workspaceId, botId: chiefOfStaff.id };
}

/** What every Credentials probe asks, and the key check on connect too. */
export const PROBE = "Reply with exactly one word: pong";

export const botPath = (workspaceId: string, botId: string) =>
	`/api/workspaces/${workspaceId}/bots/${botId}`;

/** Connects a fresh OpenCode key on `model`, which becomes the default pair if none is. */
export async function connectKey(context: BrowserContext, model = "deepseek-v4.1-flash") {
	const key = await openCodeKey();
	const connected = await context.request.post("/api/models/opencode", { data: { key, model } });
	expect(connected.status()).toBe(204);
	return key;
}

export async function chooseDefault(context: BrowserContext, pair: Pair) {
	const chosen = await context.request.put("/api/models/default", { data: pair });
	expect(chosen.status()).toBe(204);
}

/** The account's model access, as `GET /api/models` answers it. */
export async function view(context: BrowserContext) {
	const response = await context.request.get("/api/models");
	expect(response.status()).toBe(200);
	return response.json() as Promise<unknown>;
}

/** Everything the account's Credentials object stores, as the raw JSON text. */
export async function stored(context: BrowserContext) {
	const response = await context.request.get("/api/models/__test/stored");
	expect(response.status()).toBe(200);
	return response.text();
}

/** Sends `message` straight to the bot, as a script would, and answers the whole response. */
export async function post(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	message: string,
) {
	const response = await context.request.post(`${botPath(workspaceId, botId)}/turns`, {
		data: { message },
	});
	return { status: response.status(), body: await response.text() };
}

/** The reply a turn's SSE stream carried: its deltas, joined. */
export function streamedReply(body: string): string {
	return body
		.split("\n\n")
		.flatMap((event) => {
			if (!event.startsWith("data: ")) return [];
			const sent: unknown = JSON.parse(event.slice("data: ".length));
			return typeof sent === "object" &&
				sent !== null &&
				"type" in sent &&
				sent.type === "delta" &&
				"text" in sent &&
				typeof sent.text === "string"
				? [sent.text]
				: [];
		})
		.join("");
}

/** Everything the bot's object stores, exactly as stored. */
export async function botStored(context: BrowserContext, workspaceId: string, botId: string) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/__test/stored`);
	expect(response.status()).toBe(200);
	return (await response.json()) as Record<string, unknown>;
}

/** Stores `records` in the bot's object as they are, as an earlier version of the Bot would have. */
export async function writeBotStored(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	records: Record<string, unknown>,
) {
	const written = await context.request.put(`${botPath(workspaceId, botId)}/__test/stored`, {
		data: records,
	});
	expect(written.status()).toBe(204);
}

/** Ditto's log of the bot's conversation, and Pi's transcript as the model sees it. */
export async function botConversation(context: BrowserContext, workspaceId: string, botId: string) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/__test/conversation`);
	expect(response.status()).toBe(200);
	return (await response.json()) as {
		log: LoggedMessage[];
		transcript: { role: string; text: string }[];
	};
}

/** Drops the bot's live instance, as an eviction would. */
export async function evictBot(context: BrowserContext, workspaceId: string, botId: string) {
	const evicted = await context.request.post(`${botPath(workspaceId, botId)}/__test/evict`);
	expect(evicted.status()).toBe(204);
}

/** Has the bot's next calls of each kind fail, as many as `faults` says. */
export async function failNext(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	faults: BotFaults,
) {
	const set = await context.request.put(`${botPath(workspaceId, botId)}/__test/fail-next`, {
		data: faults,
	});
	expect(set.status()).toBe(204);
}

/** Has the account's Credentials object fail its next calls of each kind, as many as `faults` says. */
export async function failNextOfCredentials(context: BrowserContext, faults: CredentialsFaults) {
	const set = await context.request.put("/api/models/__test/fail-next", { data: faults });
	expect(set.status()).toBe(204);
}

export const modelAccess = (page: Page) => page.getByRole("region", { name: "Model access" });
export const composer = (page: Page) => page.getByRole("textbox", { name: "Message Ditto" });
export const messages = (page: Page) => page.getByLabel("Messages", { exact: true });

/** Types `text` into the composer and presses Send. */
export async function send(page: Page, text: string) {
	await composer(page).fill(text);
	await page.getByRole("button", { name: "Send" }).click();
}

/**
 * Lets the test cut `page`'s conversation socket and keep it from coming back until restored,
 * as a network that drops would.
 */
export async function cuttable(page: Page) {
	let down = false;
	const live = new Set<WebSocketRoute>();
	await page.routeWebSocket(/\/bots\/[a-z0-9-]+\/socket/, (socket) => {
		if (down) {
			void socket.close();
			return;
		}
		socket.connectToServer();
		live.add(socket);
		socket.onClose(() => live.delete(socket));
	});
	return {
		async cut() {
			down = true;
			await Promise.all([...live].map((socket) => socket.close()));
			live.clear();
		},
		restore() {
			down = false;
		},
	};
}

/** Adds a bot named `name` to the workspace's membership, standing in for specialist creation. */
export async function addSpecialist(
	context: BrowserContext,
	workspaceId: string,
	name = "Researcher",
) {
	const id = `bot-${crypto.randomUUID()}`;
	const added = await context.request.post(`/api/workspaces/${workspaceId}/__test/members`, {
		data: { id, name },
	});
	expect(added.status()).toBe(204);
	return id;
}

/** Deletes bot `botId` as the owner does: the answer's status and body. */
export async function deleteBot(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	shown: string[] = [],
) {
	const answer = await context.request.delete(botPath(workspaceId, botId), { data: { shown } });
	const body: unknown = await answer.json().catch(() => null);
	return { status: answer.status(), body };
}

/**
 * Has the workspace look after its tasks from now on as if `quietMs` were the ten minutes a task
 * may go without progress.
 */
export async function watchEvery(context: BrowserContext, workspaceId: string, quietMs: number) {
	const set = await context.request.put(`/api/workspaces/${workspaceId}/__test/watch`, {
		data: { quietMs },
	});
	expect(set.status()).toBe(204);
}
