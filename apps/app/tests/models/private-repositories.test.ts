import { readFile } from "node:fs/promises";

import { afterEach, describe, expect, inject, it, onTestFinished } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type {
	ActionApproval,
	DelegatedTask,
	GatedOutcome,
	PushOutcome,
	ShellJob,
} from "../../src/workspace-rpc.ts";
import { WORK_THREAD_NAME } from "../../src/workspace-rpc.ts";
import { type FakePull, GITHUB_APP, type LostAnswer } from "../auth/fake-github-app.ts";
import { gitHubUser, open } from "../auth/visitor.ts";
import { appAccess, disconnectApp, evictCredentials, plan } from "../workspace/connect-app.ts";
import { at, computer, start, stop } from "./computer.ts";
import { addSpecialist, owner, send, stored as credentialsStored } from "./owner.ts";
import {
	address,
	adds,
	call,
	choose,
	codeOf,
	comesBack,
	gitHubApp,
	held,
	install,
	installationOf,
	newRepositoryId,
	outcomeOf,
	signedInToGitHub,
	signInAs,
	START,
	visit,
	withCode,
} from "./private-code.ts";
import {
	releaseWorkersAiTurn,
	replyToNextTurnOf,
	replyToNextWorkersAiTurn,
	workersAiConversations,
} from "./workers-ai.ts";

type Owner = Awaited<ReturnType<typeof owner>>;
type Held = Awaited<ReturnType<typeof held>>;

const TOKEN = /ghs_|gho_|eC1hY2Nlc3MtdG9rZW46/;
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

const localDockerReachesTheWorker = `timeout 30 sh -c 'until [ "$(curl -s -o /dev/null -w "%{http_code}" http://git.ditto.internal/)" = 403 ]; do sleep 0.2; done'`;

