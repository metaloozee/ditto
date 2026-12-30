import { createHmac } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import { beforeEach, expect, it, vi } from "vite-plus/test";

import type { AuthEnv } from "../src/lib/auth.ts";

const migrations = new URL("../drizzle/", import.meta.url);
const appUrl = "http://localhost:1338";
const secret = "test-only-secret-not-for-any-real-stage";

type D1 = AuthEnv["DB"];
type D1Statement = ReturnType<D1["prepare"]>;

let sqlite: DatabaseSync;
let queries: string[];
let isD1Down: boolean;
let reached: string[];
let gateway: (request: Request) => Promise<Response | undefined>;

function statement(sql: string, values: SQLInputValue[] = []): D1Statement {
	const rows = (asArrays: boolean) => {
		queries.push(sql);
		if (isD1Down && sql.includes("personal_workspace")) throw new Error("D1 is unreachable");
		const prepared = sqlite.prepare(sql);
		prepared.setReturnArrays(asArrays);
		return prepared.all(...values);
	};
	return {
		bind: (...bound: SQLInputValue[]) => statement(sql, bound),
		all: async () => ({ results: rows(false) }),
		run: async () => ({ results: rows(false) }),
		raw: async () => rows(true),
	} as D1Statement;
}

vi.mock("cloudflare:workers", () => ({
	env: {
		DB: {
			prepare: (sql: string) => statement(sql),
			batch: (statements: D1Statement[]) => Promise.all(statements.map((each) => each.all())),
		},
		WORKSPACE: {
			getByName: (name: string) => ({
				fetch: async () => {
					reached.push(name);
					return new Response("reached");
				},
				open: async (workspaceId: string) => ({ workspaceId }),
			}),
		},
		BETTER_AUTH_URL: appUrl,
		BETTER_AUTH_SECRET: secret,
	},
	waitUntil: () => {},
}));

async function startIsolate() {
	vi.resetModules();
	({ workspaceGateway: gateway } = await import("../src/lib/workspace-gateway.server.ts"));
}

function addAccount(id: string, workspaceId?: string) {
	const nextWeek = Date.now() + 7 * 24 * 60 * 60 * 1000;
	sqlite
		.prepare("INSERT INTO user (id, name, email, updated_at) VALUES (?, ?, ?, 0)")
		.run(id, id, `${id}@example.com`);
	sqlite
		.prepare(
			"INSERT INTO session (id, expires_at, token, user_id, updated_at) VALUES (?, ?, ?, ?, ?)",
		)
		.run(`s-${id}`, nextWeek, `token-${id}`, id, Date.now());
	if (workspaceId) addWorkspace(id, workspaceId);
}

const addWorkspace = (accountId: string, workspaceId: string) =>
	sqlite
		.prepare("INSERT INTO personal_workspace (user_id, workspace_id) VALUES (?, ?)")
		.run(accountId, workspaceId);

async function send(accountId: string | null, path: string, method = "GET") {
	const headers = new Headers();
	if (accountId) {
		const token = `token-${accountId}`;
		const signature = createHmac("sha256", secret).update(token).digest("base64");
		headers.set(
			"cookie",
			`better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`,
		);
	}
	queries = [];
	return gateway(new Request(`${appUrl}/api/workspaces/${path}`, { method, headers }));
}

const ask = async (accountId: string | null, workspaceId: string) =>
	(await send(accountId, workspaceId))?.status;

async function openAs(accountId: string) {
	const response = await send(accountId, "open", "POST");
	if (!response) throw new Error("The gateway didn't answer an open");
	const { workspaceId } = (await response.json()) as { workspaceId?: string };
	return { status: response.status, workspaceId };
}

const asked = (table: string) => queries.filter((sql) => sql.includes(`"${table}"`)).length;

beforeEach(async () => {
	sqlite = new DatabaseSync(":memory:");
	sqlite.exec("PRAGMA foreign_keys = ON");
	for (const name of (await readdir(migrations)).sort())
		sqlite.exec(await readFile(new URL(`${name}/migration.sql`, migrations), "utf8"));
	reached = [];
	isD1Down = false;
	addAccount("ada", "ws-ada");
	addAccount("bob", "ws-bob");
	await startIsolate();
});

async function adaIsRemembered() {
	await expect(ask("ada", "ws-ada")).resolves.toBe(200);
	await expect(ask("ada", "ws-ada")).resolves.toBe(200);
	expect(asked("personal_workspace")).toBe(0);
	reached = [];
}

