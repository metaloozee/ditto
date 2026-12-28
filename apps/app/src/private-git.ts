export const PRIVATE_GIT_HOST = "git.ditto.internal";
export const INTERCEPTED_ADDRESS = "192.0.2.1";
export const JOB_HEADER = "x-ditto-job";

const COMMIT = /^[0-9a-f]{40}$/;
const NO_COMMIT = "0".repeat(40);
const MAX_COMMAND_BYTES = 64 * 1024;
const PATH =
	/^\/([A-Za-z0-9-]+\/[A-Za-z0-9._-]+)\.git\/(info\/refs|git-upload-pack|git-receive-pack)$/;

export type Direction = "read" | "write";
export type PushCommand = { from: string; to: string; ref: string };
export type ApprovedPush = { branch: string; from: string | null; commit: string };
export type GitRequest = {
	repository: string;
	direction: Direction;
	step: "list" | "exchange";
};
export type GitAsk = GitRequest & { job: string; push?: PushCommand };
export type GitAnswer = { token: string } | { refused: GitRefusal };

export type Gate = {
	open(ask: GitAsk): Promise<GitAnswer>;
	github: string;
};

export type GitRefusal =
	| "no-command"
	| "not-a-thread"
	| "not-switched-on"
	| "network"
	| "push"
	| "not-added"
	| "not-chosen"
	| "no-permission"
	| "not-answered"
	| "unavailable";

export const isCommit = (text: string) => COMMIT.test(text);

export const refOf = (branch: string) => `refs/heads/${branch}`;

export const isWhatWasApproved = (push: PushCommand, { branch, from, commit }: ApprovedPush) =>
	push.from === (from ?? NO_COMMIT) && push.to === commit && push.ref === refOf(branch);

const WHY_REFUSED: Record<GitRefusal, (repository: string) => string> = {
	"no-command": () => "only a command that is still running can use a private repository.",
	"not-a-thread": (repository) =>
		`only a work thread can use ${repository} here. Start one with start_work_thread.`,
	"not-switched-on": (repository) =>
		`${repository} isn't switched on for this bot. The owner chooses its repositories in the bot's settings, under Apps, GitHub.`,
	network: () => "the computer's network isn't confirmed as closed yet. Try again in a moment.",
	push: () =>
		"git push isn't possible from the shell. The commits are still in the folder: open_pull_request pushes them once the owner approves.",
	"not-added": () =>
		"the owner hasn't added private code to Ditto. They do that on the Apps page, under GitHub.",
	"not-chosen": (repository) =>
		`the owner didn't choose ${repository} for Ditto on GitHub. They do that on the Apps page, under GitHub, with Change repositories.`,
	"no-permission": (repository) => `the owner's GitHub account can't use ${repository} any more.`,
	"not-answered": () => "Ditto couldn't check this request. Try again in a moment.",
	unavailable: () => "GitHub isn't answering. Try again in a moment.",
};

export const whyGitRefused = (refusal: GitRefusal, repository: string) =>
	WHY_REFUSED[refusal](repository);

const gitShowsOnlyPlainTextOfARefusal = { "content-type": "text/plain" };

const refused = (status: number, reason: string) =>
	new Response(`Ditto: ${reason}\n`, { status, headers: gitShowsOnlyPlainTextOfARefusal });

export function readGitRequest(method: string, url: URL): GitRequest | null {
	const match = PATH.exec(url.pathname);
	if (!match?.[1] || !match[2]) return null;
	const [, repository, end] = match;
	if (repository.split("/")[1]?.startsWith(".")) return null;
	if (end === "info/refs") {
		if (method !== "GET") return null;
		if (url.search === "?service=git-upload-pack")
			return { repository, direction: "read", step: "list" };
		if (url.search === "?service=git-receive-pack")
			return { repository, direction: "write", step: "list" };
		return null;
	}
	if (method !== "POST" || url.search) return null;
	return {
		repository,
		direction: end === "git-upload-pack" ? "read" : "write",
		step: "exchange",
	};
}

type Opening = { commands: PushCommand[]; read: Uint8Array<ArrayBuffer> };

