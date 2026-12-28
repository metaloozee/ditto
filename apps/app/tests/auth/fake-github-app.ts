import { execFileSync, spawn } from "node:child_process";
import { createHash, createPublicKey, generateKeyPairSync, randomUUID, verify } from "node:crypto";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

import type { GitHubIdentity } from "./fake-upstream.ts";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });

export const GITHUB_APP = {
	id: "196",
	slug: "ditto-test",
	clientId: "Iv1.test-app",
	clientSecret: "app-secret-SECRETMARKER",
	key: privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"),
};

export type FakeInstallation = {
	id: number;
	account: string;
	usableBy: number[];
	repositories: { id: number; name: string; isPublic?: true }[];
	suspended?: true;
	people?: Record<string, { id: number; permission: string }>;
};

type Permissions = { contents?: string; pull_requests?: string };
type Grant = { repository: string; permissions: Permissions };
export type FakePull = {
	repository: string;
	number: number;
	title: string;
	body: string | null;
	state: string;
	branch: string;
	into: string;
	commit: string;
};
export type LostAnswer = "push" | "push-and-lookups" | "push-before-it-lands" | "pull-request";
type Asked = { path: string; repository: string; service: string };

const APP = "/api.github.com/app";
const GIT = "/github.com/";

const isAppsOwn = ({ headers }: IncomingMessage) => {
	const token = (headers.authorization ?? "").replace("Bearer ", "");
	const [header, claims, signature] = token.split(".");
	if (!claims || !signature) return false;
	const { iss } = JSON.parse(Buffer.from(claims, "base64url").toString()) as { iss?: string };
	const signed = Buffer.from(`${header}.${claims}`);
	const publicKey = createPublicKey(privateKey);
	return (
		iss === GITHUB_APP.id &&
		verify("RSA-SHA256", signed, publicKey, Buffer.from(signature, "base64url"))
	);
};

export const answersChallenge = (challenge: string | undefined, verifier: string | null) =>
	challenge === undefined ||
	createHash("sha256")
		.update(verifier ?? "")
		.digest("base64url") === challenge;

function seed(root: string, repository: string) {
	const work = path.join(root, "work", repository);
	mkdirSync(work, { recursive: true });
	const git = (...args: string[]) =>
		execFileSync("git", ["-c", "user.name=Seed", "-c", "user.email=seed@example.com", ...args], {
			cwd: work,
			stdio: "pipe",
		});
	git("init", "-q", "-b", "main");
	writeFileSync(path.join(work, "README.md"), `code of ${repository}\n`);
	git("add", ".");
	git("commit", "-q", "-m", "seed");
	const bare = path.join(root, `${repository}.git`);
	git("clone", "-q", "--bare", ".", bare);
	execFileSync("git", ["-C", bare, "config", "http.receivepack", "true"]);
}

async function sentTo(request: IncomingMessage) {
	let text = "";
	for await (const chunk of request) text += String(chunk);
	return JSON.parse(text) as unknown;
}