it("asks D1 who owns a workspace once, and for the session on every request", async () => {
	await expect(ask("ada", "ws-ada")).resolves.toBe(200);
	expect(asked("personal_workspace")).toBe(1);

	await expect(ask("ada", "ws-ada")).resolves.toBe(200);
	expect(asked("personal_workspace")).toBe(0);
	expect(asked("session")).toBeGreaterThan(0);
	expect(reached).toEqual(["ws-ada", "ws-ada"]);
});

it("refuses another account a remembered workspace, and asks D1 every time", async () => {
	await adaIsRemembered();
	await expect(ask("bob", "ws-bob")).resolves.toBe(200);
	reached = [];

	for (const _ of [1, 2]) {
		await expect(ask("bob", "ws-ada")).resolves.toBe(404);
		expect(asked("personal_workspace")).toBe(1);
		await expect(ask("ada", "ws-bob")).resolves.toBe(404);
		expect(asked("personal_workspace")).toBe(1);
	}
	expect(reached).toEqual([]);
});

it.each([
	["GET", "schedules"],
	["GET", "bots/bot-ada/schedules"],
	["POST", "bots/bot-ada/schedules/schedule-1/pause"],
	["POST", "bots/bot-ada/schedules/schedule-1/resume"],
	["POST", "bots/bot-ada/schedules/schedule-1/run"],
	["PUT", "bots/bot-ada/schedules/schedule-1"],
	["DELETE", "bots/bot-ada/schedules/schedule-1"],
])("refuses another account %s %s", async (method, path) => {
	const answer = await send("bob", `ws-ada/${path}`, method);
	expect(answer?.status).toBe(404);
	expect(reached).toEqual([]);
});

it.each([
	["no session", null, ""],
	["a signed-out session", "ada", "DELETE FROM session WHERE user_id = 'ada'"],
	["an expired session", "ada", "UPDATE session SET expires_at = 1 WHERE user_id = 'ada'"],
	["a deleted account", "ada", "DELETE FROM user WHERE id = 'ada'"],
])("refuses %s a remembered workspace", async (_, accountId, change) => {
	await adaIsRemembered();
	sqlite.exec(change);

	await expect(ask(accountId, "ws-ada")).resolves.toBe(401);
	expect(reached).toEqual([]);
});

it("remembers no refusal, so a workspace works as soon as it exists", async () => {
	addAccount("cleo");
	await expect(ask("cleo", "ws-cleo")).resolves.toBe(404);
	addWorkspace("cleo", "ws-cleo");

	await expect(ask("cleo", "ws-cleo")).resolves.toBe(200);
});

it("remembers no failure to ask", async () => {
	isD1Down = true;
	await expect(ask("bob", "ws-ada")).rejects.toThrow();
	await expect(ask("ada", "ws-ada")).rejects.toThrow();
	isD1Down = false;

	await expect(ask("bob", "ws-ada")).resolves.toBe(404);
	await expect(ask("ada", "ws-ada")).resolves.toBe(200);
});

it("opens a workspace without asking D1 again, and only for the account that owns it", async () => {
	addAccount("cleo");
	const first = await openAs("cleo");
	expect(first.status).toBe(200);
	expect(asked("personal_workspace")).toBeGreaterThan(0);

	await expect(openAs("cleo")).resolves.toEqual(first);
	expect(asked("personal_workspace")).toBe(0);
	expect(asked("session")).toBeGreaterThan(0);
	await expect(ask("bob", first.workspaceId ?? "")).resolves.toBe(404);
	await expect(openAs("bob")).resolves.toEqual({ status: 200, workspaceId: "ws-bob" });

	sqlite.exec("DELETE FROM session WHERE user_id = 'cleo'");
	await expect(openAs("cleo")).resolves.toEqual({ status: 401, workspaceId: undefined });
});

it("remembers no failed open", async () => {
	isD1Down = true;
	await expect(openAs("ada")).rejects.toThrow();
	isD1Down = false;

	await expect(openAs("ada")).resolves.toEqual({ status: 200, workspaceId: "ws-ada" });
	expect(asked("personal_workspace")).toBeGreaterThan(0);
});

it("forgets confirmed owners rather than growing without end", async () => {
	await adaIsRemembered();
	for (let n = 0; n < 1_000; n++) {
		addAccount(`guest-${n}`, `ws-guest-${n}`);
		await expect(ask(`guest-${n}`, `ws-guest-${n}`)).resolves.toBe(200);
	}

	await expect(ask("ada", "ws-ada")).resolves.toBe(200);
	expect(asked("personal_workspace")).toBe(1);
}, 30_000);
