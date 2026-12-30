import type { BrowserContext, BrowserContextOptions, Page, WebSocketRoute } from "playwright";
import { expect } from "vite-plus/test";

import type { LoggedMessage } from "../../src/bot-rpc.ts";
import type { Pair } from "../../src/lib/model-access.ts";
import type { ModelConnection } from "../../src/lib/model-connections.ts";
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

const OPENCODE_MODELS = ["deepseek-v4.1-flash", "glm-5.3", "glm-5.3-flash", "gpt-6-luna"];

export const windowed = (ids: readonly string[], contextWindow = 128_000) =>
	ids.map((id) => ({ id, contextWindow }));

export const connectOpenCode = (
	context: BrowserContext,
	key: string,
	model = "deepseek-v4.1-flash",
	contextWindow?: number,
) =>
	context.request.post("/api/models", {
		data: {
			kind: "opencode",
			url: "",
			key,
			models: windowed([...new Set([model, ...OPENCODE_MODELS])], contextWindow),
		},
	});

export async function connectKey(
	context: BrowserContext,
	model?: string,
	contextWindow?: number,
): Promise<string> {
	const key = await openCodeKey();
	const connected = await connectOpenCode(context, key, model, contextWindow);
	expect(connected.status()).toBe(201);
	return key;
}

export async function connections(context: BrowserContext): Promise<ModelConnection[]> {
	const response = await context.request.get("/api/models");
	expect(response.status()).toBe(200);
	return ((await response.json()) as { connections: ModelConnection[] }).connections;
}

export async function openCodeId(context: BrowserContext): Promise<string> {
	const connection = (await connections(context)).find((each) => each.kind === "opencode");
	if (!connection) throw new Error("This owner has no OpenCode connection");
	return connection.id;
}

export const openCodePair = async (
	context: BrowserContext,
	model = "deepseek-v4.1-flash",
): Promise<Pair> => ({ connectionId: await openCodeId(context), model });

export async function disconnectOpenCode(context: BrowserContext) {
	const gone = await context.request.delete(`/api/models/${await openCodeId(context)}`);
	expect(gone.status()).toBe(204);
}

export async function replaceKey(context: BrowserContext): Promise<string> {
	const [connection] = await connections(context);
	if (!connection) throw new Error("This owner has no connection");
	const { id, name, url, models } = connection;
	const key = await openCodeKey();
	const saved = await context.request.put(`/api/models/${id}`, {
		data: { name, url, models, key },
	});
	expect(saved.status()).toBe(204);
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

export async function pauseErase(
	context: BrowserContext,
	workspaceId: string,
	botId: string,
	ms: number,
) {
	const set = await context.request.put(`${botPath(workspaceId, botId)}/__test/pause-erase`, {
		data: { ms },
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

interface DeskState {
	unread: string[];
}

export function deskFrames(page: Page): DeskState[] {
	const frames: DeskState[] = [];
	page.on("websocket", (socket) => {
		if (!socket.url().endsWith("/desk")) return;
		socket.on("framereceived", ({ payload }) => {
			const sent = JSON.parse(String(payload)) as { type?: string } & DeskState;
			if (sent.type === "desk") frames.push(sent);
		});
	});
	return frames;
}

export function reportedReads(page: Page, botId: string): number[] {
	const positions: number[] = [];
	page.on("request", (request) => {
		if (!request.url().endsWith(`/bots/${botId}/read`)) return;
		positions.push((request.postDataJSON() as { position: number }).position);
	});
	return positions;
}

export const setVisibility = (page: Page, visibilityState: "visible" | "hidden") =>
	page.evaluate((state) => {
		Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
		document.dispatchEvent(new Event("visibilitychange"));
	}, visibilityState);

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
