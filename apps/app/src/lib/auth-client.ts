import { useRouter } from "@tanstack/react-router";
import { emailOTPClient, lastLoginMethodClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

import { signOutFailedToast, signedOutToast } from "#/components/account.tsx";
import { oauthFailedToast, type Provider } from "#/components/auth.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { forgetAccount } from "#/lib/known-account.ts";

export const authClient = createAuthClient({
	plugins: [emailOTPClient(), lastLoginMethodClient()],
});

export function useSignOut() {
	const router = useRouter();
	return async () => {
		const result = await authClient.signOut().catch(() => undefined);
		if (!result?.data?.success) {
			toast(signOutFailedToast);
			return;
		}
		forgetAccount();
		await router.navigate({ to: "/sign-in" });
		router.clearCache();
		toast(signedOutToast);
	};
}

export async function continueWith(provider: Provider) {
	const result = await authClient.signIn
		.social({
			provider,
			callbackURL: "/",
			errorCallbackURL: `/sign-in?provider=${provider}`,
		})
		.catch(() => undefined);
	if (!result?.data) toast(oauthFailedToast(provider));
}
