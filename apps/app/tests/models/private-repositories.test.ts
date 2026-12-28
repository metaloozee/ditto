import { readFile } from "node:fs/promises";

import type { BrowserContext } from "playwright";
import { afterEach, describe, expect, inject, it, onTestFinished } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { PrivateCode } from "../../src/lib/apps.ts";
import type {
	DelegatedTask,
	GatedOutcome,
	OrderingTurn,
	ShellJob,
	WorkThreadOrder,
} from "../../src/workspace-rpc.ts";
import { WORK_THREAD_NAME } from "../../src/workspace-rpc.ts";
import { type FakeInstallation, GITHUB_APP } from "../auth/fake-github-app.ts";
import type { GitHubIdentity } from "../auth/fake-upstream.ts";
import { gitHubUser, nextGitHubAuthorization, open } from "../auth/visitor.ts";
import {
	appAccess,
	connected,
	disconnectApp,
	evictCredentials,
	plan,
} from "../workspace/connect-app.ts";
import { at, computer, start, stop } from "./computer.ts";
import { addSpecialist, owner, send, stored as credentialsStored } from "./owner.ts";
import {
	releaseWorkersAiTurn,
	replyToNextTurnOf,
	replyToNextWorkersAiTurn,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
	workersAiConversations,
} from "./workers-ai.ts";

type Owner = Awaited<ReturnType<typeof owner>>;

const TOKEN = /ghs_|gho_|eC1hY2Nlc3MtdG9rZW46/;
const START = "/api/apps/github/private-code";
const RETURN = "/api/apps/github/return";

let nextInstallation = 1000;
let nextRepository = 5000;

