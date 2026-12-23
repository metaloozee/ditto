import { describe, expect, it } from "vite-plus/test";

import { AppAccess } from "../src/app-access.ts";
import type { AppRepository } from "../src/credentials-rpc.ts";
import { memoryStorage } from "./memory-storage.ts";

const GITHUB = "github-work";
const ISSUES = { slug: "GITHUB_LIST_REPOSITORY_ISSUES", required: ["owner", "repo"] };
const LISTING = { slug: "GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER", required: [] };

const repository = (id: number, name: string): AppRepository => ({ id, name });

async function withGitHub(...names: string[]) {
	let available = names.map((name, at) => repository(at + 1, name));
	const access = new AppAccess(memoryStorage().storage.kv, {
		isMember: () => true,
		connectedApps: async () => [
			{
				id: GITHUB,
				app: { id: "github", name: "GitHub", what: "", kind: "", logo: "", hasRepositories: true },
			},
			{ id: "mail", app: { id: "gmail", name: "Gmail", what: "", kind: "", logo: "" } },
		],
		repositories: async () => ({ repositories: available }),
	});
	const send = async (method: string, path: string, body?: unknown) => {
		const url = `http://workspace/app-access/${path}`;
		const answer = await access.answer(
			new Request(url, { method, ...(body ? { body: JSON.stringify(body) } : {}) }),
		);
		if (!answer) throw new Error(`No answer to ${path}`);
		return answer;
	};
	const choose = (name: string, on = true) =>
		send("PUT", `${GITHUB}/bot-a/repositories`, { repository: name, on });
	await send("PUT", `${GITHUB}/bot-a`, { on: true });
	return {
		access,
		send,
		choose,
		check: (action = ISSUES, args: Record<string, unknown> = { owner: "acme", repo: "web" }) =>
			access.check("bot-a", GITHUB, action, args),
		nowAvailable: (next: AppRepository[]) => {
			available = next;
		},
	};
}

describe("the check before an app call", () => {
	it("allows only the chosen repository, however it is capitalised", async () => {
		const { check, choose } = await withGitHub("acme/Web", "acme/api");
		expect(check()).toEqual({ refused: "not-chosen" });
		expect((await choose("acme/Web")).status).toBe(204);
		expect(check()).toEqual({ may: "send" });
		expect(check(ISSUES, { owner: "ACME", repo: "WEB" })).toEqual({ may: "send" });
		expect(check(ISSUES, { owner: "acme", repo: "api" })).toEqual({ refused: "not-chosen" });
	});

	it.each([
		["a search padded with a chosen repository", "GITHUB_SEARCH_CODE", ["q"], {}],
		["an action that requires only an owner", "GITHUB_LIST_FOR_ORG", ["owner"], {}],
		["no repository in the arguments", ISSUES.slug, ISSUES.required, { repo: undefined }],
		["a path in place of a name", ISSUES.slug, ISSUES.required, { repo: "web/../api" }],
		["a dot segment as a name", ISSUES.slug, ISSUES.required, { repo: ".." }],
		["a list of names", ISSUES.slug, ISSUES.required, { repo: ["web"] }],
	])("refuses %s, for naming no repository", async (_, slug, required, changed) => {
		const { check, choose } = await withGitHub("acme/web");
		await choose("acme/web");
		const args = { owner: "acme", repo: "web", q: "repo:acme/secret", ...changed };
		expect(check({ slug, required }, args)).toEqual({ refused: "no-repository" });
	});

	it.each<[string, Record<string, unknown>]>([
		["GITHUB_CREATE_A_PULL_REQUEST", { head_repo: "acme/api" }],
		["GITHUB_CREATE_A_PULL_REQUEST", { head: "other:main" }],
		["GITHUB_COMPARE_TWO_COMMITS", { basehead: "main...other:main" }],
		["GITHUB_COMPARE_TWO_COMMITS", { basehead: "main...acme:api:main" }],
		["GITHUB_CODE_SCANNING_CREATE_VARIANT_ANALYSIS", { repository_lists: ["all"] }],
		["GITHUB_CODE_SCANNING_GET_VARIANT_ANALYSIS_REPO_TASK", { repo_owner: "o", repo_name: "r" }],
		["GITHUB_CREATE_AN_ISSUE", { parent_issue_id: 7 }],
		["GITHUB_UPDATE_AN_ISSUE", { duplicate_issue_id: 7 }],
		["GITHUB_SECURITY_ADVISORIES_CREATE_REPOSITORY_ADVISORY", { start_private_fork: true }],
		["GITHUB_GET_REPOSITORY_CONTENT", { path: "../../api/contents/README.md" }],
		["GITHUB_GET_REPOSITORY_CONTENT", { path: "docs/%2e%2e/%2E%2e/../api" }],
		["GITHUB_COMMIT_MULTIPLE_FILES", { upserts: [{ path: "a/../../b", content: "" }] }],
		["GITHUB_TRANSFER_A_REPOSITORY", {}],
		["GITHUB_CREATE_A_FORK", {}],
		["GITHUB_LIST_FORKS", {}],
		["GITHUB_LIST_PUBLIC_EVENTS_FOR_A_NETWORK_OF_REPOSITORIES", {}],
		["GITHUB_CREATE_A_CODESPACE_IN_A_REPOSITORY", {}],
		["GITHUB_ISSUES_LIST_SUB_ISSUES", {}],
		["GITHUB_LIST_ISSUE_DEPENDENCIES_BLOCKED_BY", {}],
	])("refuses %s when it can reach a second repository: %j", async (slug, more) => {
		const { check, choose } = await withGitHub("acme/web");
		await choose("acme/web");
		const args = { owner: "acme", repo: "web", ...more };
		expect(check({ slug, required: ISSUES.required }, args)).toEqual({
			refused: "other-repository",
		});
	});

	it.each<[string, Record<string, unknown>]>([
		["GITHUB_CREATE_A_PULL_REQUEST", { head: "acme:fix", base: "main", body: "Moves ../a up" }],
		["GITHUB_COMPARE_TWO_COMMITS", { basehead: "v1.0...release/2" }],
		["GITHUB_GET_REPOSITORY_CONTENT", { path: "docs/..hidden/a.md", ref: "main" }],
		["GITHUB_CREATE_AN_ISSUE", { title: "Broken", parent_issue_id: null }],
		["GITHUB_ADD_OR_UPDATE_TEAM_REPOSITORY_PERMISSIONS", { org: "acme", team_slug: "web" }],
		["GITHUB_GET_REPOSITORY_STAR_HISTORY", {}],
	])("allows %s inside the chosen repository: %j", async (slug, more) => {
		const { check, choose } = await withGitHub("acme/web");
		await choose("acme/web");
		const args = { owner: "acme", repo: "web", ...more };
		expect(check({ slug, required: ISSUES.required }, args)).toEqual({ may: "send" });
	});

	it("answers a listing with the chosen repositories instead of sending it", async () => {
		const { check, choose } = await withGitHub("acme/web", "acme/secret");
		expect(check(LISTING, {})).toEqual({ may: "list-chosen", repositories: [] });
		await choose("acme/web");
		expect(check(LISTING, {})).toEqual({ may: "list-chosen", repositories: ["acme/web"] });
	});

	it("asks for no repository in an app that has none", async () => {
		const { access, send } = await withGitHub();
		const fetching = { slug: "GMAIL_FETCH_EMAILS", required: [] };
		expect(access.check("bot-a", "mail", fetching, {})).toEqual({ refused: "off" });
		await send("PUT", "mail/bot-a", { on: true });
		expect(access.check("bot-a", "mail", fetching, {})).toEqual({ may: "send" });
	});
});