export function fakeGitHubApp(people: ReadonlyMap<string, GitHubIdentity>) {
	const root = mkdtempSync(path.join(tmpdir(), "ditto-fake-github-"));
	const installations = new Map<number, FakeInstallation>();
	const seeded = new Set<string>();
	const grants = new Map<string, Grant>();
	const asked: Asked[] = [];
	const pulls: FakePull[] = [];
	let losesNext: LostAnswer | null = null;
	let isDown = false;

	const tipOf = (repository: string, branch: string) => {
		const bare = path.join(root, `${repository}.git`);
		try {
			const options = { stdio: "pipe", encoding: "utf8" } as const;
			return execFileSync("git", ["-C", bare, "rev-parse", `refs/heads/${branch}`], options).trim();
		} catch {
			return undefined;
		}
	};
	const shownPull = ({ number, title, body, state, commit, into }: FakePull) => ({
		number,
		title,
		body,
		state,
		head: { sha: commit },
		base: { ref: into },
	});
	const loses = (what: LostAnswer) => {
		if (losesNext !== what) return false;
		losesNext = null;
		return true;
	};
	const shown = ({ id, name, isPublic }: FakeInstallation["repositories"][number]) => ({
		id,
		full_name: name,
		private: !isPublic,
	});
	const described = ({ id, account, suspended }: FakeInstallation) => ({
		id,
		account: { login: account },
		suspended_at: suspended ? "2026-12-28T00:00:00Z" : null,
	});

	const serveGit = (request: IncomingMessage, response: ServerResponse, url: URL) => {
		const named = url.pathname.slice(GIT.length - 1);
		const repository = /^\/([^/]+\/[^/]+)\.git\//.exec(named)?.[1] ?? "";
		const service = url.searchParams.get("service") ?? named.split("/").at(-1) ?? "";
		asked.push({ path: named, repository, service });
		const basic = (request.headers.authorization ?? "").replace("Basic ", "");
		const [user, token = ""] = Buffer.from(basic, "base64").toString().split(":");
		const grant = grants.get(token);
		const isWriting = service === "git-receive-pack";
		const isGranted = user === "x-access-token" && grant?.repository === repository;
		if (!isGranted || (isWriting && grant.permissions.contents !== "write")) {
			response.writeHead(404).end();
			return;
		}
		const isPush = isWriting && request.method === "POST";
		if (isPush && loses("push-before-it-lands")) {
			response.destroy();
			return;
		}
		const losesLookups = isPush && loses("push-and-lookups");
		const isLost = losesLookups || (isPush && loses("push"));
		const backend = spawn("git", ["http-backend"], {
			env: {
				PATH: process.env.PATH,
				GIT_PROJECT_ROOT: root,
				GIT_HTTP_EXPORT_ALL: "1",
				PATH_INFO: named,
				QUERY_STRING: url.search.slice(1),
				REQUEST_METHOD: request.method,
				CONTENT_TYPE: request.headers["content-type"] ?? "",
				HTTP_CONTENT_ENCODING: String(request.headers["content-encoding"] ?? ""),
				HTTP_GIT_PROTOCOL: String(request.headers["git-protocol"] ?? ""),
				REMOTE_USER: "app",
			},
		});
		backend.stdin.on("error", () => {});
		request.pipe(backend.stdin);
		if (isLost) {
			backend.stdout.resume();
			backend.once("close", () => {
				isDown ||= losesLookups;
				response.destroy();
			});
			return;
		}
		let head = Buffer.alloc(0);
		const readHead = (chunk: Buffer) => {
			head = Buffer.concat([head, chunk]);
			const end = head.indexOf("\r\n\r\n");
			if (end < 0) return;
			backend.stdout.off("data", readHead);
			const headers = Object.fromEntries(
				head
					.subarray(0, end)
					.toString()
					.split("\r\n")
					.map((line) => line.split(/: (.*)/s).slice(0, 2)),
			) as Record<string, string>;
			const { Status = "200", ...rest } = headers;
			response.writeHead(Number.parseInt(Status, 10), rest);
			response.write(head.subarray(end + 4));
			backend.stdout.pipe(response);
		};
		backend.stdout.on("data", readHead);
	};

	return async (request: IncomingMessage, response: ServerResponse, url: URL) => {
		const { pathname } = url;
		const json = (status: number, data: unknown) => {
			response.writeHead(status, { "content-type": "application/json" });
			response.end(status === 204 ? undefined : JSON.stringify(data));
			return true;
		};
		const missing = () => json(404, { message: "Not Found" });

		if (pathname === "/__github-app/installations" && request.method === "PUT") {
			const installation = (await sentTo(request)) as FakeInstallation;
			for (const { name } of installation.repositories) {
				if (seeded.has(name)) continue;
				seeded.add(name);
				seed(root, name);
			}
			installations.set(installation.id, installation);
			return json(204, null);
		}
		if (pathname === "/__github-app/installations" && request.method === "DELETE") {
			installations.delete(Number(url.searchParams.get("id")));
			return json(204, null);
		}
		if (pathname === "/__github-app/down" && request.method === "PUT") {
			isDown = (await sentTo(request)) as boolean;
			return json(204, null);
		}
		if (pathname === "/__github-app/lose" && request.method === "PUT") {
			losesNext = (await sentTo(request)) as LostAnswer | null;
			return json(204, null);
		}
		if (pathname === "/__github-app/pulls") return json(200, pulls);
		if (pathname === "/__github-app/granted") {
			return json(200, [...grants.values()]);
		}
		if (pathname === "/__github-app/branch") {
			const { repository = "", branch = "" } = Object.fromEntries(url.searchParams);
			if (request.method === "PUT") {
				const bare = path.join(root, `${repository}.git`);
				execFileSync("git", ["-C", bare, "branch", branch, "main"]);
			}
			return json(200, tipOf(repository, branch) ?? null);
		}
		if (pathname === "/__github-app/asked") return json(200, asked);
		if (pathname === "/__github-app/tokens") return json(200, [...grants.keys()]);

		if (pathname.startsWith(GIT) && pathname.includes(".git/")) {
			serveGit(request, response, url);
			return true;
		}
		if (!pathname.startsWith("/api.github.com/")) return false;

		if (pathname === APP || pathname.startsWith(`${APP}/`)) {
			if (isDown) return json(503, { message: "Unavailable" });
			if (!isAppsOwn(request)) return json(401, { message: "Bad credentials" });
			if (pathname === APP) {
				return json(200, { slug: GITHUB_APP.slug, client_id: GITHUB_APP.clientId });
			}
			const [, id, minting] =
				/^\/app\/installations\/(\d+)(\/access_tokens)?$/.exec(
					pathname.slice("/api.github.com".length),
				) ?? [];
			const installation = installations.get(Number(id));
			if (!installation) return missing();
			if (!minting) return json(200, described(installation));
			if (installation.suspended) return json(403, { message: "Suspended" });
			const { repository_ids, permissions } = (await sentTo(request)) as {
				repository_ids: number[];
				permissions: Permissions;
			};
			const repository = installation.repositories.find((each) => each.id === repository_ids[0]);
			if (!repository) return json(422, { message: "Not accessible" });
			const token = `ghs_${randomUUID().replaceAll("-", "")}`;
			grants.set(token, { repository: repository.name, permissions });
			return json(201, { token, repositories: [shown(repository)] });
		}

		const bearer = (request.headers.authorization ?? "").replace(/^Bearer /i, "");
		const [, repository, login] =
			/^\/api\.github\.com\/repos\/([^/]+\/[^/]+)\/collaborators\/([^/]+)\/permission$/.exec(
				pathname,
			) ?? [];
		if (repository && login) {
			if (grants.get(bearer)?.repository !== repository) return missing();
			const holder = [...installations.values()].find(({ repositories }) =>
				repositories.some(({ name }) => name === repository),
			);
			const person = holder?.people?.[login];
			return person
				? json(200, { permission: person.permission, user: { id: person.id } })
				: missing();
		}

		const [, named = "", rest = ""] =
			/^\/api\.github\.com\/repos\/([^/]+\/[^/]+)(\/.*)?$/.exec(pathname) ?? [];
		if (named) {
			if (isDown) return json(503, { message: "Unavailable" });
			const grant = grants.get(bearer);
			if (grant?.repository !== named) return missing();
			if (!rest) return json(200, { default_branch: "main" });
			const [, ref] = /^\/git\/ref\/heads\/(.+)$/.exec(rest) ?? [];
			if (ref) {
				const sha = tipOf(named, decodeURIComponent(ref));
				return grant.permissions.contents && sha ? json(200, { object: { sha } }) : missing();
			}
			if (!rest.startsWith("/pulls") || !grant.permissions.pull_requests) return missing();
			const ours = pulls.filter(({ repository }) => repository === named);
			if (request.method === "GET") {
				const [, head] = (url.searchParams.get("head") ?? "").split(":");
				return json(200, ours.filter(({ branch }) => branch === head).map(shownPull));
			}
			if (grant.permissions.pull_requests !== "write") return json(403, { message: "Forbidden" });
			const sent = (await sentTo(request)) as Record<"title" | "body" | "head" | "base", string>;
			if (request.method === "PATCH") {
				const pull = ours.find(({ number }) => rest === `/pulls/${number}`);
				if (!pull) return missing();
				Object.assign(pull, { title: sent.title, body: sent.body });
				return json(200, shownPull(pull));
			}
			const commit = tipOf(named, sent.head);
			const isOpen = ours.some(({ branch, state }) => branch === sent.head && state === "open");
			if (!commit || isOpen) return json(422, { message: "Validation Failed" });
			const pull: FakePull = {
				repository: named,
				number: ours.length + 1,
				title: sent.title,
				body: sent.body || null,
				state: "open",
				branch: sent.head,
				into: sent.base,
				commit,
			};
			pulls.push(pull);
			if (loses("pull-request")) {
				response.destroy();
				return true;
			}
			return json(201, shownPull(pull));
		}

		if (!pathname.startsWith("/api.github.com/user/installations")) return false;
		const person = people.get(bearer);
		if (!person) return json(401, { message: "Bad credentials" });
		const usable = [...installations.values()].filter(({ usableBy }) =>
			usableBy.includes(person.id),
		);
		if (pathname === "/api.github.com/user/installations") {
			return json(200, { installations: usable.map(described) });
		}
		const id = Number(pathname.split("/")[4]);
		const installation = usable.find((each) => each.id === id);
		return installation
			? json(200, { repositories: installation.repositories.map(shown) })
			: missing();
	};
}
