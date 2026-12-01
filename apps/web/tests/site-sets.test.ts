import { describe, expect, it } from "vite-plus/test";

import { exactHost } from "../src/lib/hosts.ts";
import { SITE_SETS } from "../src/lib/site-sets.ts";

describe("site sets", () => {
	it("offer Reading & news, Google Workspace and Developer docs, each once", () => {
		expect(SITE_SETS.map((set) => set.name)).toEqual([
			"Reading & news",
			"Google Workspace",
			"Developer docs",
		]);
		expect(new Set(SITE_SETS.map((set) => set.id)).size).toBe(SITE_SETS.length);
	});

	for (const set of SITE_SETS) {
		it(`${set.name} lists each exact host once, with the reason it is there`, () => {
			expect(set.hosts.length).toBeGreaterThan(0);
			for (const { host, reason } of set.hosts) {
				expect(exactHost(host), host).toBe(host);
				expect(reason.trim(), host).not.toBe("");
			}
			const hosts = set.hosts.map(({ host }) => host);
			expect(hosts.filter((host, index) => hosts.indexOf(host) !== index)).toEqual([]);
		});
	}
});
