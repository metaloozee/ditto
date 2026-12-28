import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, it } from "vite-plus/test";

import {
	inspectionCommand,
	patchCommand,
	pushCommand,
	readInspection,
	readPullRequestAsked,
	refusalIn,
} from "../src/pull-requests.ts";

const ASKED = { repository: "acme/web", folder: "web", branch: "fix/date", title: "Fix", body: "" };

function clone() {
	const home = mkdtempSync(path.join(tmpdir(), "ditto-pull-request-"));
	const web = path.join(home, "web");
	mkdirSync(web);
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], {
			cwd: web,
			encoding: "utf8",
			stdio: "pipe",
		}).trim();
	const commit = (files: Record<string, string | Buffer>, message = "work") => {
		for (const [name, text] of Object.entries(files)) {
			mkdirSync(path.dirname(path.join(web, name)), { recursive: true });
			writeFileSync(path.join(web, name), text);
		}
		git("add", "-A");
		git("commit", "-q", "-m", message);
		return git("rev-parse", "HEAD");
	};
	const run = (command: string) =>
		execFileSync("bash", ["-c", command], { cwd: home, encoding: "utf8", stdio: "pipe" });
	git("init", "-q", "-b", "main");
	const base = commit({ "a.txt": "one\ntwo\n", ".github/workflows/ci.yml": "on: push\n" });
	git("checkout", "-q", "-b", "fix");
	const inspected = { repository: "acme/web", folder: "web", intoCommit: base, branchCommit: null };
	const inspect = (also: Partial<Record<"intoCommit" | "branchCommit", string>> = {}) =>
		readInspection(run(inspectionCommand({ ...inspected, ...also })), false);
	return { home, base, git, commit, run, inspect, inspected };
}

it("reads the commit and its files from the repository, whatever they are called", () => {
	const { commit, inspect } = clone();
	const head = commit({
		"a.txt": "one\nthree\nfour\n",
		"odd\tname\n--.txt": "x\n",
		"src/é.bin": Buffer.from([0, 1, 2]),
	});
	const read = inspect();
	expect(read).toEqual({
		commit: head,
		files: expect.arrayContaining([
			{ path: "a.txt", added: 2, removed: 1 },
			{ path: "odd\tname\n--.txt", added: 1, removed: 0 },
			{ path: "src/é.bin", added: 0, removed: 0 },
		]),
	});
	expect("files" in read && read.files).toHaveLength(3);
});

it("leaves out what the default branch changed since", () => {
	const { base, git, commit, inspect } = clone();
	const head = commit({ "mine.txt": "x\n" });
	git("checkout", "-q", "main");
	const moved = commit({ "theirs.txt": "y\n", ".github/workflows/new.yml": "on: push\n" });
	git("checkout", "-q", "fix");
	const mine = { commit: head, files: [{ path: "mine.txt", added: 1, removed: 0 }] };
	expect(inspect({ intoCommit: moved })).toEqual(mine);
	git("merge", "-q", "--no-edit", "main");
	expect(inspect({ intoCommit: moved })).toEqual({ ...mine, commit: git("rev-parse", "HEAD") });
	expect(base).not.toBe(moved);
});

it("finds a workflow file in any commit, also one that was put back", () => {
	const { commit, git, inspect, inspected, run, home } = clone();
	const changed = commit({ ".github/workflows/ci.yml": "on: pull_request\n", "b.txt": "b\n" });
	const found = { workflowFiles: [".github/workflows/ci.yml"] };
	expect(inspect()).toEqual({ ...found, commit: changed });
	const back = commit({ ".github/workflows/ci.yml": "on: push\n" }, "back");
	expect(inspect()).toEqual({ ...found, commit: back });
	run(patchCommand(inspected, back, "fix/date"));
	const patch = readFileSync(path.join(home, "fix-date.patch"), "utf8");
	expect(patch).toContain("+on: pull_request");
	expect(git("status", "--porcelain")).toBe("");
});

it("finds a workflow file that only a merge commit changed, or that a merge dropped again", () => {
	const { base, commit, git, inspect } = clone();
	const found = { workflowFiles: [".github/workflows/ci.yml"] };
	const mergedWith = (...how: string[]) => {
		git("checkout", "-q", "-B", "side", base);
		commit({ "side.txt": "s\n" });
		git("checkout", "-q", "-B", "fix", base);
		commit({ "mine.txt": "m\n" });
		git("merge", "-q", "--no-commit", "--no-ff", ...how, "side");
	};
	mergedWith();
	expect(inspect()).toHaveProperty("files");
	const merge = commit({ ".github/workflows/ci.yml": "on: pull_request\n" }, "merge");
	expect(git("show", "-s", "--format=%P", merge).split(" ")).toHaveLength(2);
	expect(inspect()).toEqual({ ...found, commit: merge });

	git("checkout", "-q", "-B", "side", base);
	commit({ ".github/workflows/ci.yml": "on: pull_request\n" });
	git("checkout", "-q", "-B", "fix", base);
	commit({ "mine.txt": "m\n" });
	git("merge", "-q", "--no-edit", "-s", "ours", "side");
	expect(inspect()).toEqual({ ...found, commit: git("rev-parse", "HEAD") });
});

