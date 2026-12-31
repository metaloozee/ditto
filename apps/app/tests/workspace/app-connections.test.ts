import { readFile } from "node:fs/promises";

import type { BrowserContext, Page } from "playwright";
import { afterEach, describe, expect, inject, it } from "vite-plus/test";

import type { ComposioRequest } from "../auth/fake-composio.ts";
import {
	gitHubUser,
	newVisitor,
	newVisitorContext,
	open,
	signInWithGitHub,
} from "../auth/visitor.ts";
import { addSpecialist, failNextOfCredentials, owner, stored } from "../models/owner.ts";
import {
	appAccess,
	chooseForAccount,
	comeBack,
	composio,
	connect,
	connected,
	connections,
	consentAt,
	disconnectApp,
	evictCredentials,
	makeCleanUpDue,
	plan,
	startConnecting,
} from "./connect-app.ts";

afterEach(() => plan({}));

async function composioRequests(accountId: string) {
	const requests = (await (await composio("requests")).json()) as ComposioRequest[];
	return requests.filter((each) => JSON.stringify(each).includes(accountId));
}

async function composioAccounts(accountId: string) {
	const accounts = (await (await composio("accounts")).json()) as { id: string; owner: string }[];
	return accounts.filter((each) => each.owner === accountId);
}

const outcome = (landed: URL) => landed.searchParams.get("outcome");

const appRow = (page: Page, name: string) =>
	page.getByRole("main").getByRole("button", { name: new RegExp(`^${name}`) });

const gitHubSheet = (page: Page) => page.getByRole("dialog", { name: "GitHub", exact: true });

const disconnectSheet = (page: Page) => page.getByRole("dialog", { name: "Disconnect GitHub?" });

