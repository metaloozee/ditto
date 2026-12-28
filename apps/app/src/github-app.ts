import * as z from "zod/mini";

import { sameName } from "./app-access.ts";
import type {
	AppRepository,
	BranchStanding,
	PullRequestAnswer,
	PullRequestOrder,
	RepositoryUse,
} from "./credentials-rpc.ts";
import type { AuthEnv } from "./lib/auth.ts";
import type { GitRefusal } from "./private-git.ts";

export type GitHubAppEnv = Pick<
	AuthEnv,
	"GITHUB_APP_ID" | "GITHUB_APP_KEY_PKCS8" | "GITHUB_APP_CLIENT_SECRET" | "OAUTH_UPSTREAM"
>;

export interface Person {
	id: number;
	login: string;
}

export interface Installation {
	id: number;
	account: string;
}

export interface UsableInstallations {
	person: Person;
	installations: Installation[];
	privateRepositories: AppRepository[];
}

export interface AppRegistration {
	slug: string;
	clientId: string;
}

const ANSWER_MS = 15_000;
const PAGE_SIZE = 100;
const MAX_PAGES = 10;

const registrationSchema = z.object({ slug: z.string(), client_id: z.string() });
const personSchema = z.object({ id: z.number(), login: z.string() });
const userTokenSchema = z.object({ access_token: z.string() });
const installationSchema = z.object({
	id: z.number(),
	account: z.nullable(z.object({ login: z.optional(z.string()) })),
	suspended_at: z.optional(z.nullable(z.string())),
});
const installationsSchema = z.object({ installations: z.array(installationSchema) });
const repositorySchema = z.object({
	id: z.number(),
	full_name: z.string(),
	private: z.boolean(),
});
const repositoriesSchema = z.object({ repositories: z.array(repositorySchema) });
const installationTokenSchema = z.object({
	token: z.string(),
	repositories: z.optional(z.array(repositorySchema)),
});
const permissionSchema = z.object({
	permission: z.string(),
	user: z.nullable(z.object({ id: z.number() })),
});

const MAY_WRITE = ["admin", "write"];
const MAY_READ = [...MAY_WRITE, "read"];

const USES = {
	read: { permissions: { contents: "read" }, roles: MAY_READ },
	look: { permissions: { contents: "read", pull_requests: "read" }, roles: MAY_READ },
	push: { permissions: { contents: "write" }, roles: MAY_WRITE },
	"open-pull-request": {
		permissions: { contents: "read", pull_requests: "write" },
		roles: MAY_WRITE,
	},
} as const satisfies Record<RepositoryUse, unknown>;

const defaultBranchSchema = z.object({ default_branch: z.string() });
const refSchema = z.object({ object: z.object({ sha: z.string() }) });
const pullRequestSchema = z.object({
	number: z.number(),
	title: z.string(),
	body: z.nullable(z.string()),
	state: z.string(),
	head: z.object({ sha: z.string() }),
	base: z.object({ ref: z.string() }),
});
type PullRequest = z.infer<typeof pullRequestSchema>;

const mayHaveArrived = (error: GitHubFault) => error.status === undefined || error.status >= 500;

export class GitHubFault extends Error {
	constructor(
		doing: string,
		readonly status?: number,
	) {
		super(
			`GitHub ${status ? `answered ${status}` : "gave no usable answer"} when asked to ${doing}`,
		);
	}
}

const base64url = (bytes: Uint8Array) =>
	btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");

const inBase64url = (text: string) => base64url(new TextEncoder().encode(text));

export async function challengeFor(verifier: string): Promise<string> {
	const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
	return base64url(new Uint8Array(digest));
}

export const newVerifier = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

const hostsOf = ({ OAUTH_UPSTREAM }: GitHubAppEnv) => ({
	web: OAUTH_UPSTREAM ? `${OAUTH_UPSTREAM}/github.com` : "https://github.com",
	api: OAUTH_UPSTREAM ? `${OAUTH_UPSTREAM}/api.github.com` : "https://api.github.com",
});

export const gitHubWeb = (env: GitHubAppEnv) => hostsOf(env).web;

export const hasGitHubApp = (env: GitHubAppEnv) => GitHubApp.of(env) !== null;

export class GitHubApp {
	readonly #id: string;
	readonly #key: string;
	readonly #clientSecret: string;
	readonly #web: string;
	readonly #api: string;

	private constructor(id: string, key: string, clientSecret: string, env: GitHubAppEnv) {
		this.#id = id;
		this.#key = key;
		this.#clientSecret = clientSecret;
		const { web, api } = hostsOf(env);
		this.#web = web;
		this.#api = api;
	}

	static of(env: GitHubAppEnv): GitHubApp | null {
		const { GITHUB_APP_ID, GITHUB_APP_KEY_PKCS8, GITHUB_APP_CLIENT_SECRET } = env;
		if (!GITHUB_APP_ID || !GITHUB_APP_KEY_PKCS8 || !GITHUB_APP_CLIENT_SECRET) return null;
		return new GitHubApp(GITHUB_APP_ID, GITHUB_APP_KEY_PKCS8, GITHUB_APP_CLIENT_SECRET, env);
	}