it("isn't told by the clone's own files that a branch builds on what it replaces", () => {
	const { base, home, commit, git, inspect } = clone();
	const pushed = commit({ "a.txt": "pushed\n" });
	git("checkout", "-q", "-B", "fix", base);
	const rewritten = commit({ "a.txt": "rewritten\n" });
	writeFileSync(path.join(home, "web/.git/info/grafts"), `${rewritten} ${pushed}\n`);
	git("merge-base", "--is-ancestor", pushed, rewritten);
	expect(inspect({ branchCommit: pushed })).toEqual({
		problem: expect.stringContaining("never force-pushes"),
	});
});

it("says what is missing before anyone is asked", () => {
	const { commit, git, inspect, run, inspected } = clone();
	const problem = (text: string) => ({ problem: expect.stringContaining(text) });
	expect(inspect()).toEqual(problem("changes no files"));
	const other = commit({ "a.txt": "x\n" });
	git("checkout", "-q", "-b", "another", "main");
	commit({ "a.txt": "y\n" });
	expect(inspect({ branchCommit: other })).toEqual(problem("never force-pushes"));
	git("checkout", "-q", "--orphan", "alone");
	commit({ "a.txt": "z\n" });
	expect(inspect()).toEqual(problem("--unshallow"));
	const missing = run(inspectionCommand({ ...inspected, folder: "gone" }));
	expect(readInspection(missing, false)).toEqual(problem("no such folder"));
});

it("refuses a push that is over the request limit or too long to show", () => {
	const commit = "a".repeat(40);
	const said = (size: number, end = "end") => `ok\0${commit}\0${size}\0\0--\x001\t0\ta.txt\0${end}`;
	expect(readInspection(said(95_000_000), false)).toHaveProperty("files");
	expect(readInspection(said(95_000_001), false)).toEqual({
		problem: expect.stringContaining("95 MB"),
	});
	for (const [output, isCut] of [
		[said(10), true],
		[said(10, ""), false],
	] as const) {
		expect(readInspection(output, isCut)).toEqual({
			problem: expect.stringContaining("more files than the owner can be shown"),
		});
	}
});

it.each([
	"refs/heads/fix",
	"HEAD",
	"-f",
	"fix..main",
	"fix.lock",
	"a/.b",
	"a b",
	"fix;id",
	"+fix",
	"fix:main",
	"é",
	"",
])("takes no branch called %j", (branch) => {
	expect(readPullRequestAsked({ ...ASKED, branch })).toContain("branch takes");
});

it.each(["../other", "/work/bot", "a/../../b", ""])("looks in no folder at %j", (folder) => {
	expect(readPullRequestAsked({ ...ASKED, folder })).toContain("folder takes");
});

it("runs nothing hidden in a folder's name, and pushes only the one commit, unforced", () => {
	const { run } = clone();
	const commit = "a".repeat(40);
	const folder = "it's; echo hidden >&2; $(echo hidden)";
	expect(readPullRequestAsked({ ...ASKED, folder })).toMatchObject({ folder });
	expect(run(inspectionCommand({ ...ASKED, folder, intoCommit: commit, branchCommit: null }))).toBe(
		"no-folder",
	);
	const command = pushCommand("web", { ...ASKED, commit });
	expect(command).toContain(` ${commit}:refs/heads/fix/date `);
	expect(command).not.toMatch(/--force|\+[0-9a-f]{40}| -f /);
});

it("stays within what one command may hold", () => {
	const longest = readPullRequestAsked({
		...ASKED,
		repository: `${"o".repeat(39)}/${"r".repeat(100)}`,
		folder: "f".repeat(200),
		branch: "b".repeat(200),
	});
	if (typeof longest === "string") throw new Error(longest);
	const commit = "a".repeat(40);
	const looked = { ...longest, intoCommit: commit, branchCommit: commit };
	for (const command of [
		inspectionCommand(looked),
		patchCommand(looked, commit, longest.branch),
		pushCommand(longest.folder, { ...longest, commit }),
	]) {
		expect(command.length).toBeLessThanOrEqual(2_000);
	}
});

it("tells GitHub's refusal from an answer that never came", () => {
	expect(refusalIn("!\ta:refs/heads/fix\t[remote rejected] (protected)\nDone")).toContain(
		"protected",
	);
	expect(refusalIn("fatal: the remote end hung up unexpectedly")).toBeUndefined();
});
