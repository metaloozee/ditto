import { describe, expect, it } from "vite-plus/test";

import { bestFirst, phraseOf, wordsToSearchAlone } from "../src/action-search.ts";

const action = (slug: string, name: string) => ({
	slug: `GITHUB_${slug}`,
	name,
	description: name,
});
const CATALOGUE = [
	action("ISSUES_LIST_ISSUE_ARTIFACTS", "List artifacts linked to an issue"),
	action("ISSUES_LIST_SUGGESTIONS", "List suggested changes to an issue"),
	action("LIST_ISSUE_EVENTS", "List events of an issue"),
	action("LIST_REPOSITORY_ISSUES", "List the issues of a repository"),
	action("GET_THE_LATEST_RELEASE", "Get the latest release"),
	action("LIST_RELEASES", "List releases"),
	action("LIST_COMMITS", "List commits"),
];
const first = (query: string) => bestFirst(CATALOGUE, query, "github")[0]?.slug;

describe("finding an app's action", () => {
	it.each([
		["list issues", "GITHUB_LIST_REPOSITORY_ISSUES"],
		["newest open issues", "GITHUB_LIST_REPOSITORY_ISSUES"],
		["list repository issues sorted by created date", "GITHUB_LIST_REPOSITORY_ISSUES"],
		["the latest release", "GITHUB_GET_THE_LATEST_RELEASE"],
		["recent commits", "GITHUB_LIST_COMMITS"],
	])("puts what “%s” means first", (query, slug) => {
		expect(first(query)).toBe(slug);
	});

	it("lists an action once, however many searches found it", () => {
		expect(bestFirst([...CATALOGUE, ...CATALOGUE], "issues", "github")).toHaveLength(
			CATALOGUE.length,
		);
	});

	it("searches for the words that carry the meaning", () => {
		expect(phraseOf("list the issues in GitHub", "github")).toBe("list issues");
		expect(wordsToSearchAlone("list the newest issues of a repository", "github")).toEqual([
			"newest",
			"issues",
		]);
	});

	it("still searches when a query is all filler", () => {
		expect(phraseOf("all of it", "github")).toBe("all of it");
	});
});