const gitHubApp = async (path: string, method = "GET", body?: unknown) => {
	const answer = await fetch(`${inject("upstreamUrl")}/__github-app/${path}`, {
		method,
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	return answer.status === 204 ? undefined : ((await answer.json()) as unknown);
};

const install = (installation: FakeInstallation) => gitHubApp("installations", "PUT", installation);

function installationOf(
	{ id, login }: GitHubIdentity,
	...names: string[]
): FakeInstallation & { full: string[] } {
	const repositories = names.map((name) => ({ id: nextRepository++, name: `${login}/${name}` }));
	return {
		id: nextInstallation++,
		account: login,
		usableBy: [id],
		people: { [login]: { id, permission: "admin" } },
		repositories,
		full: repositories.map(({ name }) => name),
	};
}

const codeOf = async (context: BrowserContext) =>
	(await (await context.request.get(START)).json()) as PrivateCode;

async function choose(context: BrowserContext) {
	const started = await context.request.post(START);
	expect(started.status(), await started.text()).toBe(200);
	return new URL(((await started.json()) as { url: string }).url);
}

async function visit(context: BrowserContext, address: URL | string) {
	const answer = await context.request.get(String(address), { maxRedirects: 0 });
	return new URL(answer.headers().location ?? "", inject("appUrl"));
}

async function signInAs(context: BrowserContext, authorize: URL, user: GitHubIdentity) {
	await nextGitHubAuthorization(user);
	return visit(context, authorize);
}

const comesBack = (search: Record<string, string>) => `${RETURN}?${new URLSearchParams(search)}`;

const outcomeOf = ({ searchParams }: URL) => searchParams.get("privateCode");

async function signedInToGitHub() {
	const user = gitHubUser();
	const signedIn = await owner({ user });
	const connection = await connected(signedIn.context, {
		who: user.login,
		providerId: String(user.id),
	});
	return { ...signedIn, connection };
}

async function adds({ context, user }: Pick<Owner, "context" | "user">) {
	const back = await signInAs(context, await choose(context), user);
	expect(outcomeOf(await visit(context, back))).toBe("added");
}

describe("adding private code to GitHub under Apps (#196)", () => {
	it("goes from GitHub's sign-in to its install page, and counts what was chosen", async () => {
		const { context, user } = await signedInToGitHub();
		expect(await codeOf(context)).toEqual({ state: "absent" });
		const authorize = await choose(context);
		expect(authorize.pathname).toBe("/github.com/login/oauth/authorize");
		expect(authorize.searchParams.get("client_id")).toBe(GITHUB_APP.clientId);

		const installs = await visit(context, await signInAs(context, authorize, user));
		expect(installs.pathname).toBe(`/github.com/apps/${GITHUB_APP.slug}/installations/new`);

		const installation = installationOf(user, "one", "two");
		await install({
			...installation,
			repositories: [
				...installation.repositories,
				{ id: nextRepository++, name: `${user.login}/open`, isPublic: true },
			],
		});
		const again = await visit(
			context,
			comesBack({
				installation_id: String(installation.id),
				setup_action: "install",
				state: installs.searchParams.get("state") ?? "",
			}),
		);
		const landed = await visit(context, await signInAs(context, again, user));
		expect(landed.searchParams.get("view")).toBe("apps");
		expect(outcomeOf(landed)).toBe("added");
		expect(await codeOf(context)).toEqual({ state: "added", repositories: 2 });
		expect((await choose(context)).pathname).toContain("/installations/new");
	}, 60_000);

	it("gives nothing for an installation ID typed into the return address", async () => {
		const victim = gitHubUser();
		const theirs = installationOf(victim, "secret");
		await install(theirs);
		const { context, user } = await signedInToGitHub();
		const typed = { installation_id: String(theirs.id), setup_action: "install" };
		expect(outcomeOf(await visit(context, comesBack(typed)))).toBe("failed");

		const installs = await visit(context, await signInAs(context, await choose(context), user));
		const state = installs.searchParams.get("state") ?? "";
		const confirm = await visit(context, comesBack({ ...typed, state }));
		const landed = await visit(context, await signInAs(context, confirm, user));
		expect(outcomeOf(landed)).toBe("failed");
		expect(await codeOf(context)).toEqual({ state: "absent" });
	}, 60_000);

	it("takes only the attempt of this session, once, and the connected account", async () => {
		const mine = await signedInToGitHub();
		const other = await signedInToGitHub();
		await install(installationOf(mine.user, "one"));
		const back = await signInAs(mine.context, await choose(mine.context), mine.user);
		expect(outcomeOf(await visit(other.context, back))).toBe("failed");
		expect(outcomeOf(await visit(mine.context, back))).toBe("added");
		expect(outcomeOf(await visit(mine.context, back))).toBe("failed");
		expect(await codeOf(other.context)).toEqual({ state: "absent" });

		const stranger = gitHubUser();
		await install(installationOf(stranger, "strange"));
		const wrong = await signInAs(other.context, await choose(other.context), stranger);
		expect(outcomeOf(await visit(other.context, wrong))).toBe("other-account");
		expect(await codeOf(other.context)).toEqual({ state: "absent" });
	}, 60_000);

	it("says when the owner cancelled, and when an organization has to approve", async () => {
		const { context, user } = await signedInToGitHub();
		const authorize = await choose(context);
		const state = authorize.searchParams.get("state") ?? "";
		const denied = comesBack({ error: "access_denied", state });
		expect(outcomeOf(await visit(context, denied))).toBe("cancelled");

		await visit(context, await signInAs(context, await choose(context), user));
		const confirm = await visit(context, comesBack({ setup_action: "request" }));
		const landed = await visit(context, await signInAs(context, confirm, user));
		expect(outcomeOf(landed)).toBe("requested");
	}, 60_000);

	it("notices when it was turned off on GitHub, and ends with the account", async () => {
		const signedIn = await signedInToGitHub();
		const { context, user, connection } = signedIn;
		const installation = installationOf(user, "one");
		await install(installation);
		await adds(signedIn);
		await gitHubApp("down", "PUT", true);
		const whileDown = await codeOf(context).finally(() => gitHubApp("down", "PUT", false));
		expect(whileDown).toEqual({ state: "added", repositories: 1 });
		await install({ ...installation, suspended: true });
		expect(await codeOf(context)).toEqual({ state: "absent", problem: "removed" });

		await install(installation);
		await adds(signedIn);
		await evictCredentials(context);
		expect(await codeOf(context)).toEqual({ state: "added", repositories: 1 });
		await disconnectApp(context, connection);
		expect(await codeOf(context)).toEqual({ state: "absent" });
	}, 60_000);

	it("is one GitHub on the Apps page, with one line above a bot's repositories", async () => {
		const signedIn = await signedInToGitHub();
		const { context, user, workspaceId, botId, connection } = signedIn;
		const installation = installationOf(user, "one", "two");
		await install(installation);
		await plan({ repositories: Object.fromEntries(installation.full.map((name) => [name, 1])) });
		expect(await appAccess(context, workspaceId).turn(connection, botId, true)).toBe(204);
		const page = await context.newPage();
		await open(page, "/?view=apps&app=github&privateCode=failed");
		const sheet = page.getByRole("dialog", { name: "GitHub" });
		await sheet.getByText("GitHub didn’t confirm your access. Try again.").waitFor();
		await sheet.getByRole("button", { name: "Add private code" }).waitFor();
		await adds(signedIn);
		await open(page, "/?view=apps&app=github&privateCode=added");
		await sheet.getByText("2 private repositories").waitFor();
		await sheet.getByRole("button", { name: "Change repositories" }).waitFor();
		expect(await sheet.getByRole("button", { name: "Disconnect" }).count()).toBe(1);
	}, 60_000);

	it("isn't set up without the GitHub App's settings", async () => {
		const { context } = await signedInToGitHub();
		const lost = await context.request.delete("/api/apps/__test/github-app");
		expect(lost.status()).toBe(204);
		expect(await codeOf(context)).toEqual({ state: "not-set-up" });
		expect((await context.request.post(START)).status()).toBe(403);
		const page = await context.newPage();
		await open(page, "/?view=apps&app=github&outcome=connected");
		await page.getByText("Private code isn’t set up on this Ditto. Ask whoever runs it.").waitFor();
		expect(await page.getByRole("button", { name: "Add private code" }).count()).toBe(0);
	}, 60_000);
});

describe("private code in a work thread (#196)", () => {
	afterEach(async () => {
		await gitHubApp("down", "PUT", false);
	});

	async function call<T>({ context, workspaceId }: Owner, name: string, args: unknown[]) {
		const response = await context.request.post(at(workspaceId, "/__test/call"), {
			data: { call: name, args },
		});
		expect(response.status(), await response.text()).toBe(200);
		return ((await response.json()) as { answer: T }).answer;
	}

	async function withCode(...names: string[]) {
		const signedIn = await signedInToGitHub();
		const { context, accountId, user, workspaceId, connection } = signedIn;
		onTestFinished(() => retireWorkersAiAccount(accountId));
		await scopeWorkersAiAccount(accountId);
		await useIncluded(context);
		const installation = installationOf(user, ...names);
		await install(installation);
		await adds(signedIn);
		const unchosen = `${user.login}/unchosen`;
		await plan({
			repositories: Object.fromEntries([
				...installation.repositories.map(({ id, name }) => [name, id]),
				[unchosen, nextRepository++],
			]),
		});
		const access = appAccess(context, workspaceId);
		const switches = async (repository: string, on = true, bot = signedIn.botId) => {
			await access.turn(connection, bot, true);
			expect(await access.choose(connection, bot, repository, on)).toBe(204);
		};
		return { ...signedIn, installation, unchosen, switches };
	}

	async function held(signedIn: Owner, title: string, bot = signedIn.botId) {
		await replyToNextTurnOf(
			WORK_THREAD_NAME,
			{ deltas: ["Done."], hold: true },
			signedIn.accountId,
		);
		const turn: OrderingTurn = { id: `turn-${title}`, message: "Fix it in a thread" };
		const order: WorkThreadOrder = { operation: title, title, brief: `Please: ${title}` };
		const { assigned } = await call<{ assigned?: DelegatedTask }>(signedIn, "startWorkThread", [
			bot,
			order,
			turn,
		]);
		const thread = assigned?.bot.id ?? "";
		const running = async () => {
			const path = at(signedIn.workspaceId, `/__test/late/${thread}`);
			const kept = (await (await signedIn.context.request.get(path)).json()) as object;
			return (Object.values(kept) as Partial<Turn>[]).find(({ status }) => status === "running")
				?.id;
		};
		await expect.poll(running, { timeout: 20_000 }).toBeTruthy();
		return { thread, task: assigned?.id ?? "", turn: (await running()) ?? "" };
	}

	type Held = Awaited<ReturnType<typeof held>>;

	const sends = (signedIn: Owner, { thread, turn }: Held, command: string, verdict = "allow") =>
		call<GatedOutcome>(signedIn, "gated", [
			thread,
			turn,
			{ kind: "shell", command },
			verdict,
			crypto.randomUUID(),
		]);

	async function runs(signedIn: Owner, worker: Held, command: string) {
		const sent = await sends(signedIn, worker, command);
		if (!("ran" in sent)) throw new Error(JSON.stringify(sent));
		const job = await call<ShellJob>(signedIn, "job", [worker.thread, sent.ran.answer.job, 50]);
		expect(job.state).toBe("exited");
		return job;
	}

	const address = (repository: string) => `http://git.ditto.internal/${repository}.git`;

	const risks = async ({ context, workspaceId }: Owner) =>
		(
			(await (await context.request.get(at(workspaceId, "/private-code"))).json()) as {
				repositories: string[];
			}
		).repositories;

	it("clones, commits and fetches through real Git, which never gets a token", async () => {
		const signedIn = await withCode("web", "api");
		const { context, workspaceId, installation, unchosen, switches } = signedIn;
		const [web = "", api = ""] = installation.full;
		await switches(web);
		await switches(unchosen);
		await start(context, workspaceId);
		onTestFinished(() => stop(context, workspaceId));
		const worker = await held(signedIn, "Fix the date");

		const cloned = await runs(
			signedIn,
			worker,
			`git clone -q ${address(web)} web && cat web/README.md`,
		);
		expect(cloned).toMatchObject({ exit: 0, output: `code of ${web}\n` });
		expect(cloned.privateCode).toBe(`GitHub (${signedIn.user.login})`);
		expect(await risks(signedIn)).toEqual([web]);

		const refused = await runs(signedIn, worker, `git clone ${address(api)} api`);
		expect(refused.output).toContain(`Ditto: ${api} isn't switched on for this bot`);
		const outside = await runs(signedIn, worker, `git clone ${address(unchosen)} other`);
		expect(outside.output).toContain(`Ditto: the owner didn't choose ${unchosen} for Ditto`);
		const writer = await addSpecialist(context, workspaceId, "Writer");
		expect(
			await call(signedIn, "openGit", [
				{ job: "0".repeat(32), repository: web, direction: "read", step: "list" },
			]),
		).toEqual({ refused: "no-command" });

		const pushed = await runs(
			signedIn,
			worker,
			"cd web && git -c user.name=A -c user.email=a@example.com commit -q --allow-empty -m fix && git fetch origin && git push origin HEAD:fix",
		);
		expect(pushed.exit).not.toBe(0);
		expect(pushed.output).toContain("Ditto: git push isn't possible from the computer");
		const asked = (await gitHubApp("asked")) as { repository: string; service: string }[];
		expect(asked.filter(({ service }) => service === "git-receive-pack")).toEqual([]);
		expect(asked.filter(({ repository }) => [api, unchosen].includes(repository))).toEqual([]);

		const scan = await runs(
			signedIn,
			worker,
			"env; cat /proc/[0-9]*/environ /proc/[0-9]*/cmdline 2>/dev/null | tr '\\0' '\\n'; cat web/.git/config; grep -rlsE 'gh[s]_[a-z0-9]{20}|eC1hY2Nlc3MtdG9rZW4[6]' /work /home /tmp /var /run /etc; true",
		);
		expect(scan.output).not.toMatch(TOKEN);

		const running = await sends(
			signedIn,
			worker,
			"cd web && until git fetch -q origin 2>../said; grep Ditto: ../said; do sleep 1; done",
		);
		await switches(web, false);
		if (!("ran" in running)) throw new Error(JSON.stringify(running));
		const ended = await call<ShellJob>(signedIn, "job", [
			worker.thread,
			running.ran.answer.job,
			50,
		]);
		expect(ended.output).toContain(`Ditto: ${web} isn't switched on for this bot`);

		await switches(web, true, writer);
		const own = await call<GatedOutcome>(signedIn, "gated", [
			signedIn.botId,
			"a-turn-of-its-own",
			{ kind: "shell", command: `git ls-remote ${address(web)}` },
			"allow",
			"a-call",
		]);
		if (!("ran" in own)) throw new Error(JSON.stringify(own));
		const talk = await call<ShellJob>(signedIn, "job", [signedIn.botId, own.ran.answer.job, 20]);
		expect(talk.output).toContain("Ditto: only a work thread can use");

		const minted = (await gitHubApp("tokens")) as string[];
		expect(minted.length).toBeGreaterThan(0);
		const kept = await context.request.get(at(workspaceId, "/__test/computer/stored?prefix="));
		for (const text of [
			await kept.text(),
			await credentialsStored(context),
			await readFile(inject("stageLog"), "utf8"),
		]) {
			expect(text).not.toMatch(TOKEN);
			expect(text).not.toContain(GITHUB_APP.clientSecret);
		}
		await releaseWorkersAiTurn(signedIn.accountId);
	}, 170_000);

	it("counts as reading private data, so an Allow rule alone sends nothing after it", async () => {
		const signedIn = await withCode("web");
		const { context, workspaceId, installation, switches } = signedIn;
		const [web = ""] = installation.full;
		await switches(web);
		await computer(context, workspaceId, [], undefined, undefined, true);
		await start(context, workspaceId);
		onTestFinished(() => stop(context, workspaceId));
		const kept = await context.request.post(at(workspaceId, "/rules"), {
			data: { effect: "allow", kind: "shell", pattern: "*" },
		});
		expect(kept.status()).toBe(201);
		const worker = await held(signedIn, "Read it");
		const sent = await sends(signedIn, worker, "git clone", "unreviewed");
		if (!("ran" in sent)) throw new Error(JSON.stringify(sent));
		const ask = { job: sent.ran.answer.job, repository: web, direction: "read", step: "list" };
		expect(await call(signedIn, "openGit", [ask])).toHaveProperty("token");
		expect(await sends(signedIn, worker, "curl example.com", "unreviewed")).toEqual({
			refused: "needs-review",
		});
		const tasks = await context.request.get(
			at(workspaceId, "/__test/computer/stored?prefix=task:"),
		);
		expect(await tasks.text()).toContain('"appsOpened":[{"id":"github"');

		expect(await call(signedIn, "openGit", [{ ...ask, direction: "write" }])).toEqual({
			refused: "push",
		});
		await gitHubApp("down", "PUT", true);
		expect(await call(signedIn, "openGit", [ask])).toEqual({ refused: "unavailable" });
		await gitHubApp("down", "PUT", false);
		await install({ ...installation, people: {} });
		expect(await call(signedIn, "openGit", [ask])).toEqual({ refused: "no-permission" });
		await disconnectApp(context, signedIn.connection);
		expect(await call(signedIn, "openGit", [ask])).toEqual({ refused: "not-switched-on" });
		expect(await risks(signedIn)).toEqual([web]);

		await call(signedIn, "stopWorkThread", [signedIn.botId, worker.task, "a-turn"]);
		const removed = await context.request.post(
			at(workspaceId, "/__test/computer/remove-old-folders"),
			{ data: { afterMs: 8 * 86_400_000 } },
		);
		expect(removed.status()).toBe(204);
		expect(await risks(signedIn)).toEqual([]);
	}, 90_000);

	it("opens nothing for another owner's bot, even with the same name switched on", async () => {
		const theirs = await withCode("web");
		const [web = ""] = theirs.installation.full;
		await theirs.switches(web);
		const signedIn = await withCode("own");
		const { context, workspaceId, installation, switches } = signedIn;
		await plan({ repositories: { [web]: theirs.installation.repositories[0]?.id ?? 0 } });
		await switches(web);
		await computer(context, workspaceId, [], undefined, undefined, true);
		await start(context, workspaceId);
		onTestFinished(() => stop(context, workspaceId));
		const sent = await sends(signedIn, await held(signedIn, "Look"), "git clone");
		if (!("ran" in sent)) throw new Error(JSON.stringify(sent));
		const ask = { job: sent.ran.answer.job, repository: web, direction: "read", step: "list" };
		expect(await call(signedIn, "openGit", [ask])).toEqual({ refused: "not-chosen" });
		expect(await call(theirs, "openGit", [ask])).toEqual({ refused: "no-command" });
		const [own = ""] = installation.full;
		expect(await call(signedIn, "openGit", [{ ...ask, repository: own }])).toEqual({
			refused: "not-switched-on",
		});
		await releaseWorkersAiTurn(signedIn.accountId);
	}, 90_000);

	it("tells a thread where private code is, and marks what its turn read", async () => {
		const signedIn = await withCode("web");
		const { context, workspaceId, accountId, installation, switches, user } = signedIn;
		const [web = ""] = installation.full;
		await switches(web);
		await computer(context, workspaceId, [], undefined, undefined, true);
		await start(context, workspaceId);
		onTestFinished(() => stop(context, workspaceId));
		const rule = { effect: "allow", kind: "shell", pattern: "*" };
		await context.request.post(at(workspaceId, "/rules"), { data: rule });
		const shell = (command: string) => [{ name: "shell", arguments: { command } }];
		await replyToNextTurnOf(WORK_THREAD_NAME, { calls: shell("git clone") }, accountId);
		await replyToNextTurnOf(WORK_THREAD_NAME, { calls: shell("ls"), hold: true }, accountId);
		await replyToNextTurnOf(WORK_THREAD_NAME, { deltas: ["Done."] }, accountId);
		await replyToNextWorkersAiTurn({
			deltas: ['{"verdict": "allow"}'],
			match: "You review one action",
			account: accountId,
		});
		const { assigned } = await call<{ assigned?: DelegatedTask }>(signedIn, "startWorkThread", [
			signedIn.botId,
			{ operation: "look", title: "Look", brief: "Look at it." },
			{ id: "turn-look", message: "Look at it in a thread" },
		]);
		const jobs = async () => {
			const read = await context.request.get(at(workspaceId, "/__test/computer/control/jobs"));
			return (await read.json()) as ShellJob[];
		};
		await expect.poll(async () => (await jobs()).length, { timeout: 20_000 }).toBe(1);
		const job = (await jobs())[0]?.job;
		const ask = { job, repository: web, direction: "read", step: "list" };
		await expect
			.poll(() => call(signedIn, "openGit", [ask]), { timeout: 20_000 })
			.toHaveProperty("token");
		await expect
			.poll(async () => (await workersAiConversations(accountId)).length, { timeout: 20_000 })
			.toBe(2);
		await releaseWorkersAiTurn(accountId);
		const appsRead = async () => {
			const path = at(workspaceId, `/__test/late/${assigned?.bot.id}`);
			const kept = (await (await context.request.get(path)).json()) as object;
			return (Object.values(kept) as Partial<Turn>[]).flatMap((turn) => turn.appsRead ?? []);
		};
		await expect.poll(appsRead, { timeout: 20_000 }).toEqual([`GitHub (${user.login})`]);
		const said = JSON.stringify(await workersAiConversations(accountId));
		expect(said).toContain("http://git.ditto.internal/OWNER/NAME.git");
	}, 60_000);

	it("warns before every site is allowed, in the conversation and on the Desk", async () => {
		const signedIn = await withCode("web");
		const { context, workspaceId, accountId, installation, switches } = signedIn;
		const [web = ""] = installation.full;
		expect(await risks(signedIn)).toEqual([]);
		await switches(web);
		expect(await risks(signedIn)).toEqual([web]);
		await computer(context, workspaceId, [{ host: "docs.example.com", kind: "navigation" }]);
		await start(context, workspaceId);
		onTestFinished(() => stop(context, workspaceId));
		await replyToNextTurnOf(
			"Ditto",
			{ calls: [{ name: "open_page", arguments: { url: "https://docs.example.com/" } }] },
			accountId,
		);
		const page = await context.newPage();
		await open(page, "/");
		await send(page, "Read the docs");
		const card = page.getByRole("region", { name: "Site request for docs.example.com" });
		const warning = `Your bots can read private code from ${web}.`;
		const asksForAll = async () => {
			await card.getByRole("button", { name: "More options" }).click();
			await page.getByRole("menuitem", { name: "Allow all sites…" }).click();
			await card.getByText(warning).waitFor();
			await card.getByRole("button", { name: "Allow only docs.example.com" }).waitFor();
		};
		await asksForAll();
		await page.getByRole("button", { name: "Desk, 1 request waiting" }).click();
		await asksForAll();
	}, 60_000);
});