describe("connecting an app", () => {
	it("goes from search, through the notice and the app's own page, to the account it connected", async () => {
		const { context, accountId, user } = await owner();
		const page = await context.newPage();
		await plan({ consent: { who: "octo-connected" } });

		await open(page, "/");
		await page.getByRole("button", { name: /^Apps/ }).click();
		await page.getByRole("searchbox", { name: "Search apps" }).fill("issue tracking");
		await expect.poll(() => appRow(page, "Stripe").count()).toBe(0);
		await appRow(page, "GitHub").click();

		const notice = page.getByRole("dialog", { name: "GitHub", exact: true });
		await notice.getByText("work on your issues, pull requests and code").waitFor();
		await notice.getByText(/Composio stores this access, and may keep copies/).waitFor();
		await expect(composioRequests(accountId)).resolves.toEqual([]);
		await notice.getByRole("button", { name: "Connect GitHub" }).click();

		const asked = page.getByRole("dialog", { name: "GitHub is connected. Who can use it?" });
		await asked.getByRole("button", { name: "Not now" }).click();
		const account = page.getByRole("dialog", { name: "GitHub", exact: true });
		await account.getByText("octo-connected").first().waitFor();
		await account.getByText("Off for every bot").waitFor();
		await account.getByRole("button", { name: "Add private code" }).waitFor();
		await expect.poll(() => new URL(page.url()).search).toBe("?view=apps");

		const [link] = (await composioRequests(accountId)).filter(({ path }) => path.endsWith("/link"));
		expect(link?.body.user_id).toBe(accountId);
		const sent = JSON.stringify(await composioRequests(accountId));
		for (const known of [user.login, user.email, user.name]) {
			if (known) expect(sent).not.toContain(known);
		}
	});

	it("tells two accounts apart, and never adds a setup to Composio", async () => {
		const { context } = await owner();
		expect(outcome(await connect(context, { who: "octo-work" }))).toBe("connected");
		expect(outcome(await connect(context, { label: "octo-home" }))).toBe("connected");

		const kept = await connections(context);
		expect(kept.map(({ who }) => who)).toEqual(["octo-work", "octo-home"]);
		expect(new Set(kept.map(({ id }) => id)).size).toBe(2);
		const setups = ((await (await composio("requests")).json()) as ComposioRequest[]).filter(
			({ method, path }) => method === "POST" && path === "/auth_configs",
		);
		expect(setups).toEqual([]);

		const page = await context.newPage();
		await open(page, "/?view=apps");
		await appRow(page, "GitHub").getByText("2 accounts").waitFor();
		await appRow(page, "GitHub").click();
		const accounts = page.getByRole("dialog", { name: "GitHub", exact: true });
		await accounts.getByText("octo-work").first().waitFor();
		await accounts.getByText("octo-home").first().waitFor();
		expect(await accounts.getByText("Off for every bot").count()).toBe(2);
	});

	it("turns an app on for the bots chosen after connecting, with their repositories", async () => {
		const { context, workspaceId, botId } = await owner();
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const returned = await connect(context, { who: "octo-shared" });
		const github = returned.searchParams.get("connection") ?? "";
		await plan({ repositories: { "acme/web": 1, "acme/api": 2 } });
		const page = await context.newPage();
		await open(page, `${returned.pathname}${returned.search}`);

		const asked = page.getByRole("dialog", { name: "GitHub is connected. Who can use it?" });
		await asked.getByRole("checkbox", { name: "Ditto" }).click();
		await asked.getByRole("checkbox", { name: "Writer" }).click();
		await asked.getByRole("button", { name: "Turn on for 2 bots" }).click();
		const repositories = page.getByRole("dialog", { name: "Repositories for Ditto and Writer" });
		await repositories.getByRole("checkbox", { name: "acme/web" }).click();
		await repositories.getByText("1 of 2 chosen").waitFor();
		await repositories.getByRole("button", { name: "Done" }).click();
		const sheet = page.getByRole("dialog", { name: "GitHub", exact: true });
		await sheet.getByText("On for Ditto and Writer").waitFor();

		const access = appAccess(context, workspaceId);
		for (const bot of [botId, writer]) {
			await expect.poll(() => access.check(bot, github)).toEqual({ may: "send" });
			expect(await access.check(bot, github, { owner: "acme", repo: "api" })).toEqual({
				refused: "not-chosen",
			});
		}
		await sheet.getByRole("button", { name: "Choose bots" }).click();
		const again = page.getByRole("dialog", { name: "Who can use octo-shared?" });
		await again.getByRole("checkbox", { name: "Writer" }).click();
		await again.getByRole("button", { name: "Save" }).click();
		await sheet.getByText("On for Ditto", { exact: true }).waitFor();
		expect(await access.check(writer, github)).toEqual({ refused: "off" });
	});

	it("shows an account without a name as connected, and saves the name its owner gives", async () => {
		const { context } = await owner();
		await connect(context, {}, "stripe");
		const page = await context.newPage();
		await open(page, "/?view=apps");
		await appRow(page, "Stripe").click();
		const sheet = page.getByRole("dialog", { name: "Stripe", exact: true });
		await sheet.getByText("Connected today").waitFor();
		await chooseForAccount(page, sheet, "the account connected today", "Name account…");
		await page.getByRole("textbox", { name: "Account name" }).fill(" Shop ");
		await page.keyboard.press("Enter");
		await sheet.getByText("Shop", { exact: true }).waitFor();
		expect((await connections(context)).map(({ who }) => who)).toEqual(["Shop"]);
	});

	it("asks Composio when the return doesn't say how it went", async () => {
		const { context } = await owner();
		const bare = new URL(await consentAt(context, await startConnecting(context)));
		bare.searchParams.delete("status");
		bare.searchParams.delete("connected_account_id");
		expect(outcome(await comeBack(context, bare.href))).toBe("connected");
		await expect(connections(context)).resolves.toHaveLength(1);
	});

	it("starts with none, though the owner signed in with GitHub", async () => {
		const { context, accountId } = await owner();
		await expect(connections(context)).resolves.toEqual([]);
		await expect(composioRequests(accountId)).resolves.toEqual([]);
	});

	it("keeps the key, tokens and links out of storage, answers and the log", async () => {
		const { context } = await owner();
		const link = await startConnecting(context);
		expect(link).toContain("LINKMARKER");
		const duringAttempt = await stored(context);
		await comeBack(context, await consentAt(context, link));
		const catalogue = await (await context.request.get("/api/apps/catalogue")).text();
		expect(catalogue).toContain("GitHub");

		const kept = [
			duringAttempt,
			await stored(context),
			JSON.stringify(await connections(context)),
			catalogue,
			await readFile(inject("stageLog"), "utf8"),
		].join("\n");
		for (const marker of ["KEYMARKER", "LINKMARKER", "TOKENMARKER", "SECRETMARKER"]) {
			expect(kept).not.toContain(marker);
		}
	});
});

