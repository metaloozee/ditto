import { createIsomorphicFn, createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeaders } from "@tanstack/react-start/server";

import { METHOD_KEYS, type Account, type Method } from "#/components/account.tsx";
import { oneOf } from "#/components/auth.tsx";
import { authClient } from "#/lib/auth-client.ts";

export const getAccount = createServerFn({ method: "GET" }).handler(
	async (): Promise<Account | null> => {
		const { auth } = await import("./auth.server.ts");
		const headers = getRequestHeaders();
		const session = await auth.api.getSession({ headers });
		if (!session) return null;
		const linked = await auth.api.listUserAccounts({ headers });
		return {
			displayName: session.user.name,
			email: session.user.email,
			methods: METHOD_KEYS.filter((method) => linked.some((a) => a.providerId === method)),
		};
	},
);

export const getLastUsedMethod = createIsomorphicFn()
	.server((): Method | undefined =>
		oneOf(METHOD_KEYS, getCookie("better-auth.last_used_login_method")),
	)
	.client((): Method | undefined => oneOf(METHOD_KEYS, authClient.getLastUsedLoginMethod()));
