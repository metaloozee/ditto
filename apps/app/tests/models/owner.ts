import type { BrowserContext, BrowserContextOptions, Page, WebSocketRoute } from "playwright";
import { expect } from "vite-plus/test";

import type { LoggedMessage } from "../../src/bot-rpc.ts";
import type { Pair } from "../../src/lib/model-access.ts";
import type { BotFaults, CredentialsFaults, HoldPoint } from "../../src/lib/test-stage.ts";
import type { GitHubIdentity } from "../auth/fake-upstream.ts";
import { signInWithGitHub, gitHubUser, keepSignedIn, newVisitorContext } from "../auth/visitor.ts";
import { openCodeKey } from "./opencode.ts";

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

export const PROBE = "Reply with exactly one word: pong";

export const botPath = (workspaceId: string, botId: string) =>
	`/api/workspaces/${workspaceId}/bots/${botId}`;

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

export async function view(context: BrowserContext) {
	const response = await context.request.get("/api/models");
	expect(response.status()).toBe(200);
	return response.json() as Promise<unknown>;
}

export async function stored(context: BrowserContext) {
	const response = await context.request.get("/api/models/__test/stored");
	expect(response.status()).toBe(200);
	return response.text();
}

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

export async function botStored(context: BrowserContext, workspaceId: string, botId: string) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/__test/stored`);
	expect(response.status()).toBe(200);
	return (await response.json()) as Record<string, unknown>;
}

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

export async function botConversation(context: BrowserContext, workspaceId: string, botId: string) {
	const response = await context.request.get(`${botPath(workspaceId, botId)}/__test/conversation`);
	expect(response.status()).toBe(200);
	return (await response.json()) as {
		log: LoggedMessage[];
		transcript: { role: string; text: string }[];
	};
}

export async function evictBot(context: BrowserContext, workspaceId: string, botId: string) {
	const evicted = await context.request.post(`${botPath(workspaceId, botId)}/__test/evict`);
	expect(evicted.status()).toBe(204);
}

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

export async function holdBot(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	point: HoldPoint,
) {
	const gate = `${botPath(workspaceId, botId)}/__test/${point}`;
	const hold = async (held: boolean) => {
		const set = await context.request.put(gate, { data: { hold: held } });
		expect(set.status()).toBe(204);
	};
	await hold(true);
	return {
		reached: () =>
			expect
				.poll(async () => (await context.request.get(gate)).json(), { timeout: 15_000 })
				.toEqual({ waiting: true }),
		release: () => hold(false),
	};
}

export async function writeCredentialsStored(
	context: BrowserContext,
	records: Record<string, unknown>,
) {
	const written = await context.request.put("/api/models/__test/stored", { data: records });
	expect(written.status()).toBe(204);
	const evicted = await context.request.post("/api/apps/__test/evict");
	expect(evicted.status()).toBe(204);
}

export async function failNextOfCredentials(context: BrowserContext, faults: CredentialsFaults) {
	const set = await context.request.put("/api/models/__test/fail-next", { data: faults });
	expect(set.status()).toBe(204);
}

export const modelAccess = (page: Page) => page.getByRole("region", { name: "Model access" });
export const composer = (page: Page) => page.getByRole("textbox", { name: "Message Ditto" });
export const messages = (page: Page) => page.getByLabel("Messages", { exact: true });

export async function send(page: Page, text: string) {
	await composer(page).fill(text);
	await page.getByRole("button", { name: "Send" }).click();
}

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

export async function watchEvery(context: BrowserContext, workspaceId: string, quietMs: number) {
	const set = await context.request.put(`/api/workspaces/${workspaceId}/__test/watch`, {
		data: { quietMs },
	});
	expect(set.status()).toBe(204);
}
