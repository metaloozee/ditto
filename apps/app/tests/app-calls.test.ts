import { describe, expect, it } from "vite-plus/test";

import { AppAccess, type EndedAccess } from "../src/app-access.ts";
import { AppCalls } from "../src/app-calls.ts";
import type { AppFailure, CatalogueAction } from "../src/app-rpc.ts";
import type { AppRepository } from "../src/credentials-rpc.ts";
import type { ConnectedApp } from "../src/lib/apps.ts";
import { memoryStorage } from "./memory-storage.ts";

const BOT = "bot-a";
const MAIL = { id: "gmail", name: "Gmail", what: "", kind: "", logo: "" };
const FETCH = "GMAIL_FETCH_EMAILS";

interface Repositories {
	listed: AppRepository[];
	current: { id: number } | AppFailure;
}

const mailbox = (id: string, who?: string): ConnectedApp => ({
	id,
	app: MAIL,
	connectedAt: "2026-12-02T12:00:00Z",
	...(who && { who }),
});

function withAccounts(
	connected: ConnectedApp[],
	more: Partial<CatalogueAction> = {},
	{ listed, current }: Repositories = { listed: [], current: { failed: "not-found" } },
) {
	const { kv } = memoryStorage().storage;
	const sentTo: string[] = [];
	const ended: EndedAccess[] = [];
	const lookedUpIn: string[] = [];
	const asked: string[] = [];
	const whileOwing = { run: async (): Promise<unknown> => undefined };
	const whileOpening = { run: async (): Promise<unknown> => undefined };
	const access = new AppAccess(kv, {
		isMember: () => true,
		botWhoseAccessIsUsedBy: (worker) => worker,
		connectedApps: async () => connected,
		repositories: async () => ({ repositories: listed }),
		written: (change) => change(),
		accessEnded: (each) => ended.push(each),
	});
	const action = {
		slug: FETCH,
		name: "Fetch",
		description: "",
		tags: ["readOnlyHint"],
		app: MAIL.id,
		parameters: { properties: { query: {}, user_id: {} } },
		...more,
	};
	const calls = new AppCalls(kv, {
		access,
		barred: () => undefined,
		beforeAsking: async () => {
			await whileOwing.run();
			asked.push("schedule");
		},
		askToReconnect: () => {
			asked.push("ask");
			return "declined";
		},
		credentials: () => ({
			connectedApps: async () => connected,
			offeredApps: async () => ({ state: "ready", apps: [] }),
			findAppActions: async () => ({ actions: [action] }),
			appAction: async () => ({ action }),
			appRepositoryId: async (connection) => {
				lookedUpIn.push(connection);
				return current;
			},
			openAppSession: async () => {
				await whileOpening.run();
				return null;
			},
			sendAppCall: async (connection) => {
				sentTo.push(connection);
				return { result: "[]" };
			},
		}),
	});
	const put = (path: string, body: unknown) =>
		access.answer(
			new Request(`http://workspace/app-access/${path}`, {
				method: "PUT",
				body: JSON.stringify(body),
			}),
		);
	return {
		kv,
		calls,
		sentTo,
		ended,
		lookedUpIn,
		whileOpening,
		whileOwing,
		asked,
		turn: (connection: string, on: boolean) => put(`${connection}/${BOT}`, { on }),
		choose: (connection: string, repository: string, on = true) =>
			put(`${connection}/${BOT}/repositories`, { repository, on }),
		handles: async () => (await calls.usable(BOT)).map(({ handle }) => handle),
	};
}

