import { readFile } from "node:fs/promises";

import type { BrowserContext, Page } from "playwright";
import { afterEach, describe, expect, inject, it } from "vite-plus/test";

import type { AppConsent, ComposioPlan, ComposioRequest } from "../auth/fake-composio.ts";
import { gitHubUser, newVisitor, open } from "../auth/visitor.ts";
import { owner, stored } from "../models/owner.ts";

const control = (path: string, init?: RequestInit) =>
	fetch(`${inject("upstreamUrl")}/__composio/${path}`, init);

async function plan(next: ComposioPlan) {
	const set = await control("plan", { method: "PUT", body: JSON.stringify(next) });
	expect(set.status).toBe(204);
}

afterEach(() => plan({}));

async function composioRequests(accountId: string) {
	const requests = (await (await control("requests")).json()) as ComposioRequest[];
	return requests.filter((each) => JSON.stringify(each).includes(accountId));
}

async function composioAccounts(accountId: string) {
	const accounts = (await (await control("accounts")).json()) as { owner: string }[];
	return accounts.filter((each) => each.owner === accountId);
}

const connections = async (context: BrowserContext) =>
	(await (await context.request.get("/api/apps")).json()) as {
		id: string;
		app: { id: string };
		who?: string;
	}[];

async function startConnecting(context: BrowserContext, app = "github") {
	const started = await context.request.post(`/api/apps/${app}/connect`);
	expect(started.status(), await started.text()).toBe(200);
	return ((await started.json()) as { url: string }).url;
}

async function consentAt(context: BrowserContext, link: string) {
	const consented = await context.request.get(link, { maxRedirects: 0 });
	expect(consented.status()).toBe(302);
	return consented.headers().location ?? "";
}

async function comeBack(context: BrowserContext, callback: string) {
	const landed = await context.request.get(callback, { maxRedirects: 0 });
	expect(landed.status()).toBe(303);
	return new URL(landed.headers().location ?? "", inject("appUrl"));
}

async function connect(context: BrowserContext, consent: AppConsent, app = "github") {
	await plan({ consent, ownGmailApp: true });
	return comeBack(context, await consentAt(context, await startConnecting(context, app)));
}

const outcome = (landed: URL) => landed.searchParams.get("outcome");

const appRow = (page: Page, name: string) =>
	page.getByRole("main").getByRole("button", { name: new RegExp(`^${name}`) });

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

		const notice = page.getByRole("dialog", { name: "Connect GitHub" });
		await notice.getByText("Gives access to every repository you can access").waitFor();
		await notice.getByText(/Stores that access.*may keep copies of what your bots read/).waitFor();
		await expect(composioRequests(accountId)).resolves.toEqual([]);
		await notice.getByRole("button", { name: "Continue to GitHub" }).click();

		const account = page.getByRole("dialog", { name: "GitHub", exact: true });
		await account.getByText("octo-connected").first().waitFor();
		await account.getByText("Off for every bot").waitFor();
		await expect.poll(() => new URL(page.url()).search).toBe("?view=apps");

		const [link] = (await composioRequests(accountId)).filter(({ path }) => path.endsWith("/link"));
		expect(link?.body.user_id).toBe(accountId);
		const sent = JSON.stringify(await composioRequests(accountId));
		for (const known of [user.login, user.email, user.name]) {
			if (known) expect(sent).not.toContain(known);
		}
	});

	it("asks GitHub for repositories only and tells two accounts apart", async () => {
		const { context } = await owner();
		expect(outcome(await connect(context, { who: "octo-work" }))).toBe("connected");
		expect(outcome(await connect(context, { label: "octo-home" }))).toBe("connected");

		const kept = await connections(context);
		expect(kept.map(({ who }) => who)).toEqual(["octo-work", "octo-home"]);
		expect(new Set(kept.map(({ id }) => id)).size).toBe(2);
		const setups = ((await (await control("requests")).json()) as ComposioRequest[]).filter(
			({ method, path }) => method === "POST" && path === "/auth_configs",
		);
		expect(setups).toHaveLength(1);
		expect(setups[0]?.body).toMatchObject({
			toolkit: { slug: "github" },
			auth_config: { credentials: { scopes: "repo" } },
		});

		const page = await context.newPage();
		await open(page, "/?view=apps");
		await appRow(page, "GitHub").getByText("2 accounts").waitFor();
		await appRow(page, "GitHub").click();
		const accounts = page.getByRole("dialog", { name: "GitHub", exact: true });
		await accounts.getByText("octo-work").first().waitFor();
		await accounts.getByText("octo-home").first().waitFor();
	});

	it("says when the app didn't tell whose account it is", async () => {
		const { context } = await owner();
		await connect(context, {});
		const page = await context.newPage();
		await open(page, "/?view=apps");
		await appRow(page, "GitHub").click();
		await page.getByText("GitHub didn’t say which account this is").waitFor();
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
		await page.getByRole("button", { name: "Continue to GitHub" }).click();

		const sheet = page.getByRole("dialog", { name: "Connect GitHub" });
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
	it("offers Gmail only with the operator's own Google app", async () => {
		const { context } = await owner();
		const page = await context.newPage();
		await open(page, "/?view=apps");
		await expect.poll(() => appRow(page, "Key Only").count()).toBe(0);
		await appRow(page, "Gmail").getByText("Not set up").waitFor();
		await appRow(page, "Gmail").click();
		await page.getByRole("dialog", { name: "Gmail isn’t set up here" }).waitFor();
		const refused = await context.request.post("/api/apps/gmail/connect");
		expect(refused.status()).toBe(404);

		await plan({ ownGmailApp: true });
		await startConnecting(context, "gmail");
		await open(page, "/?view=apps");
		await appRow(page, "Gmail").click();
		await page.getByRole("button", { name: "Continue to Gmail" }).waitFor();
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
