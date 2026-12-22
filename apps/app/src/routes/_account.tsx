import { createFileRoute, redirect } from "@tanstack/react-router";

import { getAccount } from "#/lib/account.ts";

export const Route = createFileRoute("/_account")({
	beforeLoad: async () => {
		const account = await getAccount();
		if (!account) throw redirect({ to: "/sign-in" });
		return { account };
	},
});