describe("a return that doesn't connect", () => {
	const nothingLeft = async (context: BrowserContext, accountId: string) => {
		await expect(connections(context)).resolves.toEqual([]);
		await expect.poll(() => composioAccounts(accountId), { timeout: 10_000 }).toEqual([]);
		await expect.poll(() => stored(context), { timeout: 10_000 }).not.toContain("app-");
	};

	it.each([
		["cancelled", { cancel: true }, "You cancelled at GitHub, so nothing was saved."],
		["failed", { fail: true }, "GitHub didn’t finish connecting, and nothing was saved."],
	] as const)("says it was %s and leaves nothing", async (_, consent, said) => {
		const { context, accountId } = await owner();
		await plan({ consent });
		const page = await context.newPage();
		await open(page, "/?view=apps");
		await appRow(page, "GitHub").click();
		await page.getByRole("button", { name: "Connect GitHub" }).click();

		const sheet = page.getByRole("dialog", { name: "GitHub", exact: true });
		await sheet.getByText(said).waitFor();
		await nothingLeft(context, accountId);
	});

	it("says it took too long and deletes the account the link made", async () => {
		const { context, accountId } = await owner();
		await plan({ linkExpiresAt: new Date(Date.now() - 1000).toISOString() });
		const callback = await consentAt(context, await startConnecting(context));

		const landed = await comeBack(context, callback);
		expect(landed.search).toBe("?view=apps&app=github&outcome=expired");
		const page = await context.newPage();
		await open(page, landed.pathname + landed.search);
		await page.getByText("That took longer than ten minutes").waitFor();
		await nothingLeft(context, accountId);
	});

	it("deletes the account of a link the owner never came back from", async () => {
		const { context, accountId } = await owner();
		await plan({ linkExpiresAt: new Date(Date.now() - 3_600_000).toISOString() });
		const callback = await consentAt(context, await startConnecting(context));

		await nothingLeft(context, accountId);
		expect(outcome(await comeBack(context, callback))).toBe("spent");
		await expect(connections(context)).resolves.toEqual([]);
	});

	it("refuses a replay and keeps the one connection", async () => {
		const { context } = await owner();
		const callback = await consentAt(context, await startConnecting(context));
		const landed = await Promise.all([comeBack(context, callback), comeBack(context, callback)]);
		expect(new Set(landed.map(outcome))).toEqual(new Set(["connected", "spent"]));
		expect(outcome(await comeBack(context, callback))).toBe("spent");
		await expect(connections(context)).resolves.toHaveLength(1);
	});

	it("refuses another owner's return, and ends the attempt for both", async () => {
		const alice = await owner();
		const bob = await owner();
		const callback = await consentAt(bob.context, await startConnecting(alice.context));

		const landed = await comeBack(bob.context, callback);
		expect(outcome(landed)).toBe("spent");
		const page = await bob.context.newPage();
		await open(page, landed.pathname + landed.search);
		await page.getByText("was already used, or was started somewhere else").waitFor();
		await nothingLeft(bob.context, bob.accountId);
		expect(outcome(await comeBack(alice.context, callback))).toBe("spent");
		await nothingLeft(alice.context, alice.accountId);
	});

	it("refuses the same owner's other session and a visitor without one", async () => {
		const user = gitHubUser();
		const first = await owner({ user });
		const second = await owner({ user });
		expect(second.accountId).toBe(first.accountId);
		const elsewhere = await consentAt(first.context, await startConnecting(first.context));
		expect(outcome(await comeBack(second.context, elsewhere))).toBe("spent");
		await nothingLeft(first.context, first.accountId);

		const signedOut = await consentAt(first.context, await startConnecting(first.context));
		const { context: visitor } = await newVisitor();
		expect((await comeBack(visitor, signedOut)).pathname).toBe("/sign-in");
		expect(outcome(await comeBack(first.context, signedOut))).toBe("spent");
		await nothingLeft(first.context, first.accountId);
	});

	it("refuses an account the attempt didn't make or Composio says is someone else's", async () => {
		const { context, accountId } = await owner();
		expect(outcome(await connect(context, { accountInReturn: "ca_other" }))).toBe("spent");
		await nothingLeft(context, accountId);
		expect(outcome(await connect(context, { elsewhere: true }))).toBe("failed");
		await nothingLeft(context, accountId);
	});
});

