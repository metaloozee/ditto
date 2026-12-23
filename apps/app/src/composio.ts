import * as z from "zod/mini";

import type { AppRepository } from "./credentials-rpc.ts";
import type { AuthEnv } from "./lib/auth.ts";

const COMPOSIO = "https://backend.composio.dev";
const VERSION = "/api/v3.1";
const TIMEOUT_MS = 15_000;
const PAGE_SIZE = { toolkits: 1000, authConfigs: 200, repositories: 100 };
const MAX_PAGES = 10;
const MAX_REPOSITORY_PAGES = 30;

export const LIST_REPOSITORIES = "GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER";

const SIGN_IN_SCHEMES = ["OAUTH2", "OAUTH1", "DCR_OAUTH", "CIMD_OAUTH"];

const toolkitSchema = z.object({
	slug: z.string(),
	name: z.string(),
	composio_managed_auth_schemes: z.optional(z.array(z.string())),
	meta: z.object({
		description: z.optional(z.string()),
		logo: z.optional(z.string()),
		categories: z.optional(z.array(z.object({ name: z.string() }))),
	}),
});

const authConfigSchema = z.object({
	id: z.string(),
	toolkit: z.object({ slug: z.string() }),
	auth_scheme: z.optional(z.string()),
	is_composio_managed: z.optional(z.boolean()),
	status: z.string(),
});

const createdConfigSchema = z.object({ auth_config: z.object({ id: z.string() }) });

const linkSchema = z.object({
	redirect_url: z.string(),
	expires_at: z.string(),
	connected_account_id: z.string(),
});

const signInStateSchema = z.object({
	val: z.object({
		displayName: z.optional(z.nullable(z.string())),
		error: z.optional(z.nullable(z.string())),
	}),
});

const accountSchema = z.object({
	id: z.string(),
	status: z.string(),
	is_disabled: z.boolean(),
	auth_config: z.object({ is_disabled: z.boolean() }),
	state: z.optional(z.unknown()),
});

const whoAmISchema = z.object({
	successful: z.literal(true),
	data: z.object({
		display_name: z.optional(z.nullable(z.string())),
		data: z.optional(z.unknown()),
	}),
});

const providerUserSchema = z.object({
	id: z.optional(z.union([z.string(), z.number()])),
	sub: z.optional(z.string()),
});

const CANNOT_BE_REVOKED = [400, 404, 409];

const repositoriesSchema = z.object({
	successful: z.literal(true),
	data: z.object({
		repositories: z.array(z.object({ id: z.number(), full_name: z.string() })),
	}),
});

const pageOf = <T>(item: z.ZodMiniType<T>) =>
	z.object({ items: z.array(item), next_cursor: z.optional(z.nullable(z.string())) });

export interface Toolkit {
	slug: string;
	name: string;
	description: string;
	logo: string;
	category?: string;
	hasManagedSignIn: boolean;
}

export interface AuthConfig {
	id: string;
	toolkit: string;
	managed: boolean;
}

export interface Link {
	url: string;
	expiresAt: number;
	accountId: string;
}

export interface AccountOwnership {
	accountId: string;
	userId: string;
	toolkit: string;
	authConfigId: string;
}

export interface ProviderUser {
	kind: "id" | "sub";
	id: string;
}

export interface Identity {
	who?: string;
	providerUser?: ProviderUser;
}

export interface ConnectedAccount extends Identity {
	status: string;
	usable: boolean;
	error?: string;
}

export class ComposioFault extends Error {
	readonly status: number | undefined;

	constructor(operation: string, status?: number) {
		super(`Composio ${status ? `answered ${status}` : "gave no usable answer"} to: ${operation}`);
		this.name = "ComposioFault";
		this.status = status;
	}
}

function providerUserOf(profile: unknown): ProviderUser | undefined {
	const { id, sub } = providerUserSchema.safeParse(profile).data ?? {};
	if (sub) return { kind: "sub", id: sub };
	return id ? { kind: "id", id: String(id) } : undefined;
}

const isSignIn = (scheme: string | undefined) =>
	scheme !== undefined && SIGN_IN_SCHEMES.includes(scheme);