export async function readPushOpening(
	body: ReadableStream<Uint8Array>,
): Promise<Opening | { unreadable: string }> {
	const reader = body.getReader();
	const decoder = new TextDecoder();
	const commands: PushCommand[] = [];
	let read = new Uint8Array(0);
	let at = 0;
	const fill = async (bytes: number) => {
		while (read.length < bytes) {
			const { value, done } = await reader.read();
			if (done) return false;
			const joined = new Uint8Array(read.length + value.length);
			joined.set(read);
			joined.set(value, read.length);
			read = joined;
		}
		return true;
	};
	try {
		while (true) {
			if (!(await fill(at + 4))) return { unreadable: "the push ended early" };
			const size = decoder.decode(read.subarray(at, at + 4));
			if (size === "0000") return { commands, read };
			const length = /^[0-9a-f]{4}$/.test(size) ? Number.parseInt(size, 16) : 0;
			if (length <= 4 || at + length > MAX_COMMAND_BYTES)
				return { unreadable: "the push has an unreadable command" };
			if (!(await fill(at + length))) return { unreadable: "the push ended early" };
			const line = decoder.decode(read.subarray(at + 4, at + length)).split("\0")[0] ?? "";
			at += length;
			if (/^shallow [0-9a-f]{40}\n?$/.test(line)) continue;
			const [from = "", to = "", ref = "", ...rest] = line.replace(/\n$/, "").split(" ");
			if (!COMMIT.test(from) || !COMMIT.test(to) || !ref.startsWith("refs/") || rest.length > 0)
				return { unreadable: "the push has an unreadable command" };
			commands.push({ from, to, ref });
		}
	} finally {
		reader.releaseLock();
	}
}

function continued(
	opening: Uint8Array<ArrayBuffer>,
	rest: ReadableStream<Uint8Array<ArrayBuffer>>,
) {
	const { readable, writable } = new TransformStream<
		Uint8Array<ArrayBuffer>,
		Uint8Array<ArrayBuffer>
	>();
	const sent = (async () => {
		const writer = writable.getWriter();
		await writer.write(opening);
		writer.releaseLock();
		await rest.pipeTo(writable);
	})();
	sent.catch(() => {});
	return readable;
}

export async function passGitRequest(request: Request, gate: Gate): Promise<Response> {
	const url = new URL(request.url);
	if (url.hostname !== PRIVATE_GIT_HOST) return refused(403, "this address serves only Git");
	const git = readGitRequest(request.method, url);
	if (!git) return refused(403, "this isn't a Git request Ditto passes on");
	const job = request.headers.get(JOB_HEADER);
	if (!job) return refused(403, "no running command is named");

	let body = request.body;
	let push: PushCommand | undefined;
	if (git.direction === "write" && git.step === "exchange") {
		if (!body || request.headers.has("content-encoding"))
			return refused(400, "the push can't be read");
		const opening = await readPushOpening(body);
		if ("unreadable" in opening) return refused(400, opening.unreadable);
		if (opening.commands.length > 1) return refused(403, "push one branch at a time");
		push = opening.commands[0];
		if (!push) return new Response(null, { status: 200 });
		body = continued(opening.read, body);
	}

	const answer = await gate
		.open({ ...git, job, ...(push && { push }) })
		.catch((error: unknown): GitAnswer => {
			console.error("Asking the workspace about a Git request failed", error);
			return { refused: "not-answered" };
		});
	if ("refused" in answer) {
		await body?.cancel().catch(() => {});
		return refused(403, whyGitRefused(answer.refused, git.repository));
	}

	const headers = new Headers({ "user-agent": "ditto-private-git" });
	for (const name of ["accept", "content-type", "content-encoding", "git-protocol"]) {
		const value = request.headers.get(name);
		if (value) headers.set(name, value);
	}
	headers.set("authorization", `Basic ${btoa(`x-access-token:${answer.token}`)}`);
	const upstream = await fetch(`${gate.github}${url.pathname}${url.search}`, {
		method: request.method,
		headers,
		body,
		redirect: "manual",
	}).catch(() => null);
	if (upstream?.status !== 200) {
		await upstream?.body?.cancel();
		const said = upstream ? `GitHub answered ${upstream.status}.` : "GitHub didn't answer.";
		return refused(403, `${said} Try again in a moment.`);
	}
	return new Response(upstream.body, {
		headers: {
			"content-type": upstream.headers.get("content-type") ?? "application/octet-stream",
			"cache-control": "no-store",
		},
	});
}
