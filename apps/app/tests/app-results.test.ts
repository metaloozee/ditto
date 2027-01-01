import { describe, expect, it } from "vite-plus/test";

import { isReadOnly } from "../src/app-actions.ts";
import { partOf, readAnswer, shaped } from "../src/app-results.ts";

const user = {
	login: "ada",
	id: 7,
	node_id: "U_1",
	avatar_url: "https://avatars.example/7",
	url: "https://api.example/users/ada",
	html_url: "https://github.com/ada",
	type: "User",
};

const read = (data: unknown) => {
	const answer = shaped("github", data);
	return answer === null ? null : (JSON.parse(answer) as unknown);
};

describe("what a bot sees of an answer", () => {
	it("keeps an issue's useful fields and drops the rest", () => {
		expect(
			read({
				issues: [
					{
						number: 482,
						title: "Checkout fails on Safari",
						state: "open",
						html_url: "https://github.com/acme/web/issues/482",
						url: "https://api.github.com/repos/acme/web/issues/482",
						comments_url: "https://api.github.com/x",
						node_id: "I_1",
						user,
						labels: [{ id: 1, name: "bug", color: "f00", description: null, default: true }],
						assignees: [user],
						comments: 12,
						reactions: { url: "https://api.github.com/r", total_count: 31, "+1": 30, heart: 1 },
						performed_via_github_app: null,
						sub_issues_summary: { total: 0, completed: 0 },
						closed_at: null,
						body: "It stops at step 3.",
						pull_request: { html_url: "https://github.com/acme/web/pull/482", url: "x" },
					},
				],
			}),
		).toEqual({
			issues: [
				{
					number: 482,
					title: "Checkout fails on Safari",
					state: "open",
					html_url: "https://github.com/acme/web/issues/482",
					user: "ada",
					labels: ["bug"],
					assignees: ["ada"],
					comments: 12,
					reactions: 31,
					body: "It stops at step 3.",
					pull_request: { html_url: "https://github.com/acme/web/pull/482" },
				},
			],
		});
	});

	it("doesn't shorten the one thing that was asked for", () => {
		expect(read({ ...user, author_association: "NONE" })).toMatchObject({ login: "ada", id: 7 });
		expect(read({ number: 1, author_association: "NONE" })).toEqual({ number: 1 });
	});

	it("names a branch's repository instead of describing it", () => {
		const repo = { id: 1, name: "web", full_name: "acme/web", owner: user, private: true };
		expect(read({ number: 9, head: { ref: "fix", repo } })).toEqual({
			number: 9,
			head: { ref: "fix", repo: "acme/web" },
		});
	});

	it("never passes on a link to a copy Composio keeps of a file", () => {
		expect(shaped("github", { file: { name: "a.zip", s3url: "https://files.example/s" } })).toBe(
			'{"file":{"name":"a.zip"}}',
		);
	});

	it("reports no results for a search without a hit", () => {
		expect(shaped("github", { total_count: 0, incomplete_results: false, items: [] })).toBeNull();
	});

	it.each([
		["a count of zero", { open_issues: 0 }],
		["a no", { protected: false }],
	])("keeps %s, which is an answer", (_, data) => {
		expect(read(data)).toEqual(data);
	});
});

describe("a long answer", () => {
	it("comes in parts that join into the whole, without splitting a character", () => {
		const whole = `${"a".repeat(15_999)}😀${"b".repeat(20_000)}`;
		const first = partOf(whole);
		expect(first.text.length).toBeLessThanOrEqual(16_000);
		const second = partOf(whole, first.next);
		const third = partOf(whole, second.next);
		expect([first, second, third].map(({ text }) => text).join("")).toBe(whole);
		expect(first.text.at(-1)).toBe("a");
		expect(third.next).toBeUndefined();
	});
});

describe("reading an answer that says 200", () => {
	const failed = (data: unknown, error: unknown = null) =>
		readAnswer({ result_type: "failed", data, error });

	it.each([
		["not-found", { http_error: "404 Client Error: Not Found for url: x" }, null],
		["not-found", {}, '{"message":"Not Found","status":"404"}'],
		["no-permission", { status_code: 403, message: "Resource not accessible" }, null],
		["limited", { status_code: 403, message: "API rate limit exceeded" }, null],
		[
			"limited",
			{
				status_code: 403,
				message:
					"Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user'",
			},
			null,
		],
		["limited", { status_code: 403, errors: [{ reason: "rateLimitExceeded" }] }, null],
		["limited", { status_code: 429 }, null],
		["access-lost", { status_code: 401 }, null],
		["bad-arguments", { status_code: 422 }, null],
		["unavailable", { status_code: 502 }, null],
		["unclassified", {}, "Something odd"],
	])("reads %s from %j and %j", (fault, data, error) => {
		expect(failed(data, error)).toMatchObject({ failed: fault });
	});

	it("takes only a completed answer as one", () => {
		expect(readAnswer({ result_type: "completed", data: { a: 1 } })).toEqual({ data: { a: 1 } });
		expect(readAnswer({ result_type: "blocked" })).toEqual({
			failed: "unclassified",
		});
	});
});

describe("whether an action only reads", () => {
	it.each<[boolean, string, string[]]>([
		[true, "GITHUB_GET_AN_ISSUE", ["Issues", "readOnlyHint", "openWorldHint"]],
		[false, "GITHUB_DO_SOMETHING", ["important"]],
		[false, "GITHUB_DO_BOTH", ["readOnlyHint", "updateHint"]],
		[false, "GITHUB_DEPENDENCY_GRAPH_GENERATE_SBOM_REPORT", ["readOnlyHint"]],
	])("says %s for %s marked %j", (reads, slug, tags) => {
		expect(isReadOnly({ slug, tags })).toBe(reads);
	});
});