describe("the name a bot calls an account by", () => {
	it("never moves to another account when the owner switches one off and another on", async () => {
		const { calls, sentTo, turn, handles } = withAccounts([
			mailbox("work", "ada@work"),
			mailbox("home", "ada@home"),
		]);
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
});

describe("asking the owner to sign in to an app again", () => {
	const lost: AppFailure = { failed: "access-lost" };

	it("schedules who is told next before it writes the request that frees a place", async () => {
		const { calls, turn, asked } = withAccounts([mailbox("work")]);
		await turn("work", true);
		await calls.orAskToReconnect(BOT, "turn", "work", lost);
		expect(asked).toEqual(["schedule", "ask"]);
	});

	it("asks nothing for an app switched off meanwhile", async () => {
		const { calls, turn, asked, whileOwing } = withAccounts([mailbox("work")]);
		await turn("work", true);
		whileOwing.run = () => turn("work", false);
		expect(await calls.orAskToReconnect(BOT, "turn", "work", lost)).toEqual({ refused: "off" });
		expect(asked).toEqual(["schedule"]);
	});
});

describe("a chosen repository", () => {
	type Code = ReturnType<typeof withAccounts>;
	const GITHUB = { id: "github", name: "GitHub", what: "", kind: "", logo: "" };
	const slug = "GITHUB_LIST_REPOSITORY_ISSUES";
	const order = { app: "github", action: slug, args: { owner: "acme", repo: "web" } };

	async function withRepository(
		current: { id: number } | AppFailure,
		more: Partial<CatalogueAction> = {},
	) {
		const account = {
			id: "code",
			app: { ...GITHUB, hasRepositories: true },
			connectedAt: "2026-12-02T12:00:00Z",
		};
		const code = withAccounts(
			[account],
			{
				slug,
				app: "github",
				parameters: { required: ["owner", "repo"], properties: { owner: {}, repo: {} } },
				...more,
			},
			{ listed: [{ id: 1, name: "acme/web" }], current },
		);
		await code.turn("code", true);
		await code.choose("code", "acme/web");
		return code;
	}

	it("is used while its name still leads to it", async () => {
		const { calls, sentTo } = await withRepository({ id: 1 });
		expect(await calls.run(BOT, "turn", order)).toHaveProperty("part");
		expect(sentTo).toEqual(["code"]);
	});

	it("is lost, with nothing sent, once another repository has its name", async () => {
		const { calls, sentTo, ended } = await withRepository({ id: 9 });
		expect(await calls.run(BOT, "turn", order)).toEqual({ refused: "not-chosen" });
		expect(sentTo).toEqual([]);
		expect(ended).toEqual([{ bot: BOT, connection: "code", repositories: ["acme/web"] }]);
	});

	it.each([
		["the app is switched off", "off", (code: Code) => code.turn("code", false)],
		["it is dropped", "not-chosen", (code: Code) => code.choose("code", "acme/web", false)],
	])("isn't looked up once %s while a session opens", async (_, refused, end) => {
		const reading = await withRepository({ id: 1 });
		reading.whileOpening.run = () => end(reading);
		expect(await reading.calls.run(BOT, "turn", order)).toEqual({ refused });

		const changing = await withRepository({ id: 1 }, { tags: ["createHint"] });
		const proposed = await changing.calls.run(BOT, "turn", order);
		if (!("proposes" in proposed)) throw new Error("Nothing was proposed");
		changing.whileOpening.run = () => end(changing);
		const { proposes, why } = proposed;
		expect(await changing.calls.openForChange(BOT, proposes, why)).toEqual({ refused });

		expect([...reading.lookedUpIn, ...changing.lookedUpIn]).toEqual([]);
		expect(reading.sentTo).toEqual([]);
	});

	it("is kept, with nothing sent, when it can't be told which one has its name", async () => {
		const { calls, sentTo, ended } = await withRepository({ failed: "unclassified" });
		expect(await calls.run(BOT, "turn", order)).toMatchObject({ failed: "unclassified" });
		expect(sentTo).toEqual([]);
		expect(ended).toEqual([]);
	});
});

describe("the record of a bot's app calls", () => {
	it("goes with the bot, also when a call was still open", async () => {
		const { kv, calls, turn } = withAccounts([mailbox("work")]);
		const recorded = () => [...kv.list({ prefix: "appCall:" })].length;
		await turn("work", true);
		await calls.run(BOT, "turn", { app: "gmail", action: FETCH, args: {} });
		const sent = { app: "gmail", connection: "work", action: FETCH };
		calls.record({ ...sent, bot: "bot-b" });
		const ended = calls.record({ ...sent, bot: BOT });
		expect(recorded()).toBe(3);
		calls.forgetBot(BOT);
		ended("answered");
		expect(recorded()).toBe(1);
	});
});

describe("a change too long to show", () => {
	it("is refused before the owner is asked", async () => {
		const slug = "GITHUB_CREATE_AN_ISSUE";
		const { calls, turn } = withAccounts([mailbox("work")], {
			slug,
			tags: ["createHint"],
			app: "github",
			parameters: { properties: { body: {} } },
		});
		await turn("work", true);
		const proposed = (length: number) =>
			calls.run(BOT, "turn", {
				app: "gmail",
				action: slug,
				args: { body: "a".repeat(length) },
			});
		expect(await proposed(99_000)).toHaveProperty("proposes");
		expect(await proposed(100_001)).toEqual({ refused: "too-long" });
	});
});

describe("what a bot can do with a mailbox", () => {
	const GOOGLE = "https://www.googleapis.com/auth";
	const READS = ["https://mail.google.com/", `${GOOGLE}/gmail.readonly`];
	const SENDS = [`${GOOGLE}/gmail.send`];
	const order = { app: "gmail", action: FETCH, args: {} };

	async function withInbox(more: Partial<CatalogueAction> = {}) {
		const inbox = withAccounts([mailbox("work")], more);
		await inbox.turn("work", true);
		return inbox;
	}

	it("reads only the mailbox of the connected account", async () => {
		const { calls, sentTo } = await withInbox();
		for (const user_id of ["grace@work", "ME", "", null]) {
			const asked = calls.run(BOT, "turn", { ...order, args: { user_id } });
			expect(await asked).toEqual({ refused: "other-mailbox" });
		}
		expect(sentTo).toEqual([]);
		const own = { ...order, args: { user_id: "me" } };
		expect(await calls.run(BOT, "turn", own)).toHaveProperty("part");
	});

	it.each<[string, Partial<CatalogueAction>]>([
		["needs access to contacts", { needs: [READS, [`${GOOGLE}/contacts.readonly`]] }],
		["fetches an attachment", { slug: "GMAIL_GET_ATTACHMENT", needs: [READS] }],
		[
			"deletes",
			{ slug: "GMAIL_DELETE_MESSAGE", tags: ["destructiveHint"], needs: [READS.slice(0, 1)] },
		],
		[
			"forwards what the owner isn't shown",
			{ slug: "GMAIL_FORWARD_MESSAGE", tags: ["createHint"], needs: [SENDS] },
		],
	])("isn't offered an action that %s", async (_, more) => {
		const { calls, sentTo } = await withInbox(more);
		expect(await calls.find(BOT, "turn", "gmail", "mail")).toEqual({ actions: [] });
		const asked = calls.run(BOT, "turn", { ...order, action: more.slug ?? FETCH });
		expect(await asked).toEqual({ refused: "withheld" });
		expect(sentTo).toEqual([]);
	});

	it("can only propose an email exactly as the owner will see it", async () => {
		const properties = { recipient_email: {}, subject: {}, body: {}, is_html: {}, cc: {} };
		const signature = { include_signature: { default: true } };
		const { calls, sentTo } = await withInbox({
			slug: "GMAIL_SEND_EMAIL",
			tags: ["createHint"],
			needs: [SENDS],
			parameters: { properties: { ...properties, ...signature } },
		});
		const args = { recipient_email: "ann@example.com", subject: "Hi", body: "Hello" };
		const send = (more: Record<string, unknown> = {}) =>
			calls.run(BOT, "turn", { ...order, action: "GMAIL_SEND_EMAIL", args: { ...args, ...more } });
		const proposed = await send();
		expect(proposed).toMatchObject({ proposes: { effect: "change" } });
		if (!("proposes" in proposed)) throw new Error("Nothing was proposed");
		expect(JSON.parse(proposed.proposes.args)).toEqual({
			...args,
			is_html: false,
			include_signature: false,
		});
		expect(proposed.proposes.defaults).toBeUndefined();
		expect(await send({ to: "eve@example.com" })).toEqual({ refused: "undeclared" });
		expect(await send({ thread_id: "19c0" })).toEqual({ refused: "undeclared" });
		expect(await send({ user_id: "eve@example.com" })).toEqual({ refused: "other-mailbox" });
		expect(sentTo).toEqual([]);
	});

	it("is offered what reading allows, and what says nothing of the access it needs", async () => {
		for (const more of [{ needs: [READS] }, {}]) {
			const { calls } = await withInbox(more);
			expect(await calls.find(BOT, "turn", "gmail", "mail")).toMatchObject({
				actions: [{ slug: FETCH }],
			});
		}
	});
});
