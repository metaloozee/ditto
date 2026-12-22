import { expect, it } from "vite-plus/test";

import { siteTyped } from "../src/lib/hosts.ts";

it("reads the exact host out of a site the owner types or pastes, and refuses the rest", () => {
	const read = {
		" Docs.Example.com ": "docs.example.com",
		"https://docs.example.com/guide?page=2#top": "docs.example.com",
		"docs.example.com/guide": "docs.example.com",
		"example.com:8443": "example.com",
	};
	for (const [typed, host] of Object.entries(read)) expect(siteTyped(typed), typed).toBe(host);
	for (const typed of ["", "gmail", "*.example.com", "one.com two.com", "ftp://example.com"]) {
		expect(siteTyped(typed), typed).toBeNull();
	}
});