describe("what can be connected", () => {
	it("offers only the apps set up in Composio", async () => {
		const { context } = await owner();
		await plan({ setups: { gmail: [] } });
		const page = await context.newPage();
		await open(page, "/?view=apps");
		await appRow(page, "Stripe").waitFor();
		for (const missing of ["Gmail", "Google Calendar", "Key Only"]) {
			expect(await appRow(page, missing).count()).toBe(0);
		}
		const refused = await context.request.post("/api/apps/gmail/connect");
		expect(refused.status()).toBe(404);

		await plan({});
		await open(page, "/?view=apps");
		await appRow(page, "Gmail").click();
		await page.getByRole("button", { name: "Continue to Gmail" }).waitFor();
	});

	it("names an account for its owner only, and says when the name is taken", async () => {
		const { context } = await owner();
		const shop = await connected(context, {}, "stripe");
		const other = await connected(context, {}, "stripe");
		const name = async (as: BrowserContext, id: string, data: unknown) =>
			(await as.request.put(`/api/apps/connections/${id}/name`, { data })).status();
		expect(await name(context, shop, { name: "  Shop " })).toBe(204);
		expect((await connections(context)).map(({ who }) => who)).toEqual(["Shop", undefined]);
		expect(await name(context, other, { name: "Shop" })).toBe(409);
		expect(await name(context, other, { name: "x".repeat(256) })).toBe(400);
		const stranger = await owner();
		expect(await name(stranger.context, shop, { name: "Theirs" })).toBe(404);
	});

	it("offers another try when Composio is down, and keeps connected apps", async () => {
		const { context } = await owner();
		await connect(context, { who: "octo-kept" });
		await plan({ catalogueDown: true });
		const page = await context.newPage();
		await open(page, "/?view=apps");
		await page.getByText("The list of apps didn’t load").waitFor();
		await appRow(page, "GitHub").getByText("octo-kept").waitFor();
		await plan({});
		await page.getByRole("button", { name: "Try again" }).click();
		await appRow(page, "Stripe").waitFor();
	});

	it("says apps aren't set up without a Composio key", async () => {
		const { context } = await owner();
		expect((await context.request.delete("/api/apps/__test/key")).status()).toBe(204);
		const page = await context.newPage();
		await open(page, "/?view=apps");
		await page.getByText("Apps aren’t set up here").waitFor();
		expect((await context.request.post("/api/apps/github/connect")).status()).toBe(403);
	});

	it("still lets the owner disconnect once the Composio key is gone", async () => {
		const { context } = await owner();
		await connect(context, { who: "octo-stranded" });
		expect((await context.request.delete("/api/apps/__test/key")).status()).toBe(204);
		const page = await context.newPage();
		await open(page, "/?view=apps");
		await page.getByText(/Bots can’t use the accounts you connected/).waitFor();
		await appRow(page, "GitHub").click();
		await chooseForAccount(page, gitHubSheet(page), "octo-stranded", "Disconnect…");
		await disconnectSheet(page).getByRole("button", { name: "Disconnect" }).click();
		await expect.poll(() => connections(context)).toEqual([]);
	});

	it("answers nobody without a session", async () => {
		const { context } = await newVisitor();
		const answers = await Promise.all([
			context.request.get("/api/apps"),
			context.request.get("/api/apps/catalogue"),
			context.request.post("/api/apps/github/connect"),
		]);
		expect(answers.map((each) => each.status())).toEqual([401, 401, 401]);
	});
});