describe("choosing repositories", () => {
	it("keeps the choice while the app is off, and refuses every call", async () => {
		const { check, choose, send } = await withGitHub("acme/web");
		await choose("acme/web");
		await send("PUT", `${GITHUB}/bot-a`, { on: false });
		expect(check()).toEqual({ refused: "off" });
		expect(check(LISTING, {})).toEqual({ refused: "off" });
		await send("PUT", `${GITHUB}/bot-a`, { on: true });
		expect(check()).toEqual({ may: "send" });
	});

	it("drops a chosen name that now belongs to another repository", async () => {
		const { check, choose, send, nowAvailable } = await withGitHub("acme/web", "acme/api");
		await choose("acme/web");
		await choose("acme/api");
		nowAvailable([
			repository(1, "acme/site"),
			repository(9, "acme/web"),
			repository(2, "acme/api"),
		]);
		const read = await send("GET", `${GITHUB}/bot-a/repositories`);
		expect(await read.json()).toEqual({
			available: ["acme/site", "acme/web", "acme/api"],
			replaced: ["acme/web"],
		});
		expect(check()).toEqual({ refused: "not-chosen" });
		expect(check(ISSUES, { owner: "acme", repo: "api" })).toEqual({ may: "send" });
	});
});

describe("a connection that ends", () => {
	it("is lost by every bot, and another connection is kept", async () => {
		const { access, check, choose, send } = await withGitHub("acme/web");
		await choose("acme/web");
		await send("PUT", `${GITHUB}/bot-b`, { on: true });
		await send("PUT", "mail/bot-a", { on: true });
		access.forgetConnection(GITHUB);
		expect(check()).toEqual({ refused: "off" });
		expect(access.check("bot-a", "mail", ISSUES, {})).toEqual({ may: "send" });
		const left = await access.answer(new Request("http://workspace/app-access"));
		const kept = (await left?.json()) as { access: unknown[] };
		expect(kept.access).toEqual([{ bot: "bot-a", connection: "mail", on: true }]);
	});

	it("isn't switched on by an answer that was read before it ended", async () => {
		const { access, check, send } = await withGitHub("acme/web");
		const switching = send("PUT", `${GITHUB}/bot-a`, { on: true });
		access.forgetConnection(GITHUB);
		expect((await switching).status).toBe(404);
		expect(check()).toEqual({ refused: "off" });
	});
});
