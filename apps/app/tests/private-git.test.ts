import { afterEach, expect, it, vi } from "vite-plus/test";

import {
	type GitAsk,
	isWhatWasApproved,
	JOB_HEADER,
	passGitRequest,
	PRIVATE_GIT_HOST,
} from "../src/private-git.ts";

const NONE = "0".repeat(40);
const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
const TOKEN = "ghs_only-the-worker-knows-this";

const line = (text: string) => (text.length + 4).toString(16).padStart(4, "0") + text;
const pushOf = (...commands: string[]) => `${commands.map(line).join("")}0000PACK-bytes`;

type Sent = {
	method?: string;
	body?: string;
	headers?: Record<string, string>;
	job?: string | null;
};

function open(allowed = true) {
	const asked: GitAsk[] = [];
	const sent: { url: string; authorization: string | null; body: string }[] = [];
	vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
		sent.push({
			url,
			authorization: new Headers(init.headers).get("authorization"),
			body: init.body ? await new Response(init.body).text() : "",
		});
		return new Response("from GitHub", { headers: { "x-github-request-id": "1" } });
	});
	const pass = (path: string, { headers, job = "job-1", ...init }: Sent = {}) =>
		passGitRequest(
			new Request(`http://${PRIVATE_GIT_HOST}${path}`, {
				...init,
				headers: { ...headers, ...(job && { [JOB_HEADER]: job }) },
			}),
			{
				open: async (ask) => {
					asked.push(ask);
					return allowed ? { token: TOKEN } : { refused: "not-switched-on" };
				},
				github: "https://github.test",
			},
		);
	const push = (body: string, headers = {}) =>
		pass("/octo/app.git/git-receive-pack", { method: "POST", body, headers });
	return { asked, sent, pass, push };
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

it("adds the token on the way to GitHub and returns nothing that holds it", async () => {
	const { pass, sent } = open();
	const answer = await pass("/octo/app.git/info/refs?service=git-upload-pack");
	expect(sent).toEqual([
		{
			url: "https://github.test/octo/app.git/info/refs?service=git-upload-pack",
			authorization: `Basic ${btoa(`x-access-token:${TOKEN}`)}`,
			body: "",
		},
	]);
	expect(await answer.text()).toBe("from GitHub");
	expect([...answer.headers.keys()].sort()).toEqual(["cache-control", "content-type"]);
});

it.each([
	"/octo/app.git/info/refs",
	"/octo/app.git/info/refs?service=git-upload-pack&x=1",
	"/octo/app.git/info/lfs/objects/batch",
	"/octo/app/settings",
	"/octo/..git/info/refs?service=git-upload-pack",
	"/octo/app.git/git-upload-pack",
])("never sends %s to GitHub", async (path) => {
	const { pass, sent } = open();
	expect((await pass(path)).status).toBe(403);
	expect(sent).toEqual([]);
});

it("tells Git why when the workspace can't be asked", async () => {
	vi.spyOn(console, "error").mockImplementation(() => {});
	const answer = await passGitRequest(
		new Request(`http://${PRIVATE_GIT_HOST}/octo/app.git/info/refs?service=git-upload-pack`, {
			headers: { [JOB_HEADER]: "job-1" },
		}),
		{
			open: async () => {
				throw new Error("Network connection lost.");
			},
			github: "https://github.test",
		},
	);
	expect(answer.status).toBe(403);
	expect(await answer.text()).toContain("Try again in a moment");
});

it("sends nothing for a refused or an unnamed command", async () => {
	const refused = open(false);
	const path = "/octo/app.git/info/refs?service=git-upload-pack";
	const answer = await refused.pass(path);
	expect(answer.status).toBe(403);
	expect(await answer.text()).toContain("octo/app isn't switched on for this bot");
	expect((await refused.pass(path, { job: null })).status).toBe(403);
	expect(refused.sent).toEqual([]);
	expect(refused.asked).toHaveLength(1);
});

it("asks about the exact push and passes its bytes on unchanged", async () => {
	const { push, asked, sent } = open();
	const body = pushOf(`shallow ${OLD}`, `${NONE} ${NEW} refs/heads/fix\0 report-status`);
	expect((await push(body)).status).toBe(200);
	expect(asked[0]?.push).toEqual({ from: NONE, to: NEW, ref: "refs/heads/fix" });
	expect(sent[0]?.body).toBe(body);
});

it.each([
	["two branches", pushOf(`${NONE} ${NEW} refs/heads/a`, `${NONE} ${NEW} refs/heads/b`)],
	["a signed push", pushOf(`push-cert\0 report-status`)],
	["a cut-off command", line(`${NONE} ${NEW} refs/heads/a`).slice(0, 40)],
	["an endless command list", line(`shallow ${OLD}`).repeat(2000)],
])("refuses %s before asking", async (_name, body) => {
	const { push, asked, sent } = open();
	expect([400, 403]).toContain((await push(body)).status);
	expect(asked).toEqual([]);
	expect(sent).toEqual([]);
});

it("refuses a compressed push, which it can't read", async () => {
	const { push, sent } = open();
	expect((await push("anything", { "content-encoding": "gzip" })).status).toBe(400);
	expect(sent).toEqual([]);
});

it("answers the empty request Git sends before a large push itself", async () => {
	const { push, asked, sent } = open();
	expect((await push("0000")).status).toBe(200);
	expect([asked, sent]).toEqual([[], []]);
});

it.each([
	["a new branch at the approved commit", { from: NONE, to: NEW, ref: "refs/heads/fix" }, true],
	["another commit", { from: NONE, to: OLD, ref: "refs/heads/fix" }, false],
	["a branch that already exists", { from: OLD, to: NEW, ref: "refs/heads/fix" }, false],
	["another branch", { from: NONE, to: NEW, ref: "refs/heads/main" }, false],
	["a tag", { from: NONE, to: NEW, ref: "refs/tags/fix" }, false],
	["deleting the branch", { from: NEW, to: NONE, ref: "refs/heads/fix" }, false],
])("holds a push of a new branch against its approval: %s", (_, push, isAllowed) => {
	expect(isWhatWasApproved(push, { branch: "fix", from: null, commit: NEW })).toBe(isAllowed);
});

it("moves a branch the thread made only from the commit that was looked at", () => {
	const approved = { branch: "fix", from: OLD, commit: NEW };
	const push = { to: NEW, ref: "refs/heads/fix" };
	expect(isWhatWasApproved({ ...push, from: OLD }, approved)).toBe(true);
	expect(isWhatWasApproved({ ...push, from: NONE }, approved)).toBe(false);
	expect(isWhatWasApproved({ ...push, from: "c".repeat(40) }, approved)).toBe(false);
});