describe("choosing which bots use an app", () => {
	const openSettings = async (page: Page, bot: string) => {
		if (bot !== "Ditto") {
			await page
				.getByRole("button", { name: new RegExp(`^${bot}`) })
				.first()
				.click();
		}
		await page.getByRole("button", { name: `${bot}’s settings` }).click();
		return page.getByRole("dialog", { name: `${bot}’s settings` });
	};

	it("starts off for every bot, and keeps what the owner chose in the bot's settings", async () => {
		const { context, workspaceId, botId } = await owner();
		const writer = await addSpecialist(context, workspaceId, "Writer");
		const github = await connected(context, "octo-work");
		const access = appAccess(context, workspaceId);
		expect(await access.all()).toEqual([]);
		for (const bot of [botId, writer]) {
			expect(await access.check(bot, github)).toEqual({ refused: "off" });
		}

		await plan({ repositories: { "acme/web": 1, "acme/api": 2 } });
		const page = await context.newPage();
		page.setDefaultTimeout(8_000);
		await open(page, "/?panel=computer");
		const settings = await openSettings(page, "Writer");
		await settings.getByRole("button", { name: /^Apps.*None switched on/ }).click();
		await settings.getByRole("switch", { name: /octo-work/ }).click();
		await settings.getByText("GitHub, no repositories yet").waitFor();
		await settings.getByRole("button", { name: "Choose repositories" }).click();
		const chooser = page.getByRole("dialog", { name: "Writer’s repositories" });
		await chooser.getByText("None chosen. Writer can’t use GitHub yet.").waitFor();
		expect(await access.check(writer, github)).toEqual({ refused: "not-chosen" });
		await chooser.getByRole("checkbox", { name: "acme/web" }).click();
		await chooser.getByText("1 of 2 chosen").waitFor();
		await expect.poll(() => access.check(writer, github)).toEqual({ may: "send" });
		expect(await access.check(writer, github, { owner: "acme", repo: "api" })).toEqual({
			refused: "not-chosen",
		});
		expect(await access.check(botId, github)).toEqual({ refused: "off" });

		await open(page, "/?panel=computer");
		const again = await openSettings(page, "Writer");
		await again.getByRole("button", { name: /^Apps.*GitHub, 1 repository/ }).click();
		await again.getByRole("switch", { name: /octo-work/ }).click();
		await expect.poll(() => access.check(writer, github)).toEqual({ refused: "off" });
	});

	it("switches two accounts of one app separately", async () => {
		const { context, workspaceId, botId } = await owner();
		const work = await connected(context, "octo-work");
		const home = await connected(context, "octo-home");
		await plan({ repositories: { "acme/web": 1 } });
		const access = appAccess(context, workspaceId);
		expect(await access.turn(work, botId, true)).toBe(204);
		expect(await access.choose(work, botId, "acme/web")).toBe(204);
		expect(await access.check(botId, work)).toEqual({ may: "send" });
		expect(await access.check(botId, home)).toEqual({ refused: "off" });
		expect(await access.turn(home, botId, true)).toBe(204);
		expect(await access.check(botId, home)).toEqual({ refused: "not-chosen" });
		const page = await context.newPage();
		await open(page, "/?panel=computer");
		const settings = await openSettings(page, "Ditto");
		await settings.getByText("GitHub, 1 repository", { exact: true }).waitFor();
		expect(await access.turn(work, botId, false)).toBe(204);
		expect(await access.check(botId, work)).toEqual({ refused: "off" });
		expect(await access.check(botId, home)).toEqual({ refused: "not-chosen" });
	});

	it("offers only the account's own repositories, from every page of them", async () => {
		const { context, workspaceId, botId, accountId } = await owner();
		const github = await connected(context, "octo-many");
		const many = Object.fromEntries(
			Array.from({ length: 100 }, (_, at) => [`acme/r${String(at).padStart(3, "0")}`, at + 1]),
		);
		await plan({ repositories: { ...many, "zeta/last": 500 } });
		const access = appAccess(context, workspaceId);
		expect(await access.choose(github, botId, "zeta/last")).toBe(409);
		await access.turn(github, botId, true);
		expect(await access.choose(github, botId, "zeta/last")).toBe(204);
		expect(await access.choose(github, botId, "someone/else")).toBe(409);
		expect(await access.check(botId, github, { owner: "someone", repo: "else" })).toEqual({
			refused: "not-chosen",
		});
		const listings = (await composioRequests(accountId)).filter(({ path }) =>
			path.includes("LIST_REPOSITORIES"),
		);
		expect(listings.map(({ body }) => body.arguments)).toMatchObject([{ page: 1 }, { page: 2 }]);
	});

	it("offers another try when the repositories don't load, and can still switch off", async () => {
		const { context, workspaceId, botId } = await owner();
		const github = await connected(context, "octo-down");
		await plan({ repositories: { "acme/web": 1 } });
		const access = appAccess(context, workspaceId);
		await access.turn(github, botId, true);
		await access.choose(github, botId, "acme/web");

		await plan({ repositoriesDown: true });
		const page = await context.newPage();
		page.setDefaultTimeout(8_000);
		await open(page, "/?panel=computer");
		const settings = await openSettings(page, "Ditto");
		await settings.getByRole("button", { name: /^Apps.*GitHub, 1 repository/ }).click();
		await settings.getByRole("button", { name: "1 repository", exact: true }).click();
		const chooser = page.getByRole("dialog", { name: "Ditto’s repositories" });
		await chooser.getByText("The full list didn’t load.").waitFor();
		await plan({ repositories: { "acme/web": 1, "acme/api": 2 } });
		await chooser.getByRole("button", { name: "Try again" }).click();
		await chooser.getByText("1 of 2 chosen").waitFor();
		await plan({ repositoriesDown: true });
		expect(await access.turn(github, botId, false)).toBe(204);
		expect(await access.check(botId, github)).toEqual({ refused: "off" });
	});

	it("takes changes only from the owner, for a connected account and a bot on the team", async () => {
		const { context, workspaceId, botId } = await owner();
		const github = await connected(context, "octo-mine");
		const access = appAccess(context, workspaceId);
		const stranger = await owner();
		const theirs = appAccess(stranger.context, workspaceId);
		expect(await theirs.turn(github, botId, true)).toBe(404);
		expect(await theirs.all()).toBe(404);
		const { context: visitor } = await newVisitor();
		expect(await appAccess(visitor, workspaceId).turn(github, botId, true)).toBe(401);
		const own = appAccess(stranger.context, stranger.workspaceId);
		expect(await own.turn(github, stranger.botId, true)).toBe(404);

		expect(await access.turn(github, "bot-unknown", true)).toBe(404);
		expect(await access.turn("not-connected", botId, true)).toBe(404);
		expect(await access.all()).toEqual([]);
		expect(await access.check("bot-unknown", github)).toEqual({ refused: "not-a-member" });
	});
});

