import { describe, expect, it } from "vite-plus/test";

import { AppAccess, type EndedAccess } from "../src/app-access.ts";
import type { AppRepository } from "../src/credentials-rpc.ts";
import type { ActionSchema, AppAction } from "../src/workspace-rpc.ts";
import { memoryStorage } from "./memory-storage.ts";

const GITHUB = "github-work";

const declaring = (value: unknown): ActionSchema => {
	if (Array.isArray(value)) return { type: "array", items: { anyOf: value.map(declaring) } };
	if (typeof value !== "object" || value === null) return {};
	const properties = Object.entries(value).map(([name, each]) => [name, declaring(each)] as const);
	return { type: "object", properties: Object.fromEntries(properties) };
};

const action = (
	slug: string,
	required: string[] = ["owner", "repo"],
	args: Record<string, unknown> = {},
): AppAction => ({
	slug,
	parameters: { ...declaring({ owner: "", repo: "", ...args }), required },
});

const ISSUES = action("GITHUB_LIST_REPOSITORY_ISSUES");
const LISTING = action("GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER", []);

const repository = (id: number, name: string): AppRepository => ({ id, name });

async function withGitHub(...names: string[]) {
	let available = names.map((name, at) => repository(at + 1, name));
	const ended: EndedAccess[] = [];
	const access = new AppAccess(memoryStorage().storage.kv, {
		isMember: () => true,
		botWhoseAccessIsUsedBy: (worker) => worker,
		connectedApps: async () => [
			{
				id: GITHUB,
				app: { id: "github", name: "GitHub", what: "", kind: "", logo: "", hasRepositories: true },
				connectedAt: "2026-12-02T12:00:00Z",
			},
			{
				id: "mail",
				app: { id: "gmail", name: "Gmail", what: "", kind: "", logo: "" },
				connectedAt: "2026-12-02T12:00:00Z",
			},
		],
		repositories: async () => ({ repositories: available }),
		written: (change) => change(),
		accessEnded: (each) => ended.push(each),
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
		ended,
		send,
		choose,
		check: (asked = ISSUES, args: Record<string, unknown> = { owner: "acme", repo: "web" }) =>
			access.check("bot-a", GITHUB, asked, args),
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
		["no repository in the arguments", ISSUES.slug, ["owner", "repo"], { repo: undefined }],
		["a path in place of a name", ISSUES.slug, ["owner", "repo"], { repo: "web/../api" }],
		["a dot segment as a name", ISSUES.slug, ["owner", "repo"], { repo: ".." }],
		["a list of names", ISSUES.slug, ["owner", "repo"], { repo: ["web"] }],
	])("refuses %s, for naming no repository", async (_, slug, required, changed) => {
		const { check, choose } = await withGitHub("acme/web");
		await choose("acme/web");
		const args = { owner: "acme", repo: "web", q: "repo:acme/secret", ...changed };
		expect(check(action(slug, required, args), args)).toEqual({ refused: "no-repository" });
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
		["GITHUB_COMPARE_TWO_COMMITS", { basehead: "main...other%3Amain" }],
		["GITHUB_GET_REPOSITORY_CONTENT", { path: "docs/.\t./.\n./api" }],
		["GITHUB_GET_REPOSITORY_CONTENT", { path: "%252e%252e/%252e%252e/api" }],
		["GITHUB_ADD_LABELS_TO_AN_ISSUE", { labels: ["ok", "a\u0000b"] }],
		["GITHUB_COMMIT_MULTIPLE_FILES", { upserts: [{ path: "a/../../b", content: "" }] }],
		["GITHUB_CREATE_A_CHECK_RUN", { output: { owner: "other" } }],
		["GITHUB_CREATE_A_CHECK_RUN", { targets: [{ Owner: "other", Repo: "api" }] }],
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
		expect(check(action(slug, ["owner", "repo"], args), args)).toEqual({
			refused: "other-repository",
		});
	});

	it.each<[string, Record<string, unknown>]>([
		["GITHUB_CREATE_A_PULL_REQUEST", { head: "acme:fix", base: "main", body: "Moves ../a up" }],
		["GITHUB_CREATE_AN_ISSUE", { title: "Up 5%", body: "Steps:\n\t1. 100% CPU" }],
		["GITHUB_COMPARE_TWO_COMMITS", { basehead: "v1.0...release/2" }],
		["GITHUB_GET_REPOSITORY_CONTENT", { path: "docs/..hidden/a.md", ref: "main" }],
		["GITHUB_CREATE_AN_ISSUE", { title: "Broken", parent_issue_id: null }],
		["GITHUB_ADD_OR_UPDATE_TEAM_REPOSITORY_PERMISSIONS", { org: "acme", team_slug: "web" }],
		["GITHUB_GET_REPOSITORY_STAR_HISTORY", {}],
	])("allows %s inside the chosen repository: %j", async (slug, more) => {
		const { check, choose } = await withGitHub("acme/web");
		await choose("acme/web");
		const args = { owner: "acme", repo: "web", ...more };
		expect(check(action(slug, ["owner", "repo"], args), args)).toEqual({ may: "send" });
	});

	const NESTED: ActionSchema = {
		type: "object",
		required: ["owner", "repo"],
		properties: {
			owner: { type: "string" },
			repo: { type: "string" },
			files: { type: "array", items: { $ref: "#/$defs/File" } },
			author: { anyOf: [{ type: "null" }, { type: "object", properties: { name: {} } }] },
			inputs: { type: "object", additionalProperties: true },
		},
		$defs: { File: { type: "object", properties: { path: {}, content: {} } } },
	};

	it.each<[string, Record<string, unknown>]>([
		["another spelling of a declared one", { Owner: "acme" }],
		["one inside an object", { author: { name: "Ada", owner: "other" } }],
		["one inside a list", { files: [{ path: "a.md", content: "" }, { owner: "other" }] }],
		["one in an object whose names aren't declared", { inputs: { target: "other" } }],
		["a name every object has", { constructor: "x" }],
		["one that is null", { Repo: null }],
	])("refuses an argument the catalogue doesn't declare: %s", async (_, more) => {
		const { check, choose } = await withGitHub("acme/web");
		await choose("acme/web");
		const asked = { slug: "GITHUB_COMMIT_MULTIPLE_FILES", parameters: NESTED };
		const args = { owner: "acme", repo: "web", ...more };
		expect(check(asked, args)).toEqual({ refused: "undeclared" });
	});

	it("allows declared arguments at every depth", async () => {
		const { check, choose } = await withGitHub("acme/web");
		await choose("acme/web");
		const asked = { slug: "GITHUB_COMMIT_MULTIPLE_FILES", parameters: NESTED };
		const args = {
			owner: "acme",
			repo: "web",
			author: { name: "Ada" },
			files: [{ path: "docs/a.md", content: "50%" }],
		};
		expect(check(asked, args)).toEqual({ may: "send" });
	});

	it("answers a listing with the chosen repositories instead of sending it", async () => {
		const { check, choose } = await withGitHub("acme/web", "acme/secret");
		expect(check(LISTING, {})).toEqual({ may: "list-chosen", repositories: [] });
		await choose("acme/web");
		expect(check(LISTING, {})).toEqual({ may: "list-chosen", repositories: ["acme/web"] });
	});

	it("asks for no repository in an app that has none", async () => {
		const { access, send } = await withGitHub();
		const fetching = { slug: "GMAIL_FETCH_EMAILS", parameters: declaring({ query: "" }) };
		expect(access.check("bot-a", "mail", fetching, {})).toEqual({ refused: "off" });
		await send("PUT", "mail/bot-a", { on: true });
		expect(access.check("bot-a", "mail", fetching, {})).toEqual({ may: "send" });
		expect(access.check("bot-a", "mail", fetching, { to: "x@example.com" })).toEqual({
			refused: "undeclared",
		});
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

describe("access that ends", () => {
	const mine = { bot: "bot-a", connection: GITHUB };

	it("is told when the app is switched off, and not when it is switched on", async () => {
		const { ended, send, choose } = await withGitHub("acme/web");
		await choose("acme/web");
		expect(ended).toEqual([]);
		await send("PUT", `${GITHUB}/bot-a`, { on: false });
		expect(ended).toEqual([mine]);
	});

	it("is told for the repository dropped, and no other", async () => {
		const { ended, choose } = await withGitHub("acme/web", "acme/api");
		await choose("acme/web");
		await choose("acme/api");
		await choose("ACME/api", false);
		expect(ended).toEqual([{ ...mine, repositories: ["acme/api"] }]);
	});

	it("is told when another repository took the name", async () => {
		const { ended, send, choose, nowAvailable } = await withGitHub("acme/web");
		await choose("acme/web");
		nowAvailable([repository(9, "acme/web")]);
		await send("GET", `${GITHUB}/bot-a/repositories`);
		expect(ended).toEqual([{ ...mine, repositories: ["acme/web"] }]);
	});

	it("is told for every bot when the account is disconnected", async () => {
		const { access, ended, send } = await withGitHub("acme/web");
		await send("PUT", `${GITHUB}/bot-b`, { on: true });
		access.forgetConnection(GITHUB);
		expect(ended).toEqual([mine, { ...mine, bot: "bot-b" }]);
	});
});
