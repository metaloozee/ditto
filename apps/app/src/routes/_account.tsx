import { createFileRoute, redirect } from "@tanstack/react-router";

import { knownAccount } from "#/lib/known-account.ts";

export const Route = createFileRoute("/_account")({
	beforeLoad: async () => {
		const account = await knownAccount();
		if (!account) throw redirect({ to: "/sign-in" });
		return { account };
	},
});
