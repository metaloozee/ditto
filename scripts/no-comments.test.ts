import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, it } from "vite-plus/test";

const root = resolve(import.meta.dirname, "..");
const HASH = /^\s*#(?![!\s]*(?:!|fmt:|syntax=))/;
const BLOCK = /\/\*|<!--/;
const COMMENTS = [
	{ files: /\.css$/, comment: BLOCK },
	{ files: /\.astro$/, comment: BLOCK },
	{ files: /^computer\/.*\.py$/, comment: /^\s*#(?! fmt:)|\s# (?!fmt:)|^\s*[rbf]?"""/ },
	{ files: /^computer\/(?!.*\.(?:py|ts|txt|json|md)$)/, comment: HASH },
];

const tracked = () =>
	execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], {
		cwd: root,
		encoding: "utf8",
	})
		.trim()
		.split("\n")
		.filter((file) => !/^\.(?:agents|claude)\//.test(file) && existsSync(resolve(root, file)));

it("keeps comments out of the files Oxlint can't read (ADR-0017)", () => {
	const found = tracked().flatMap((file) => {
		const rule = COMMENTS.find(({ files }) => files.test(file));
		if (!rule) return [];
		return readFileSync(resolve(root, file), "utf8")
			.split("\n")
			.flatMap((line, index) =>
				rule.comment.test(line) ? [`${file}:${index + 1} ${line.trim()}`] : [],
			);
	});
	expect(found).toEqual([]);
});
