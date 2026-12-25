import { createHmac } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

import { beforeEach, expect, it } from "vite-plus/test";

import { signedInAccount } from "../src/lib/account.server.ts";
import { createAuth, type AuthEnv } from "../src/lib/auth.ts";

const migrations = new URL("../drizzle/", import.meta.url);
const secret = "test-only-secret-not-for-any-real-stage";
const signedUpAt = new Date("2026-12-01T10:00:00.123Z");
const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

type D1 = AuthEnv["DB"];
type D1Statement = ReturnType<D1["prepare"]>;

let sqlite: DatabaseSync;
let queries: string[];

function statement(sql: string, values: SQLInputValue[] = []): D1Statement {
	const rows = (asArrays: boolean) => {
		queries.push(sql);
		const prepared = sqlite.prepare(sql);
		prepared.setReturnArrays(asArrays);
		return prepared.all(...values);
	};
	return {
		bind: (...bound: SQLInputValue[]) => statement(sql, bound),
		all: async () => ({ results: rows(false) }),
		run: async () => ({ results: rows(false) }),
		raw: async () => rows(true),
	} as D1Statement;
}

const auth = createAuth({
	DB: { prepare: (sql: string) => statement(sql) } as D1,
	BETTER_AUTH_URL: "http://localhost:1338",
	BETTER_AUTH_SECRET: secret,
} as AuthEnv);

function signedInWith(token: string) {
	const signature = createHmac("sha256", secret).update(token).digest("base64");
	const cookie = `better-auth.session_token=${encodeURIComponent(`${token}.${signature}`)}`;
	return new Headers({ cookie });
}

const sessionFor = (token: string) => auth.api.getSession({ headers: signedInWith(token) });

const accountFor = (token: string) => signedInAccount(auth, signedInWith(token));

beforeEach(async () => {
	sqlite = new DatabaseSync(":memory:");
	for (const name of (await readdir(migrations)).sort())
		sqlite.exec(await readFile(new URL(`${name}/migration.sql`, migrations), "utf8"));
	const at = signedUpAt.getTime();
	sqlite.exec(`
		INSERT INTO user (id, name, email, email_verified, created_at, updated_at, first_name)
			VALUES ('ada', 'Ada', 'ada@example.com', 1, ${at}, ${at}, 'Ada');
		INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at)
			VALUES ('a-gh', '42', 'github', 'ada', ${at}, ${at}),
				('a-em', 'ada@example.com', 'email', 'ada', ${at}, ${at});
		INSERT INTO session (id, expires_at, token, user_id, created_at, updated_at)
			VALUES ('s-live', ${nextWeek.getTime()}, 'live', 'ada', ${at}, ${at}),
				('s-over', ${Date.now() - 1}, 'over', 'ada', ${at}, ${at});
	`);
	await auth.$context;
	queries = [];
});

const ada = {
	id: "ada",
	name: "Ada",
	email: "ada@example.com",
	emailVerified: true,
	image: null,
	createdAt: signedUpAt,
	updatedAt: signedUpAt,
	firstName: "Ada",
	lastName: null,
};

it("reads a session and its account in one query", async () => {
	await expect(sessionFor("live")).resolves.toEqual({
		session: {
			id: "s-live",
			token: "live",
			userId: "ada",
			expiresAt: nextWeek,
			createdAt: signedUpAt,
			updatedAt: signedUpAt,
			ipAddress: null,
			userAgent: null,
		},
		user: ada,
	});
	expect(queries).toHaveLength(1);
});

it("refuses an expired session, and a revoked one on the very next request", async () => {
	await expect(sessionFor("over")).resolves.toBeNull();
	await expect(sessionFor("live")).resolves.not.toBeNull();
	sqlite.exec("DELETE FROM session WHERE token = 'live'");
	await expect(sessionFor("live")).resolves.toBeNull();
});

it.each([undefined, null, ""])("matches nobody's session or sign-in by %j", async (missing) => {
	const { internalAdapter } = await auth.$context;
	const key = missing as string;
	const refused = () => null;
	await expect(internalAdapter.findSession(key).catch(refused)).resolves.toBeNull();
	await expect(
		internalAdapter.findAccountOwnerByKey({ providerId: "github", accountId: key }).catch(refused),
	).resolves.toBeNull();
});

it("finds an account by its email with every sign-in method, in one query", async () => {
	const { internalAdapter } = await auth.$context;
	const found = await internalAdapter.findUserByEmail("ada@example.com", { includeAccounts: true });
	expect(found?.user).toEqual(ada);
	expect(found?.accounts.map(({ providerId }) => providerId).sort()).toEqual(["email", "github"]);
	expect(queries).toHaveLength(1);
});

it("finds who owns a provider’s sign-in in one query", async () => {
	const { internalAdapter } = await auth.$context;
	await expect(
		internalAdapter.findAccountOwnerByKey({ providerId: "github", accountId: "42" }),
	).resolves.toMatchObject({
		kind: "owned",
		user: ada,
		account: { id: "a-gh", createdAt: signedUpAt },
	});
	expect(queries).toHaveLength(1);
});

it("shows each account only its own sign-in methods", async () => {
	const at = signedUpAt.getTime();
	sqlite.exec(`
		INSERT INTO user (id, name, email, email_verified, created_at, updated_at)
			VALUES ('grace', 'Grace', 'grace@example.com', 1, ${at}, ${at});
		INSERT INTO account (id, account_id, provider_id, user_id, created_at, updated_at)
			VALUES ('g-go', '99', 'google', 'grace', ${at}, ${at});
		INSERT INTO session (id, expires_at, token, user_id, created_at, updated_at)
			VALUES ('s-grace', ${nextWeek.getTime()}, 'grace-live', 'grace', ${at}, ${at});
	`);
	await expect(accountFor("live")).resolves.toEqual({
		displayName: "Ada",
		email: "ada@example.com",
		methods: ["github", "email"],
	});
	await expect(accountFor("grace-live")).resolves.toMatchObject({ methods: ["google"] });
});

it("shows no account once its session has expired or been revoked", async () => {
	await expect(accountFor("over")).resolves.toBeNull();
	sqlite.exec("DELETE FROM session WHERE token = 'live'");
	await expect(accountFor("live")).resolves.toBeNull();
});

it("shows an account in two queries, without reading its stored provider tokens", async () => {
	await accountFor("live");
	expect(queries).toHaveLength(2);
	expect(queries.join("\n")).not.toContain("access_token");
});
