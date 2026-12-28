import type { BrowserContext } from "playwright";
import { expect, inject, onTestFinished } from "vite-plus/test";

import type { Turn } from "../../src/bot-rpc.ts";
import type { PrivateCode } from "../../src/lib/apps.ts";
import type { DelegatedTask, OrderingTurn, WorkThreadOrder } from "../../src/workspace-rpc.ts";
import { WORK_THREAD_NAME } from "../../src/workspace-rpc.ts";
import type { FakeInstallation } from "../auth/fake-github-app.ts";
import type { GitHubIdentity } from "../auth/fake-upstream.ts";
import { gitHubUser, nextGitHubAuthorization } from "../auth/visitor.ts";
import { appAccess, connected, plan } from "../workspace/connect-app.ts";
import { at } from "./computer.ts";
import { owner } from "./owner.ts";
import {
	replyToNextTurnOf,
	retireWorkersAiAccount,
	scopeWorkersAiAccount,
	useIncluded,
} from "./workers-ai.ts";

type Owner = Awaited<ReturnType<typeof owner>>;

export const START = "/api/apps/github/private-code";
export const RETURN = "/api/apps/github/return";

let nextInstallation = 1000;
let nextRepository = 5000;

export const newRepositoryId = () => nextRepository++;

export const gitHubApp = async (path: string, method = "GET", body?: unknown) => {
	const answer = await fetch(`${inject("upstreamUrl")}/__github-app/${path}`, {
		method,
		body: body === undefined ? undefined : JSON.stringify(body),
	});
	return answer.status === 204 ? undefined : ((await answer.json()) as unknown);
};

export const install = (installation: FakeInstallation) =>
	gitHubApp("installations", "PUT", installation);

export function installationOf(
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

export const codeOf = async (context: BrowserContext) =>
	(await (await context.request.get(START)).json()) as PrivateCode;

export async function choose(context: BrowserContext) {
	const started = await context.request.post(START);
	expect(started.status(), await started.text()).toBe(200);
	return new URL(((await started.json()) as { url: string }).url);
}

export async function visit(context: BrowserContext, address: URL | string) {
	const answer = await context.request.get(String(address), { maxRedirects: 0 });
	return new URL(answer.headers().location ?? "", inject("appUrl"));
}

export async function signInAs(context: BrowserContext, authorize: URL, user: GitHubIdentity) {
	await nextGitHubAuthorization(user);
	return visit(context, authorize);
}

export const comesBack = (search: Record<string, string>) =>
	`${RETURN}?${new URLSearchParams(search)}`;

export const outcomeOf = ({ searchParams }: URL) => searchParams.get("privateCode");

export async function signedInToGitHub() {
	const user = gitHubUser();
	const signedIn = await owner({ user });
	const connection = await connected(signedIn.context, {
		who: user.login,
		providerId: String(user.id),
	});
	return { ...signedIn, connection };
}

export async function adds({ context, user }: Pick<Owner, "context" | "user">) {
	const back = await signInAs(context, await choose(context), user);
	expect(outcomeOf(await visit(context, back))).toBe("added");
}

export async function call<T>({ context, workspaceId }: Owner, name: string, args: unknown[]) {
	const response = await context.request.post(at(workspaceId, "/__test/call"), {
		data: { call: name, args },
	});
	expect(response.status(), await response.text()).toBe(200);
	return ((await response.json()) as { answer: T }).answer;
}

export async function withCode(...names: string[]) {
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

export async function held(signedIn: Owner, title: string, bot = signedIn.botId) {
	await replyToNextTurnOf(WORK_THREAD_NAME, { deltas: ["Done."], hold: true }, signedIn.accountId);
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
		return (Object.values(kept) as Partial<Turn>[]).find(({ status }) => status === "running")?.id;
	};
	await expect.poll(running, { timeout: 20_000 }).toBeTruthy();
	return { thread, task: assigned?.id ?? "", turn: (await running()) ?? "" };
}

export type Held = Awaited<ReturnType<typeof held>>;

export const address = (repository: string) => `http://git.ditto.internal/${repository}.git`;
