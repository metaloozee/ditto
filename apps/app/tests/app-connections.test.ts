import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it, vi } from "vite-plus/test";

import { AppConnections } from "../src/app-connections.ts";
import type { Reconnected } from "../src/workspace-rpc.ts";
import {
	type AppConsent,
	COMPOSIO_API_KEY,
	type ComposioPlan,
	fakeComposio,
} from "./auth/fake-composio.ts";
import { memoryStorage } from "./memory-storage.ts";

const SESSION = "session";
const WORKSPACE = "workspace";

const serve = fakeComposio();
const server = createServer((req, res) => {
	void serve(req, res, new URL(req.url ?? "/", `http://${req.headers.host}`));
});
let base = "";

beforeAll(async () => {
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());

const plan = (next: ComposioPlan) =>
	fetch(`${base}/__composio/plan`, { method: "PUT", body: JSON.stringify(next) });

async function heldAt(owner: string) {
	const accounts = (await (await fetch(`${base}/__composio/accounts`)).json()) as {
		owner: string;
		config: string;
		alias?: string;
	}[];
	return accounts.filter((each) => each.owner === owner);
}

async function revocations() {
	const requests = (await (await fetch(`${base}/__composio/requests`)).json()) as {
		path: string;
	}[];
	return requests.filter(({ path }) => path.endsWith("/revoke")).length;
}

function owned() {
	const owner = `owner-${crypto.randomUUID()}`;
	const { storage, rows } = memoryStorage();
	const told: Reconnected[] = [];
	const forgotten: string[] = [];
	const env: ConstructorParameters<typeof AppConnections>[1] = {
		BETTER_AUTH_URL: "http://ditto.test",
		COMPOSIO_BASE_URL: `${base}/composio`,
		COMPOSIO_API_KEY,
	};
	const around = { isWorkspaceDown: false, waiting: new Map<string, string>() };
	const apps = new AppConnections(
		storage,
		env,
		() => owner,
		async () => {},
		() => ({
			askedToReconnect: async (request) => {
				const connection = around.waiting.get(request);
				return connection ? { bot: "bot-a", connection } : null;
			},
			appReconnected: async (done) => void told.push(done),
			endAppAccess: async () => {
				if (around.isWorkspaceDown) throw new Error("The Workspace is down");
			},
		}),
		(connection) => forgotten.push(connection),
	);
	const finish = async (started: { url: string } | { refused: string }, consent: AppConsent) => {
		if ("refused" in started) throw new Error(started.refused);
		await plan({ consent });
		const { headers } = await fetch(started.url, { redirect: "manual" });
		const back = new URL(headers.get("location") ?? "").searchParams;
		const returned = {
			attemptId: back.get("attempt") ?? "",
			accountId: back.get("connected_account_id") ?? undefined,
			failed: back.get("status") === "failed",
		};
		return apps.finish(SESSION, returned);
	};
	const comeBack = async (...signIn: Parameters<typeof finish>) =>
		(await finish(...signIn)).outcome;
	const connect = async (consent: AppConsent, app = "github") => {
		await plan({});
		return comeBack(await apps.start(SESSION, app), consent);
	};
	const connected = async (consent: AppConsent, app?: string) => {
		expect(await connect(consent, app)).toBe("connected");
		const id = apps.connected().at(-1)?.id;
		if (!id) throw new Error("Nothing is connected");
		return id;
	};
	const due = async () => {
		await apps.makeCleanUpDue();
		await apps.cleanUp();
	};
	const withoutKey = () => delete env.COMPOSIO_API_KEY;
	return {
		owner,
		apps,
		rows,
		told,
		forgotten,
		around,
		connect,
		connected,
		comeBack,
		finish,
		due,
		withoutKey,
	};
}

const unrevoked = (apps: AppConnections) => apps.unrevoked().map(({ who, why }) => [who, why]);

describe("telling the owner an app may still list Composio", () => {
	it("lasts until the owner has seen how it ended", async () => {
		const { apps, connected, due } = owned();
		const id = await connected({ who: "octo" });
		await plan({ revoke: 500 });
		expect(await apps.disconnect(id, WORKSPACE)).toEqual({ revoked: false, why: "trying-again" });
		expect(unrevoked(apps)).toEqual([["octo", "trying-again"]]);

		apps.sawUnrevoked(id, "trying-again");
		expect(unrevoked(apps)).toEqual([]);
		for (let tries = 2; tries <= 6; tries += 1) await due();
		expect(unrevoked(apps)).toEqual([["octo", "not-possible"]]);
		await due();
		expect(unrevoked(apps)).toEqual([["octo", "not-possible"]]);

		apps.sawUnrevoked(id, "trying-again");
		expect(unrevoked(apps)).toEqual([["octo", "not-possible"]]);
		apps.sawUnrevoked(id, "not-possible");
		expect(unrevoked(apps)).toEqual([]);
	});

	it("ends by itself once the access is withdrawn", async () => {
		const { apps, connected, due } = owned();
		const id = await connected({ who: "octo" });
		await plan({ revoke: 500 });
		await apps.disconnect(id, WORKSPACE);
		await plan({});
		await due();
		expect(unrevoked(apps)).toEqual([]);
	});

	it("comes after a sign-in with a different account too", async () => {
		const { apps, connected, comeBack, due, around, told } = owned();
		const old = await connected({ who: "octo-old" });
		around.waiting.set("request", old);
		const again = await apps.startAgain(SESSION, {
			workspaceId: WORKSPACE,
			request: "request",
			via: "conversation",
		});
		expect(await comeBack(again, { who: "octo-new" })).toBe("connected");
		expect(told).toMatchObject([{ connection: old, isSameAccount: false }]);
		await plan({ revoke: 409 });
		await due();
		expect(unrevoked(apps)).toEqual([["octo-old", "not-possible"]]);
	});

	it("comes when the Composio key is gone, though the connection ends at once", async () => {
		const { apps, connected, withoutKey, forgotten } = owned();
		const id = await connected({ who: "octo" });
		withoutKey();
		expect(apps.reach(id)).toEqual({ failed: "not-set-up" });
		expect(await apps.disconnect(id, WORKSPACE)).toEqual({ revoked: false, why: "trying-again" });
		expect(apps.connected()).toEqual([]);
		expect(forgotten).toEqual([id]);
		expect(unrevoked(apps)).toEqual([["octo", "trying-again"]]);
	});
});

describe("ending what bots hold of a disconnected app", () => {
	it("is tried until the Workspace answers, though the app was asked long ago", async () => {
		const { apps, connected, due, around, rows } = owned();
		const id = await connected({ who: "octo" });
		around.isWorkspaceDown = true;
		await plan({ revoke: 500 });
		await apps.disconnect(id, WORKSPACE);
		for (let tries = 2; tries <= 9; tries += 1) await due();
		apps.sawUnrevoked(id, "not-possible");
		expect(apps.nextDue()).toBeLessThan(Infinity);

		around.isWorkspaceDown = false;
		await plan({});
		await due();
		await due();
		expect(rows()).toEqual({});
	});

	it("forgets the sessions of an account another one took the place of", async () => {
		const { apps, connected, comeBack, forgotten } = owned();
		const old = await connected({ who: "octo-old" });
		const again = await apps.startAgainFromSettings(SESSION, old, WORKSPACE);
		await comeBack(again, { who: "octo-new" });
		expect(forgotten).toEqual([old]);
	});
});

describe("signing in to an account that is already connected", () => {
	it("keeps the one there is, and drops the new one without withdrawing the access", async () => {
		const { owner, apps, connect, connected, due } = owned();
		const id = await connected({ who: "octo", providerId: "7" });
		const before = await revocations();
		expect(await connect({ who: "octo-renamed", providerId: "7" })).toBe("already-connected");
		await due();
		expect(apps.connected()).toMatchObject([{ id, who: "octo" }]);
		expect(await heldAt(owner)).toHaveLength(1);
		expect(await revocations()).toBe(before);
	});

	it("leaves the account to reconnect waiting when it is another connected one", async () => {
		const { apps, connected, comeBack, told } = owned();
		const work = await connected({ who: "work" });
		const home = await connected({ who: "home" });
		const again = await apps.startAgainFromSettings(SESSION, work, WORKSPACE);
		expect(await comeBack(again, { who: "home" })).toBe("already-connected");
		expect(apps.connected().map(({ id }) => id)).toEqual([work, home]);
		expect(told).toEqual([]);
	});

	it("can't be told when the app doesn't say whose account it is", async () => {
		const { apps, connected } = owned();
		await connected({});
		await connected({});
		expect(apps.connected()).toHaveLength(2);
	});
});

describe("which account a sign-in was for", () => {
	it("is the one reconnected, though a newer one is connected too", async () => {
		const { apps, connected, finish } = owned();
		const old = await connected({ who: "octo-old" });
		await connected({ who: "octo-newer" });
		const again = await apps.startAgainFromSettings(SESSION, old, WORKSPACE);
		expect(await finish(again, { who: "octo-old" })).toMatchObject({ connection: old });
	});

	it("is the new one when another account takes its place, and none when nothing was added", async () => {
		const { apps, connected, finish } = owned();
		const old = await connected({ who: "octo-old" });
		const again = await apps.startAgainFromSettings(SESSION, old, WORKSPACE);
		const { connection } = await finish(again, { who: "octo-new" });
		expect(apps.connected()).toMatchObject([{ id: connection, who: "octo-new" }]);
		const twice = await finish(await apps.start(SESSION, "github"), { who: "octo-new" });
		expect(twice).toEqual({ outcome: "already-connected", app: "github" });
	});
});

describe("which apps can be connected", () => {
	const offers = async (apps: AppConnections) => {
		const offered = await apps.offered();
		return "apps" in offered ? offered.apps.map(({ id }) => id) : offered.state;
	};

	it.each([
		["has no setup in Composio", []],
		["has only a disabled one", ["disabled" as const]],
	])("leaves out an app that %s", async (_, setups) => {
		const { owner, apps } = owned();
		await plan({ setups: { googlecalendar: setups } });
		expect(await offers(apps)).toEqual(["github", "gmail", "stripe"]);
		expect(await apps.start(SESSION, "googlecalendar")).toEqual({ refused: "not-offered" });
		expect(await heldAt(owner)).toEqual([]);
	});

	it("uses the operator's own setup over the one Composio manages", async () => {
		const { owner, apps } = owned();
		await plan({ setups: { googlecalendar: ["managed", "own"] } });
		expect(await offers(apps)).toContain("googlecalendar");
		expect(await apps.start(SESSION, "googlecalendar")).toHaveProperty("url");
		expect(await heldAt(owner)).toMatchObject([{ config: "ac_own_googlecalendar" }]);
	});

	it("keeps an account connected after its setup is gone", async () => {
		const { apps, connected } = owned();
		const id = await connected({ who: "octo" });
		await plan({ setups: { github: [] }, repositories: { "acme/web": 1 } });
		expect(await offers(apps)).not.toContain("github");
		expect(await apps.repositories(id)).toEqual({ repositories: [{ id: 1, name: "acme/web" }] });
	});
});

describe("naming an account", () => {
	it("takes the name shown at the provider first, then its own identity tool's", async () => {
		const { apps, connected } = owned();
		await connected({ who: "octo", label: "Octo Cat" });
		await connected({ who: "octo-work", providerId: "8" });
		expect(apps.connected().map(({ who }) => who)).toEqual(["Octo Cat", "octo-work"]);
	});

	it("isn't a failure when the app has no way to say whose account it is", async () => {
		const logged = vi.spyOn(console, "error");
		const { apps, connected } = owned();
		await connected({}, "stripe");
		expect(apps.connected()[0]).not.toHaveProperty("who");
		expect(logged).not.toHaveBeenCalled();
		logged.mockRestore();
	});

	it("saves the owner's name at Composio, and an empty one clears it", async () => {
		const { owner, apps, connected } = owned();
		const id = await connected({}, "stripe");
		expect(await apps.name(id, "Shop")).toEqual({ named: true });
		expect(apps.connected()).toMatchObject([{ who: "Shop", isNamedByOwner: true }]);
		expect(await heldAt(owner)).toMatchObject([{ alias: "Shop" }]);

		expect(await apps.name(id, "")).toEqual({ named: true });
		expect(apps.connected()[0]).not.toHaveProperty("who");
		expect((await heldAt(owner))[0]).not.toHaveProperty("alias");
	});

	it("never replaces the name the provider gave", async () => {
		const { apps, connected } = owned();
		const id = await connected({ who: "octo" });
		await apps.name(id, "Work");
		expect(apps.connected()[0]).toMatchObject({ who: "octo" });
		expect(apps.connected()[0]).not.toHaveProperty("isNamedByOwner");
	});

	it("keeps the old name when Composio refuses the new one", async () => {
		const { apps, connected, withoutKey } = owned();
		const first = await connected({}, "stripe");
		const second = await connected({}, "stripe");
		await apps.name(first, "Shop");
		await apps.name(second, "Market");
		expect(await apps.name(second, "Shop")).toEqual({ refused: "name-taken" });
		expect(await apps.name("unknown", "Shop")).toEqual({ refused: "not-connected" });
		withoutKey();
		expect(await apps.name(second, "Stall")).toEqual({ refused: "off" });
		expect(apps.connected().map(({ who }) => who)).toEqual(["Shop", "Market"]);
	});

	it("doesn't prove a new sign-in is the same account", async () => {
		const { apps, connected, comeBack, told } = owned();
		const id = await connected({}, "stripe");
		await apps.name(id, "Shop");
		const again = await apps.startAgainFromSettings(SESSION, id, WORKSPACE);
		await comeBack(again, { label: "Shop" });
		expect(told).toMatchObject([{ connection: id, isSameAccount: false }]);
		expect(apps.connected()[0]).not.toHaveProperty("isNamedByOwner");
	});
});

describe("reconnecting an account", () => {
	it("keeps its connection from settings, and isn't expired anymore", async () => {
		const { apps, rows, connected, comeBack, told } = owned();
		const id = await connected({ who: "octo" });
		const { accountId } = rows()[`app-connection:${id}`] as { accountId: string };
		apps.foundAccess(id, "ca_replaced-before", true);
		expect(apps.connected()[0]).not.toHaveProperty("expired");
		apps.foundAccess(id, accountId, true);
		expect(apps.connected()).toMatchObject([{ id, expired: true }]);

		const again = await apps.startAgainFromSettings(SESSION, id, WORKSPACE);
		expect(await comeBack(again, { who: "octo" })).toBe("connected");
		expect(apps.connected()).toMatchObject([{ id, who: "octo" }]);
		expect(apps.connected()[0]).not.toHaveProperty("expired");
		expect(told).toEqual([
			{ connection: id, via: "settings", isSameAccount: true, signedInAs: "octo" },
		]);
	});

	it.each([
		["github", "a different account, though the shown name matches", false],
		["stripe", "the same account by its shown name", true],
	])("takes %s without a readable ID for %s", async (app, _, isSameAccount) => {
		const { apps, connected, comeBack, told } = owned();
		const id = await connected({ label: "octo" }, app);
		const again = await apps.startAgainFromSettings(SESSION, id, WORKSPACE);
		await comeBack(again, { label: "octo" });
		expect(told).toMatchObject([{ isSameAccount }]);
	});
});