const toolkitOf = (each: z.infer<typeof toolkitSchema>): Toolkit => ({
	slug: each.slug,
	name: each.name,
	description: each.meta.description ?? "",
	logo: each.meta.logo ?? "",
	category: each.meta.categories?.[0]?.name,
	hasManagedSignIn: (each.composio_managed_auth_schemes ?? []).some(isSignIn),
});

interface Call {
	method?: "GET" | "POST" | "DELETE";
	query?: Record<string, string | number | undefined>;
	body?: unknown;
	signal?: AbortSignal;
}

export class Composio {
	readonly #key: string;
	readonly #base: string;

	constructor(key: string, base: string) {
		this.#key = key;
		this.#base = base;
	}

	static of(env: Pick<AuthEnv, "COMPOSIO_API_KEY" | "COMPOSIO_BASE_URL">): Composio | null {
		if (!env.COMPOSIO_API_KEY) return null;
		return new Composio(env.COMPOSIO_API_KEY, env.COMPOSIO_BASE_URL ?? COMPOSIO);
	}

	toolkits(): Promise<Toolkit[]> {
		return this.#everyPage("list apps", "/toolkits", toolkitSchema, {
			type: "native",
			sort_by: "usage",
			limit: PAGE_SIZE.toolkits,
		}).then((found) => found.map(toolkitOf));
	}

	async toolkit(slug: string): Promise<Toolkit | null> {
		try {
			const path = `/toolkits/${encodeURIComponent(slug)}`;
			return toolkitOf(await this.#ask("read an app", path, toolkitSchema));
		} catch (error) {
			if (error instanceof ComposioFault && error.status === 404) return null;
			throw error;
		}
	}

	async signInConfigs(toolkit?: string): Promise<AuthConfig[]> {
		const found = await this.#everyPage("list sign-in setups", "/auth_configs", authConfigSchema, {
			toolkit_slug: toolkit,
			limit: PAGE_SIZE.authConfigs,
		});
		return found
			.filter((each) => each.status === "ENABLED" && isSignIn(each.auth_scheme))
			.map((each) => ({
				id: each.id,
				toolkit: each.toolkit.slug,
				managed: each.is_composio_managed !== false,
			}));
	}

	async createManagedConfig(toolkit: string, scopes?: string): Promise<string> {
		const made = await this.#ask("create a sign-in setup", "/auth_configs", createdConfigSchema, {
			method: "POST",
			body: {
				toolkit: { slug: toolkit },
				auth_config: {
					type: "use_composio_managed_auth",
					name: `ditto-${toolkit}`,
					is_enabled_for_tool_router: true,
					...(scopes ? { credentials: { scopes } } : {}),
				},
			},
		});
		return made.auth_config.id;
	}

	async link(authConfigId: string, userId: string, callbackUrl: string): Promise<Link> {
		const made = await this.#ask("start a connection", "/connected_accounts/link", linkSchema, {
			method: "POST",
			body: { auth_config_id: authConfigId, user_id: userId, callback_url: callbackUrl },
		});
		const expiresAt = Date.parse(made.expires_at);
		const page = URL.canParse(made.redirect_url) ? new URL(made.redirect_url) : null;
		const trusted = page?.protocol === "https:" || page?.protocol === new URL(this.#base).protocol;
		if (!page || !trusted || Number.isNaN(expiresAt)) throw new ComposioFault("start a connection");
		return { url: page.href, expiresAt, accountId: made.connected_account_id };
	}

	async ownedAccount(
		{ accountId, userId, toolkit, authConfigId }: AccountOwnership,
		signal?: AbortSignal,
	): Promise<ConnectedAccount | null> {
		const { items } = await this.#ask(
			"read a connected account",
			"/connected_accounts",
			pageOf(accountSchema),
			{
				query: {
					connected_account_ids: accountId,
					user_ids: userId,
					toolkit_slugs: toolkit,
					auth_config_ids: authConfigId,
				},
				signal,
			},
		);
		const found = items.find(({ id }) => id === accountId);
		if (!found) return null;
		const signIn = signInStateSchema.safeParse(found.state).data?.val;
		return {
			status: found.status,
			usable: found.status === "ACTIVE" && !found.is_disabled && !found.auth_config.is_disabled,
			who: signIn?.displayName?.trim() || undefined,
			error: signIn?.error ?? undefined,
		};
	}

	async whoAmI({ accountId, userId, toolkit }: AccountOwnership): Promise<Identity> {
		const answer = await this.#ask(
			"read whose account it is",
			`/tools/execute/${encodeURIComponent(`${toolkit.toUpperCase()}_WHO_AM_I`)}`,
			whoAmISchema,
			{ method: "POST", body: { connected_account_id: accountId, user_id: userId, arguments: {} } },
		);
		const who = answer.data.display_name?.trim();
		const providerUser = providerUserOf(answer.data.data);
		return { ...(who && { who }), ...(providerUser && { providerUser }) };
	}

	async repositories({ accountId, userId }: AccountOwnership): Promise<AppRepository[]> {
		const found: AppRepository[] = [];
		for (let page = 1; page <= MAX_REPOSITORY_PAGES; page += 1) {
			const { data } = await this.#ask(
				"list an account's repositories",
				`/tools/execute/${LIST_REPOSITORIES}`,
				repositoriesSchema,
				{
					method: "POST",
					body: {
						connected_account_id: accountId,
						user_id: userId,
						arguments: { per_page: PAGE_SIZE.repositories, page, sort: "full_name" },
					},
				},
			);
			found.push(...data.repositories.map(({ id, full_name }) => ({ id, name: full_name })));
			if (data.repositories.length < PAGE_SIZE.repositories) return found;
		}
		return found;
	}

	async revokeAccount(accountId: string): Promise<boolean> {
		const path = `/connected_accounts/${encodeURIComponent(accountId)}/revoke`;
		try {
			await this.#ask("revoke a connected account", path, z.unknown(), { method: "POST" });
			return true;
		} catch (error) {
			const status = error instanceof ComposioFault ? error.status : undefined;
			if (status !== undefined && CANNOT_BE_REVOKED.includes(status)) return false;
			throw error;
		}
	}

	async deleteAccount(accountId: string): Promise<void> {
		const path = `/connected_accounts/${encodeURIComponent(accountId)}`;
		try {
			await this.#ask("delete a connected account", path, z.unknown(), { method: "DELETE" });
		} catch (error) {
			if (!(error instanceof ComposioFault && error.status === 404)) throw error;
		}
	}

	async #everyPage<T>(
		operation: string,
		path: string,
		item: z.ZodMiniType<T>,
		query: NonNullable<Call["query"]>,
	): Promise<T[]> {
		const found: T[] = [];
		let cursor: string | undefined;
		for (let page = 0; page < MAX_PAGES; page += 1) {
			const answer = await this.#ask(operation, path, pageOf(item), {
				query: { ...query, cursor },
			});
			found.push(...answer.items);
			if (!answer.next_cursor) return found;
			cursor = answer.next_cursor;
		}
		return found;
	}

	async #ask<T>(
		operation: string,
		path: string,
		schema: z.ZodMiniType<T>,
		{ method = "GET", query = {}, body, signal }: Call = {},
	): Promise<T> {
		const url = new URL(`${this.#base}${VERSION}${path}`);
		for (const [name, value] of Object.entries(query)) {
			if (value !== undefined) url.searchParams.set(name, String(value));
		}
		const response = await fetch(url, {
			method,
			redirect: "manual",
			signal: signal ?? AbortSignal.timeout(TIMEOUT_MS),
			headers: {
				"x-api-key": this.#key,
				...(body === undefined ? {} : { "content-type": "application/json" }),
			},
			body: body === undefined ? undefined : JSON.stringify(body),
		}).catch(() => null);
		if (!response) throw new ComposioFault(operation);
		if (!response.ok) {
			await response.body?.cancel();
			throw new ComposioFault(operation, response.status);
		}
		const answer: unknown = await response.json().catch(() => null);
		const read = schema.safeParse(answer);
		if (!read.success) throw new ComposioFault(operation);
		return read.data;
	}
}
