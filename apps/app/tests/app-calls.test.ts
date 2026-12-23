import { describe, expect, it } from "vite-plus/test";

import { AppAccess } from "../src/app-access.ts";
import { AppCalls } from "../src/app-calls.ts";
import type { ConnectedApp } from "../src/lib/apps.ts";
import { memoryStorage } from "./memory-storage.ts";

const BOT = "bot-a";
const MAIL = { id: "gmail", name: "Gmail", what: "", kind: "", logo: "" };
const FETCH = "GMAIL_FETCH_EMAILS";

const mailbox = (id: string, who?: string): ConnectedApp => ({
	id,
	app: MAIL,
	...(who && { who }),
});

function withMailboxes(...connected: ConnectedApp[]) {
	const { kv } = memoryStorage().storage;
	const sentTo: string[] = [];
	const access = new AppAccess(kv, {
		isMember: () => true,
		connectedApps: async () => connected,
		repositories: async () => ({ repositories: [] }),
		written: (change) => change(),
		accessEnded: () => undefined,
	});
	const action = {
		slug: FETCH,
		name: "Fetch",
		description: "",
		tags: ["readOnlyHint"],
		app: MAIL.id,
		parameters: {},
	};
	const calls = new AppCalls(kv, {
		access,
		barred: () => undefined,
		askToReconnect: () => "declined",
		credentials: () => ({
			connectedApps: async () => connected,
			offeredApps: async () => ({ state: "ready", apps: [] }),
			findAppActions: async () => ({ actions: [action] }),
			appAction: async () => ({ action }),
			openAppSession: async () => null,
			sendAppCall: async (connection) => {
				sentTo.push(connection);
				return { result: "[]" };
			},
		}),
	});
	return {
		calls,
		sentTo,
		turn: (connection: string, on: boolean) =>
			access.answer(
				new Request(`http://workspace/app-access/${connection}/${BOT}`, {
					method: "PUT",
					body: JSON.stringify({ on }),
				}),
			),
		handles: async () => (await calls.usable(BOT)).map(({ handle }) => handle),
	};
}

describe("the name a bot calls an account by", () => {
	it("never moves to another account when the owner switches one off and another on", async () => {
		const { calls, sentTo, turn, handles } = withMailboxes(
			mailbox("work", "ada@work"),
			mailbox("home", "ada@home"),
		);
		await turn("work", true);
		expect(await handles()).toEqual(["gmail"]);
		await turn("work", false);
		await turn("home", true);
		const order = { app: "gmail", action: FETCH, args: {} };
		expect(await calls.run(BOT, "turn", order)).toEqual({ refused: "no-such-app" });
		expect(sentTo).toEqual([]);
		const [home = ""] = await handles();
		expect(await calls.run(BOT, "turn", { ...order, app: home })).toHaveProperty("part");
		expect(sentTo).toEqual(["home"]);
		await turn("work", true);
		expect(await handles()).toEqual(["gmail", home]);
	});

	it("tells two accounts with the same name apart, and two whose names can't be read", async () => {
		const named = ["a", "b"].map((id) => mailbox(id, "ada"));
		const { turn, handles } = withMailboxes(...named, mailbox("c"), mailbox("d"));
		for (const id of ["a", "b", "c", "d"]) await turn(id, true);
		expect(new Set(await handles()).size).toBe(4);
	});
});
