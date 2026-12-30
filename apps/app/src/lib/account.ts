import { redirect } from "@tanstack/react-router";
import { createIsomorphicFn, createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeaders } from "@tanstack/react-start/server";

import { METHOD_KEYS, type Account, type Method } from "#/components/account.tsx";
import { oneOf } from "#/components/auth.tsx";
import { authClient } from "#/lib/auth-client.ts";

export const getAccount = createServerFn({ method: "GET" }).handler(
	async (): Promise<Account | null> => {
		const { auth } = await import("./auth.server.ts");
		const { signedInAccount } = await import("./account.server.ts");
		return signedInAccount(auth, getRequestHeaders());
	},
);

const hasSession = createIsomorphicFn()
	.server(async () => {
		const { auth } = await import("./auth.server.ts");
		return Boolean(await auth.api.getSession({ headers: getRequestHeaders() }));
	})
	.client(async () => Boolean((await authClient.getSession()).data));

export async function redirectIfSignedIn() {
	const confirmedSignedIn = await hasSession().catch(() => false);
	if (confirmedSignedIn) throw redirect({ to: "/", replace: true });
}

export const getLastUsedMethod = createIsomorphicFn()
	.server((): Method | undefined =>
		oneOf(METHOD_KEYS, getCookie("better-auth.last_used_login_method")),
	)
	.client((): Method | undefined => oneOf(METHOD_KEYS, authClient.getLastUsedLoginMethod()));