	async registration(): Promise<AppRegistration> {
		const { slug, client_id } = await this.#askAsApp("name the app", "/app", registrationSchema);
		return { slug, clientId: client_id };
	}

	signInUrl({ clientId }: AppRegistration, state: string, challenge: string, back: string): string {
		const url = new URL(`${this.#web}/login/oauth/authorize`);
		url.search = new URLSearchParams({
			client_id: clientId,
			redirect_uri: back,
			state,
			code_challenge: challenge,
			code_challenge_method: "S256",
		}).toString();
		return url.href;
	}

	installUrl({ slug }: AppRegistration, state: string): string {
		return `${this.#web}/apps/${slug}/installations/new?state=${state}`;
	}

	async usableBy(code: string, verifier: string, back: string): Promise<UsableInstallations> {
		const { clientId } = await this.registration();
		const { access_token: token } = await this.#ask(
			"confirm a sign-in",
			`${this.#web}/login/oauth/access_token`,
			userTokenSchema,
			undefined,
			new URLSearchParams({
				client_id: clientId,
				client_secret: this.#clientSecret,
				code,
				redirect_uri: back,
				code_verifier: verifier,
			}),
		);
		const { id, login } = await this.#ask(
			"name the person",
			`${this.#api}/user`,
			personSchema,
			token,
		);
		const found = await this.#pages(
			"list installations",
			`${this.#api}/user/installations`,
			installationsSchema,
			token,
			({ installations }) => installations,
		);
		const installations = found.flatMap((each): Installation[] =>
			each.account?.login && !each.suspended_at
				? [{ id: each.id, account: each.account.login }]
				: [],
		);
		const repositories = await Promise.all(
			installations.map((each) =>
				this.#pages(
					"list an installation's repositories",
					`${this.#api}/user/installations/${each.id}/repositories`,
					repositoriesSchema,
					token,
					(page) => page.repositories,
				),
			),
		);
		return {
			person: { id, login },
			installations,
			privateRepositories: repositories
				.flat()
				.flatMap((each) => (each.private ? [{ id: each.id, name: each.full_name }] : [])),
		};
	}

	async isInstalled(installation: number): Promise<boolean> {
		try {
			const { suspended_at } = await this.#askAsApp(
				"look up an installation",
				`/app/installations/${installation}`,
				installationSchema,
			);
			return !suspended_at;
		} catch (error) {
			if (error instanceof GitHubFault && error.status === 404) return false;
			throw error;
		}
	}

	async openRepository(
		installation: number,
		repository: AppRepository,
		person: Person,
		use: RepositoryUse = "read",
	): Promise<{ token: string; isPrivate: boolean } | { refused: GitRefusal }> {
		const { permissions, roles } = USES[use];
		try {
			const { token, repositories } = await this.#askAsApp(
				"open a repository",
				`/app/installations/${installation}/access_tokens`,
				installationTokenSchema,
				{ repository_ids: [repository.id], permissions },
			);
			const found = repositories?.find(({ id }) => id === repository.id);
			if (found && !sameName(found.full_name, repository.name)) return { refused: "not-chosen" };
			const mayUse = await this.#mayUse(token, repository.name, person, roles);
			return mayUse ? { token, isPrivate: found?.private ?? true } : { refused: "no-permission" };
		} catch (error) {
			if (!(error instanceof GitHubFault)) throw error;
			if ([403, 404, 422].includes(error.status ?? 0)) return { refused: "not-chosen" };
			console.error(error.message);
			return { refused: "unavailable" };
		}
	}

	async branchStanding(token: string, name: string, branch: string): Promise<BranchStanding> {
		const { default_branch: into } = await this.#ask(
			"name the default branch",
			`${this.#api}/repos/${name}`,
			defaultBranchSchema,
			token,
		);
		const [intoCommit, commit] = await Promise.all([
			this.#headOf(token, name, into),
			this.#headOf(token, name, branch),
		]);
		if (intoCommit === null) throw new GitHubFault("read the default branch");
		return { into, intoCommit, commit };
	}

	async #headOf(token: string, name: string, branch: string): Promise<string | null> {
		const ref = branch.split("/").map(encodeURIComponent).join("/");
		try {
			const { object } = await this.#ask(
				"read a branch",
				`${this.#api}/repos/${name}/git/ref/heads/${ref}`,
				refSchema,
				token,
			);
			return object.sha;
		} catch (error) {
			if (error instanceof GitHubFault && error.status === 404) return null;
			throw error;
		}
	}

	async openPullRequest(
		token: string,
		name: string,
		order: PullRequestOrder,
	): Promise<PullRequestAnswer> {
		const { branch: head, into: base, title, body } = order;
		const pulls = `${this.#api}/repos/${name}/pulls`;
		const shown = (pull: PullRequest): PullRequestAnswer => ({
			opened: {
				repository: name,
				number: pull.number,
				title: pull.title,
				url: `${this.#web}/${name}/pull/${pull.number}`,
			},
		});
		try {
			const before = await this.#pullRequestOf(token, name, order);
			if (before) {
				const isAsApproved = before.title === title && (before.body ?? "") === body;
				if (isAsApproved || before.state !== "open") return shown(before);
				const text = JSON.stringify({ title, body });
				const url = `${pulls}/${before.number}`;
				return shown(
					await this.#ask("change a pull request", url, pullRequestSchema, token, text, "PATCH"),
				);
			}
			const sent = JSON.stringify({ head, base, title, body });
			try {
				return shown(await this.#ask("open a pull request", pulls, pullRequestSchema, token, sent));
			} catch (error) {
				const isThereAlready = error instanceof GitHubFault && error.status === 422;
				const found = isThereAlready && (await this.#pullRequestOf(token, name, order));
				if (found) return shown(found);
				throw error;
			}
		} catch (error) {
			if (!(error instanceof GitHubFault)) throw error;
			console.error(error.message);
			return mayHaveArrived(error) ? { lost: true } : { refused: "refused-by-github" };
		}
	}

	async #pullRequestOf(
		token: string,
		name: string,
		{ branch, into, commit }: PullRequestOrder,
	): Promise<PullRequest | undefined> {
		const [owner = ""] = name.split("/");
		const query = new URLSearchParams({
			head: `${owner}:${branch}`,
			state: "all",
			per_page: String(PAGE_SIZE),
		});
		const found = await this.#ask(
			"look for a pull request",
			`${this.#api}/repos/${name}/pulls?${query.toString()}`,
			z.array(pullRequestSchema),
			token,
		);
		const ours = found.filter(({ base }) => base.ref === into);
		return (
			ours.find(({ state }) => state === "open") ?? ours.find(({ head }) => head.sha === commit)
		);
	}

	async #mayUse(token: string, name: string, { id, login }: Person, roles: readonly string[]) {
		try {
			const { permission, user } = await this.#ask(
				"check a person's access",
				`${this.#api}/repos/${name}/collaborators/${login}/permission`,
				permissionSchema,
				token,
			);
			return user?.id === id && roles.includes(permission);
		} catch (error) {
			if (error instanceof GitHubFault && error.status === 404) return false;
			throw error;
		}
	}

	async #askAsApp<T>(
		doing: string,
		path: string,
		schema: z.ZodMiniType<T>,
		sent?: unknown,
	): Promise<T> {
		const body = sent === undefined ? undefined : JSON.stringify(sent);
		return this.#ask(doing, `${this.#api}${path}`, schema, await this.#signedToken(), body);
	}

	async #pages<Page, Item>(
		doing: string,
		url: string,
		schema: z.ZodMiniType<Page>,
		token: string,
		itemsOf: (page: Page) => Item[],
	): Promise<Item[]> {
		const found: Item[] = [];
		for (let page = 1; page <= MAX_PAGES; page += 1) {
			const asked = `${url}?per_page=${PAGE_SIZE}&page=${page}`;
			const items = itemsOf(await this.#ask(doing, asked, schema, token));
			found.push(...items);
			if (items.length < PAGE_SIZE) break;
		}
		return found;
	}

	async #ask<T>(
		doing: string,
		url: string,
		schema: z.ZodMiniType<T>,
		token?: string,
		body?: string | URLSearchParams,
		method = body === undefined ? "GET" : "POST",
	): Promise<T> {
		const answer = await fetch(url, {
			method,
			redirect: "manual",
			signal: AbortSignal.timeout(ANSWER_MS),
			headers: {
				accept: token ? "application/vnd.github+json" : "application/json",
				"user-agent": "ditto",
				"x-github-api-version": "2022-11-28",
				...(token && { authorization: `Bearer ${token}` }),
			},
			body,
		}).catch(() => null);
		if (!answer?.ok) {
			await answer?.body?.cancel();
			throw new GitHubFault(doing, answer?.status);
		}
		const read = schema.safeParse(await answer.json().catch(() => null));
		if (!read.success) throw new GitHubFault(doing);
		return read.data;
	}

	async #signedToken(): Promise<string> {
		const key = await crypto.subtle.importKey(
			"pkcs8",
			Uint8Array.from(atob(this.#key), (character) => character.charCodeAt(0)),
			{ name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
			false,
			["sign"],
		);
		const now = Math.floor(Date.now() / 1000);
		const claims = { iat: now - 60, exp: now + 300, iss: this.#id };
		const signed = [{ alg: "RS256", typ: "JWT" }, claims]
			.map((part) => inBase64url(JSON.stringify(part)))
			.join(".");
		const bytes = new TextEncoder().encode(signed);
		const signature = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, bytes);
		return `${signed}.${base64url(new Uint8Array(signature))}`;
	}
}
