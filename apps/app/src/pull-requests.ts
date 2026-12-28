import type { ChangedFile, ProposedPush } from "./lib/pushes.ts";
import { isCommit, PRIVATE_GIT_HOST, refOf } from "./private-git.ts";

export interface PullRequestAsked {
	repository: string;
	folder: string;
	branch: string;
	title: string;
	body: string;
}

const MAX_BRANCH = 200;
const MAX_FOLDER = 200;
const MAX_TITLE = 256;
const MAX_BODY = 20_000;
export const PUSH_LIMITS = { branch: MAX_BRANCH, title: MAX_TITLE, body: MAX_BODY };

const REPOSITORY = /^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/;
const BRANCH = /^[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;

const isBranchName = (name: string) =>
	name.length <= MAX_BRANCH &&
	BRANCH.test(name) &&
	!name.includes("..") &&
	!name.startsWith("refs/") &&
	name !== "HEAD" &&
	name.split("/").every((part) => !part.endsWith(".") && !part.endsWith(".lock"));

export function readPullRequestAsked(sent: unknown): PullRequestAsked | string {
	const { repository, folder, branch, title, body } = (sent ?? {}) as Record<string, unknown>;
	if (typeof repository !== "string" || !REPOSITORY.test(repository)) {
		return "repository takes OWNER/NAME.";
	}
	if (
		typeof folder !== "string" ||
		folder.length === 0 ||
		folder.length > MAX_FOLDER ||
		/^\/|\p{Cc}/u.test(folder) ||
		folder.split("/").includes("..")
	) {
		return "folder takes the clone's path inside your working folder, such as web.";
	}
	if (typeof branch !== "string" || !isBranchName(branch)) {
		return `branch takes a new branch's name in up to ${MAX_BRANCH} plain letters, digits, dots, dashes, underscores and slashes.`;
	}
	if (typeof title !== "string" || /\p{Cc}/u.test(title) || !title.trim()) {
		return "title takes one line of text.";
	}
	if (title.length > MAX_TITLE) return `title takes up to ${MAX_TITLE} characters.`;
	if (typeof body !== "string" || body.length > MAX_BODY || body.includes("\0")) {
		return `body takes up to ${MAX_BODY} characters.`;
	}
	return { repository, folder, branch, title: title.trim(), body: body.trim() };
}

const quoted = (text: string) => `'${text.replaceAll("'", "'\\''")}'`;

const addressOf = (repository: string) => `http://${PRIVATE_GIT_HOST}/${repository}.git`;

const IGNORING_THE_CLONES_HOOKS_AND_GRAPH =
	"/usr/bin/git -c core.hooksPath=/dev/null -c core.fsmonitor=false -c core.commitGraph=false -c gc.auto=0";
const ENVIRONMENT = "GIT_NO_REPLACE_OBJECTS=1 GIT_GRAFT_FILE=/dev/null GIT_TERMINAL_PROMPT=0";
const WORKFLOWS = ".github/workflows";
const END = "end";
const FILES_NEXT = "--";

export interface Inspected {
	repository: string;
	folder: string;
	intoCommit: string;
	branchCommit: string | null;
}

export const inspectionCommand = ({
	repository,
	folder,
	intoCommit,
	branchCommit,
}: Inspected): string =>
	`cd -- ${quoted(`./${folder}`)} 2>/dev/null || { printf no-folder; exit; }
g() { ${ENVIRONMENT} ${IGNORING_THE_CLONES_HOOKS_AND_GRAPH} "$@" 2>/dev/null; }
b=${intoCommit}
c=$(g rev-parse -q --verify 'HEAD^{commit}') || { printf no-commit; exit; }
g cat-file -e "$b^{commit}" || g fetch -q --no-tags ${addressOf(repository)} "$b"
f=$(g merge-base "$b" "$c") || { printf no-base; exit; }
${branchCommit ? `g merge-base --is-ancestor ${branchCommit} "$c" || { printf not-forward; exit; }\n` : ""}s=$(printf '%s\\n' "$c" "^$b" | g pack-objects --revs --thin --stdout -q | wc -c)
printf 'ok\\0%s\\0%s\\0' "$c" "$s"
g log -z -c --full-history --format= --name-only --no-renames "$b..$c" -- ${WORKFLOWS}
printf '\\0${FILES_NEXT}\\0'
g diff -z --numstat --no-renames --no-ext-diff --no-textconv "$f" "$c"
printf ${END}`;

const MAX_PUSH_BYTES = 95_000_000;

const WHY_NOT_READ: Partial<Record<string, string>> = {
	"no-folder": "There is no such folder in your working folder.",
	"no-commit": "That folder isn't a Git repository with a commit checked out.",
	"no-base":
		"Your commit and the repository's default branch have no commit in common here. If the clone is shallow, run git fetch --unshallow, then try again.",
	"not-forward":
		"That branch on GitHub has commits yours isn't built on, and Ditto never force-pushes. Build on them, or give a new branch name.",
};

export type Inspection =
	| { commit: string; files: ChangedFile[] }
	| { workflowFiles: string[]; commit: string }
	| { problem: string };

const CHANGED_FILE = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/;
const NO_LINES_IN_A_BINARY_FILE = 0;
const linesIn = (count: string) => (count === "-" ? NO_LINES_IN_A_BINARY_FILE : Number(count));

export function readInspection(output: string, isCut: boolean): Inspection {
	const [state = "", commit = "", size = "", ...rest] = output.split("\0");
	if (state !== "ok") {
		return { problem: WHY_NOT_READ[state.trim()] ?? "The commit couldn't be read. Try again." };
	}
	if (!isCommit(commit)) return { problem: "The commit couldn't be read. Try again." };
	const split = rest.indexOf(FILES_NEXT);
	const inCommits = split < 0 ? rest : rest.slice(0, split);
	const files = (split < 0 ? [] : rest.slice(split + 1)).flatMap((line): ChangedFile[] => {
		const [, added, removed, path] = CHANGED_FILE.exec(line) ?? [];
		return added && removed && path
			? [{ path, added: linesIn(added), removed: linesIn(removed) }]
			: [];
	});
	const touched = [...inCommits, ...files.map(({ path }) => path)];
	const workflowFiles = [
		...new Set(touched.filter((path) => path.startsWith(`${WORKFLOWS}/`))),
	].sort();
	if (workflowFiles.length > 0) return { workflowFiles, commit };
	if (isCut || rest.at(-1) !== END || split < 0) {
		return {
			problem:
				"It changes more files than the owner can be shown. Split the work into smaller pull requests. The commits are still in the folder.",
		};
	}
	if (files.length === 0) {
		return {
			problem: "The commit changes no files against the default branch. Commit your work first.",
		};
	}
	if (!/^\s*\d+\s*$/.test(size) || Number(size) > MAX_PUSH_BYTES) {
		return {
			problem: `The commits hold more than ${MAX_PUSH_BYTES / 1_000_000} MB, which is more than Ditto can push. Leave large files out of every commit, or tell the owner. The commits are still in the folder.`,
		};
	}
	return { commit, files };
}

export const patchName = (branch: string) => `${branch.replaceAll("/", "-")}.patch`;

export const patchCommand = (
	{ folder, intoCommit }: Inspected,
	commit: string,
	branch: string,
): string =>
	`home=$PWD; cd -- ${quoted(`./${folder}`)} && ${ENVIRONMENT} ${IGNORING_THE_CLONES_HOOKS_AND_GRAPH} format-patch --no-ext-diff --stdout ${intoCommit}..${commit} > "$home/${patchName(branch)}"`;

export const pushCommand = (
	folder: string,
	{ repository, commit, branch }: Pick<ProposedPush, "repository" | "commit" | "branch">,
): string =>
	`cd -- ${quoted(`./${folder}`)} && ${ENVIRONMENT} ${IGNORING_THE_CLONES_HOOKS_AND_GRAPH} -c push.followTags=false push --porcelain --no-verify --no-signed --recurse-submodules=no ${addressOf(repository)} ${commit}:${refOf(branch)} 2>&1`;

const SAID = 1_000;

export function refusalIn(output: string): string | undefined {
	if (!/\[(remote )?rejected\]/.test(output)) return undefined;
	return output.trim().slice(-SAID);
}