async function untilGitIsIntercepted(signedIn: Owner, worker: Held) {
	const { exit } = await runs(signedIn, worker, localDockerReachesTheWorker);
	expect(exit, "Docker's egress sidecar never reached the local Worker").toBe(0);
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
				{ id: newRepositoryId(), name: `${user.login}/open`, isPublic: true },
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
		expect(await sheet.getByRole("button", { name: /^More for / }).count()).toBe(1);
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

		await untilGitIsIntercepted(signedIn, worker);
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
		expect(pushed.output).toContain("Ditto: git push isn't possible from the shell");
		const asked = (await gitHubApp("asked")) as { repository: string; service: string }[];
		expect(
			asked.filter((each) => each.repository === web && each.service === "git-receive-pack"),
		).toEqual([]);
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

describe("pushing a branch and opening a pull request (#213)", () => {
	afterEach(async () => {
		await gitHubApp("down", "PUT", false);
		await gitHubApp("lose", "PUT", null);
	});

	const COMMIT = "git -c user.name=A -c user.email=a@example.com commit -q";

	async function cloned(title: string) {
		const signedIn = await withCode("web");
		const { context, workspaceId, installation, switches } = signedIn;
		const [web = ""] = installation.full;
		await switches(web);
		await start(context, workspaceId);
		onTestFinished(() => stop(context, workspaceId));
		const worker = await held(signedIn, title);
		const run = async (command: string) => {
			const job = await runs(signedIn, worker, command);
			expect(job.exit, job.output).toBe(0);
			return job.output.trim();
		};
		const commits = async (name: string, more = "") =>
			run(
				`cd web && mkdir -p "$(dirname ${name})" && echo ${crypto.randomUUID()} > ${name} && git add -A && ${COMMIT} -m "Change ${name}" ${more} && git rev-parse HEAD`,
			);
		await untilGitIsIntercepted(signedIn, worker);
		await run(`git clone -q ${address(web)} web`);
		const asked = {
			repository: web,
			folder: "web",
			branch: "fix/date",
			title: "Fix the date",
			body: "It was a day off.",
		};
		const opens = (changed: Partial<typeof asked> = {}) =>
			call<PushOutcome>(signedIn, "openPullRequest", [
				worker.thread,
				worker.turn,
				{ ...asked, ...changed },
				crypto.randomUUID(),
			]);
		const waits = async (changed: Partial<typeof asked> = {}) => {
			const outcome = await opens(changed);
			if (!("refused" in outcome) || outcome.refused !== "needs-approval") {
				throw new Error(JSON.stringify(outcome));
			}
			const { approval } = outcome;
			expect(approval.status).toBe("pending");
			if (approval.action.kind !== "push") throw new Error(approval.action.kind);
			return { ...approval, action: approval.action };
		};
		const answers = async ({ id, digest }: ActionApproval, decision = "approve") => {
			const answer = await context.request.post(at(workspaceId, `/approvals/${id}`), {
				data: { decision, digest },
			});
			return answer.status();
		};
		const settles = async (action: string, answer: string) =>
			(
				await context.request.post(at(workspaceId, `/tasks/${worker.task}/actions/${action}`), {
					data: { answer },
				})
			).status();
		const kept = async <T>(prefix: string) => {
			const path = at(workspaceId, `/__test/computer/stored?prefix=${prefix}`);
			return Object.values((await (await context.request.get(path)).json()) as Record<string, T>);
		};
		const branch = (name = asked.branch) =>
			gitHubApp(`branch?${new URLSearchParams({ repository: web, branch: name }).toString()}`);
		const pulls = async () =>
			((await gitHubApp("pulls")) as FakePull[]).filter(({ repository }) => repository === web);
		const pushes = async () =>
			((await gitHubApp("asked")) as { path: string; repository: string }[]).filter(
				({ path, repository }) => repository === web && path.endsWith("/git-receive-pack"),
			).length;
		return {
			...signedIn,
			web,
			worker,
			run,
			commits,
			opens,
			waits,
			answers,
			settles,
			kept,
			branch,
			pulls,
			pushes,
		};
	}

	const uncertainOf = (outcome: PushOutcome) => {
		if (!("refused" in outcome) || outcome.refused !== "uncertain") {
			throw new Error(JSON.stringify(outcome));
		}
		return outcome.action;
	};
	const lose = (what: LostAnswer) => gitHubApp("lose", "PUT", what);

	it("pushes only the approved commit, once, and opens one pull request", async () => {
		const code = await cloned("Fix the date");
		const { run, commits, opens, waits, answers, branch, pulls, pushes, web } = code;
		const first = await commits("src/date.ts");
		const shellPush = async () => {
			const command = `cd web && git push ${address(web)} HEAD:refs/heads/fix/date`;
			return (await runs(code, code.worker, command)).output;
		};
		expect(await shellPush()).toContain("Ditto: git push isn't possible from the shell");
		const old = await waits();
		expect(old.action).toMatchObject({
			repository: web,
			branch: "fix/date",
			into: "main",
			commit: first,
			files: [{ path: "src/date.ts", added: 1, removed: 0 }],
			title: "Fix the date",
		});
		expect(await opens()).toMatchObject({ refused: "awaiting-approval" });
		expect(await answers(old, "always")).toBe(409);
		expect(await answers(old)).toBe(200);
		expect(await shellPush()).toContain("Ditto: git push isn't possible from the shell");

		const second = await commits("src/date.ts");
		const renewed = await waits();
		expect(renewed.action.commit).toBe(second);
		expect(await code.kept<ActionApproval>(`approval:${old.id}`)).toEqual([
			expect.objectContaining({ status: "withdrawn", replaced: true }),
		]);
		expect(await branch()).toBeNull();
		expect(await pushes()).toBe(0);

		expect(await answers(renewed)).toBe(200);
		const opened = await opens();
		expect(opened).toEqual({
			opened: {
				repository: web,
				number: 1,
				title: "Fix the date",
				url: expect.stringMatching(new RegExp(`/${web}/pull/1$`)),
			},
		});
		expect(await branch()).toBe(second);
		expect(await opens()).toEqual({ ...opened, found: true });
		expect(await pushes()).toBe(1);
		expect(await pulls()).toMatchObject([
			{ branch: "fix/date", into: "main", commit: second, body: "It was a day off." },
		]);

		const third = await commits("src/time.ts");
		expect(await answers(await waits({ title: "Fix the date and time" }))).toBe(200);
		expect(await opens({ title: "Fix the date and time" })).toMatchObject({
			opened: { number: 1, title: "Fix the date and time" },
		});
		expect(await branch()).toBe(third);
		expect(await pulls()).toHaveLength(1);

		await commits("src/time.ts", "--amend");
		expect(await opens()).toEqual({ problem: expect.stringContaining("never force-pushes") });
		expect(await branch()).toBe(third);
		const granted = (await gitHubApp("granted")) as {
			repository: string;
			permissions: Record<string, string>;
		}[];
		const writes = granted
			.filter(({ repository }) => repository === web)
			.map(({ permissions }) => permissions)
			.filter((permissions) => Object.values(permissions).includes("write"));
		expect(new Set(writes.map((each) => JSON.stringify(each)))).toEqual(
			new Set(['{"contents":"write"}', '{"contents":"read","pull_requests":"write"}']),
		);
		expect(await run("cd web && git status --porcelain")).toBe("");
		await releaseWorkersAiTurn(code.accountId);
	}, 170_000);

	it("asks nobody about a push that can't be made, and keeps the work", async () => {
		const code = await cloned("Try it");
		const { context, workspaceId, web, run, commits, opens, waits, answers, kept, branch } = code;
		expect(await opens()).toEqual({ problem: expect.stringContaining("changes no files") });
		const commit = await commits("a.txt");
		expect(await opens({ branch: "main" })).toEqual({
			problem: expect.stringContaining("never pushes to main"),
		});
		const theirs = new URLSearchParams({ repository: web, branch: "theirs" }).toString();
		await gitHubApp(`branch?${theirs}`, "PUT");
		expect(await opens({ branch: "theirs" })).toEqual({
			problem: expect.stringContaining("work this thread didn't push"),
		});
		expect(await opens({ repository: code.unchosen })).toEqual({
			problem: expect.stringContaining("isn't switched on"),
		});
		expect(await kept("approval:")).toEqual([]);

		expect(await answers(await waits({ branch: "late" }))).toBe(200);
		const expired = await context.request.post(
			at(workspaceId, "/__test/computer/expire-approvals"),
		);
		expect(expired.ok()).toBe(true);
		expect(await opens({ branch: "late" })).toMatchObject({ refused: "expired" });
		await commits(".github/workflows/ci.yml");
		const asked = (await kept("approval:")).length;
		expect(await opens({ branch: "ci" })).toEqual({
			workflowFiles: [".github/workflows/ci.yml"],
			patch: expect.objectContaining({ name: "ci.patch" }),
		});
		expect(await kept("approval:")).toHaveLength(asked);
		expect(await run("cat ci.patch")).toContain(".github/workflows/ci.yml");

		await run("cd web && git reset -q --hard HEAD~1");
		expect(await answers(await waits(), "decline")).toBe(200);
		expect(await opens()).toMatchObject({ refused: "declined" });
		const pending = await waits({ branch: "stopped" });
		expect(pending.action.commit).toBe(commit);
		await call(code, "stopWorkThread", [code.botId, code.worker.task, "a-turn"]);
		expect(await kept<ActionApproval>(`approval:${pending.id}`)).toEqual([
			expect.objectContaining({ status: "withdrawn" }),
		]);
		expect(await answers(pending)).toBe(409);
		expect(await opens({ branch: "stopped" })).toEqual({ refused: "cancelled" });
		for (const name of ["fix/date", "late", "ci", "stopped"]) {
			expect(await branch(name)).toBeNull();
		}
		expect(await code.pushes()).toBe(0);
	}, 170_000);

	it("has Ditto's own Git stopped before the computer goes to another thread", async () => {
		const code = await cloned("Read it");
		const { run, commits, opens, worker } = code;
		await commits("a.txt");
		const other = await held(code, "Another");
		await run("cd web && rm .git/config && mkfifo .git/config");
		const reading = opens();
		const gitRuns = "ps -eo comm= | grep -qx git";
		const isReading = async () => (await runs(code, worker, gitRuns)).exit === 0;
		await expect.poll(isReading, { timeout: 20_000 }).toBe(true);
		expect(await sends(code, other, gitRuns)).toMatchObject({ refused: "computer-busy" });

		await call(code, "stopWorkThread", [code.botId, worker.task, "a-turn"]);
		const jobs: string[] = [];
		const hasComputer = async () => {
			const sent = await sends(code, other, gitRuns);
			if ("ran" in sent) jobs.push(sent.ran.answer.job);
			return jobs.length;
		};
		await expect.poll(hasComputer, { timeout: 30_000 }).toBe(1);
		const [first] = jobs;
		expect(await call<ShellJob>(code, "job", [other.thread, first, 50])).toMatchObject({ exit: 1 });
		expect(await reading).toEqual({ refused: "cancelled" });
		await releaseWorkersAiTurn(code.accountId);
	}, 170_000);

	it("looks on GitHub after a lost answer, and never pushes or opens twice", async () => {
		const code = await cloned("Lose it");
		const { commits, opens, waits, answers, settles, branch, pulls, pushes } = code;

		const landed = await commits("a.txt");
		await answers(await waits({ branch: "landed" }));
		await lose("push");
		expect(await opens({ branch: "landed" })).toMatchObject({ opened: { number: 1 } });
		expect(await branch("landed")).toBe(landed);
		expect(await pushes()).toBe(1);

		await answers(await waits({ branch: "unheard" }));
		await lose("push-and-lookups");
		const unheard = uncertainOf(await opens({ branch: "unheard" }));
		expect(unheard).not.toHaveProperty("missing");
		expect(await settles(unheard.id, "once")).toBe(409);
		const tasks = () => code.kept<DelegatedTask>("task:");
		expect((await tasks())[0]?.waitsFor).toEqual({
			kind: "uncertain",
			id: unheard.id,
			checking: true,
		});
		await gitHubApp("down", "PUT", false);
		await expect
			.poll(async () => (await tasks())[0]?.waitsFor, { timeout: 20_000 })
			.toBeUndefined();
		expect(await opens({ branch: "unheard" })).toMatchObject({ opened: { number: 2 } });
		expect(await pushes()).toBe(2);

		await answers(await waits({ branch: "opened" }));
		await lose("pull-request");
		uncertainOf(await opens({ branch: "opened" }));
		expect(await opens({ branch: "opened" })).toMatchObject({ opened: { number: 3 } });
		expect(await pulls()).toHaveLength(3);
		expect(await pushes()).toBe(3);

		await answers(await waits({ branch: "missing" }));
		await lose("push-before-it-lands");
		const missing = uncertainOf(await opens({ branch: "missing" }));
		expect(await branch("missing")).toBeNull();
		expect(uncertainOf(await opens({ branch: "missing" })).id).toBe(missing.id);
		expect(await pushes()).toBe(4);
		expect(await settles(missing.id, "once")).toBe(200);
		expect(await opens({ branch: "missing" })).toMatchObject({ opened: { number: 4 } });
		expect(await pushes()).toBe(5);
		expect(await pulls()).toHaveLength(4);
		await releaseWorkersAiTurn(code.accountId);
	}, 170_000);
});