describe("disconnecting an app", () => {
	const used = async (consent: { who: string; providerId?: string }) => {
		const { context, workspaceId, botId, ...rest } = await owner();
		const github = await connectAnother(context, consent);
		const access = appAccess(context, workspaceId);
		await plan({ repositories: { "acme/web": 1 } });
		expect(await access.turn(github, botId, true)).toBe(204);
		expect(await access.choose(github, botId, "acme/web")).toBe(204);
		expect(await access.check(botId, github)).toEqual({ may: "send" });
		return { ...rest, context, workspaceId, botId, github, access };
	};
	const connectAnother = async (
		context: BrowserContext,
		consent: { who?: string; providerId?: string; label?: string },
	) => {
		await connect(context, consent);
		const made = (await connections(context)).at(-1);
		if (!made) throw new Error("GitHub didn't connect");
		return made.id;
	};
	const endingCalls = async (accountIds: readonly string[]) => {
		const requests = (await (await composio("requests")).json()) as ComposioRequest[];
		return requests.flatMap(({ method, path }) => {
			const of = accountIds.findIndex((id) => path.startsWith(`/connected_accounts/${id}`));
			return of < 0 ? [] : [`${path.endsWith("/revoke") ? "revoke" : method.toLowerCase()} ${of}`];
		});
	};
	const accountIdsOf = async (accountId: string) =>
		(await composioAccounts(accountId)).map(({ id }) => id);
	const cleanedUp = (accountId: string) =>
		expect.poll(() => composioAccounts(accountId), { timeout: 10_000 }).toEqual([]);

	it("takes it from every bot, revokes the access and deletes the account", async () => {
		const { context, workspaceId, accountId, user, botId, github, access } = await used({
			who: "octo-leaving",
		});
		const writer = await addSpecialist(context, workspaceId, "Writer");
		expect(await access.turn(github, writer, true)).toBe(204);
		const accounts = await accountIdsOf(accountId);

		const page = await context.newPage();
		page.setDefaultTimeout(8_000);
		await open(page, "/?view=apps");
		await appRow(page, "GitHub").click();
		await chooseForAccount(page, gitHubSheet(page), "octo-leaving", "Disconnect…");
		const sheet = disconnectSheet(page);
		await sheet.getByText("Ditto and Writer lose it at once").waitFor();
		await sheet.getByRole("button", { name: "Disconnect" }).click();
		await page.getByText("octo-leaving is disconnected").waitFor();
		await expect.poll(() => appRow(page, "GitHub").getByText("Connected").count()).toBe(0);

		expect(await access.all()).toEqual([]);
		for (const bot of [botId, writer]) {
			expect(await access.check(bot, github)).toEqual({ refused: "off" });
		}
		await cleanedUp(accountId);
		expect(await endingCalls(accounts)).toEqual(["revoke 0", "delete 0"]);
		expect(await access.turn(github, botId, true)).toBe(404);

		const signedInAgain = await newVisitorContext();
		await signInWithGitHub(signedInAgain, user);
		expect((await signedInAgain.request.get("/api/apps")).status()).toBe(200);

		const again = await connectAnother(context, { who: "octo-leaving" });
		expect(again).not.toBe(github);
		for (const bot of [botId, writer]) {
			expect(await access.check(bot, again)).toEqual({ refused: "off" });
		}
	});

	it("ends every bot's access before it asks Composio, and finishes after an interruption", async () => {
		const { context, accountId, botId, github, access } = await used({ who: "octo-interrupted" });
		const accounts = await accountIdsOf(accountId);
		await plan({ revoke: "hold" });
		const leaving = disconnectApp(context, github);
		await expect.poll(() => endingCalls(accounts)).toEqual(["revoke 0"]);
		expect(await access.check(botId, github)).toEqual({ refused: "off" });
		expect(await connections(context)).toEqual([]);
		await evictCredentials(context);
		expect((await leaving).status).toBe(503);

		await plan({});
		await makeCleanUpDue(context);
		await cleanedUp(accountId);
		expect(await endingCalls(accounts)).toEqual(["revoke 0", "revoke 0", "delete 0"]);
		expect(await connections(context)).toEqual([]);
		expect(await access.all()).toEqual([]);
		expect(await disconnectApp(context, github)).toEqual({ status: 200, body: { revoked: true } });
	});

	it("says when the app couldn't be asked, with where to revoke it, and tries again", async () => {
		const { context, accountId, access } = await used({ who: "octo-unasked" });
		const accounts = await accountIdsOf(accountId);
		await plan({ revoke: 500 });
		const page = await context.newPage();
		page.setDefaultTimeout(8_000);
		await open(page, "/?view=apps");
		await appRow(page, "GitHub").click();
		await chooseForAccount(page, gitHubSheet(page), "octo-unasked", "Disconnect…");
		await disconnectSheet(page).getByRole("button", { name: "Disconnect" }).click();
		const told = page.getByRole("dialog", { name: "GitHub may still list Composio" });
		await told.getByText("Ditto keeps trying.").waitFor();
		const link = told.getByRole("link", { name: "Open GitHub’s access page" });
		expect(await link.getAttribute("href")).toBe("https://github.com/settings/applications");
		expect(await access.all()).toEqual([]);
		expect(await composioAccounts(accountId)).toHaveLength(1);

		await open(page, "/");
		await page.getByRole("button", { name: /^Apps.*GitHub: check its access/ }).click();
		const left = page.getByRole("region", { name: "Access that may be left" });
		await left.getByText(/lost octo-unasked/).waitFor();
		await left.getByRole("button", { name: "Done with octo-unasked" }).click();
		await expect.poll(() => left.count()).toBe(0);
		await open(page, "/?view=apps");
		await appRow(page, "GitHub").waitFor();
		expect(await left.count()).toBe(0);

		await plan({});
		await makeCleanUpDue(context);
		await cleanedUp(accountId);
		expect(await endingCalls(accounts)).toEqual(["revoke 0", "revoke 0", "delete 0"]);
		expect(await connections(context)).toEqual([]);
	});

	it("stops asking after six tries, and still deletes the account", async () => {
		const { context, accountId, github } = await used({ who: "octo-down" });
		const accounts = await accountIdsOf(accountId);
		await plan({ revoke: 500, deleteDown: true });
		expect((await disconnectApp(context, github)).body).toEqual({
			revoked: false,
			why: "trying-again",
		});
		const revokes = async () =>
			(await endingCalls(accounts)).filter((each) => each === "revoke 0").length;
		const deletes = async () =>
			(await endingCalls(accounts)).filter((each) => each === "delete 0").length;
		for (let tries = 2; tries <= 6; tries += 1) {
			expect(await deletes()).toBe(0);
			await makeCleanUpDue(context);
			await expect.poll(revokes).toBe(tries);
		}
		await expect.poll(deletes).toBe(1);
		await plan({});
		await makeCleanUpDue(context);
		await cleanedUp(accountId);
		expect(await revokes()).toBe(6);
		expect((await disconnectApp(context, github)).body).toEqual({
			revoked: false,
			why: "not-possible",
		});
	});

	it.each([400, 404, 409] as const)(
		"doesn't ask again after Composio's %s, and says so",
		async (revoke) => {
			const { context, accountId, github } = await used({ who: "octo-expired" });
			const accounts = await accountIdsOf(accountId);
			await plan({ revoke });
			expect((await disconnectApp(context, github)).body).toEqual({
				revoked: false,
				why: "not-possible",
			});
			await cleanedUp(accountId);
			expect(await endingCalls(accounts)).toEqual(["revoke 0", "delete 0"]);
		},
	);

	it("leaves another account and its bots alone", async () => {
		const { context, accountId, botId, github: work, access } = await used({ who: "octo-work" });
		const home = await connectAnother(context, { who: "octo-home" });
		await plan({ repositories: { "acme/web": 1 } });
		await access.turn(home, botId, true);
		await access.choose(home, botId, "acme/web");
		const accounts = await accountIdsOf(accountId);

		expect((await disconnectApp(context, work)).body).toEqual({ revoked: true });
		await expect.poll(() => composioAccounts(accountId)).toHaveLength(1);
		expect(await endingCalls(accounts)).toEqual(["revoke 0", "delete 0"]);
		expect((await connections(context)).map(({ id }) => id)).toEqual([home]);
		expect(await access.check(botId, work)).toEqual({ refused: "off" });
		expect(await access.check(botId, home)).toEqual({ may: "send" });
	});

	it("doesn't revoke while another connection didn't say whose it is", async () => {
		const { context, accountId, github: first } = await used({ who: "octo-twice" });
		const second = await connectAnother(context, {});
		const accounts = await accountIdsOf(accountId);
		const page = await context.newPage();
		page.setDefaultTimeout(8_000);
		await open(page, "/?view=apps");
		await appRow(page, "GitHub").click();
		await chooseForAccount(page, gitHubSheet(page), "octo-twice", "Disconnect…");
		await page.getByRole("button", { name: "Disconnect", exact: true }).click();
		const told = page.getByRole("dialog", { name: "GitHub may still list Composio" });
		await told.getByText("could also end another account you connected").waitFor();
		await expect.poll(() => composioAccounts(accountId)).toHaveLength(1);
		expect(await endingCalls(accounts)).toEqual(["delete 0"]);
		expect((await disconnectApp(context, first)).body).toEqual({ revoked: false, why: "shared" });

		expect((await disconnectApp(context, second)).body).toEqual({ revoked: true });
		await cleanedUp(accountId);
		expect(await endingCalls(accounts)).toEqual(["delete 0", "revoke 1", "delete 1"]);
	});

	it("doesn't revoke later what the owner connected again meanwhile", async () => {
		const { context, accountId, github } = await used({ who: "octo-back" });
		await plan({ revoke: 500 });
		await disconnectApp(context, github);
		const accounts = await accountIdsOf(accountId);
		const again = await connectAnother(context, { who: "octo-back" });
		await plan({});
		await makeCleanUpDue(context);
		await expect.poll(() => composioAccounts(accountId)).toHaveLength(1);
		expect(await endingCalls(accounts)).toEqual(["revoke 0", "delete 0"]);
		expect((await connections(context)).map(({ id }) => id)).toEqual([again]);
	});

	it("disconnects only for the owner, and leaves everything as it was when it can't start", async () => {
		const { context, botId, github, access } = await used({ who: "octo-mine" });
		const stranger = await owner();
		expect((await disconnectApp(stranger.context, github)).status).toBe(404);
		const { context: visitor } = await newVisitor();
		expect((await disconnectApp(visitor, github)).status).toBe(401);
		await failNextOfCredentials(context, { alarms: 1 });
		expect((await disconnectApp(context, github)).status).toBe(503);
		expect(await access.check(botId, github)).toEqual({ may: "send" });
		expect(await connections(context)).toHaveLength(1);
	});
});
