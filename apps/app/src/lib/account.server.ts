import { METHOD_KEYS, type Account } from "#/components/account.tsx";
import type { createAuth } from "#/lib/auth.ts";

export async function signedInAccount(
	auth: ReturnType<typeof createAuth>,
	headers: Headers,
): Promise<Account | null> {
	const session = await auth.api.getSession({ headers });
	if (!session) return null;
	const { adapter } = await auth.$context;
	const linked = await adapter.findMany<{ providerId: string }>({
		model: "account",
		where: [{ field: "userId", value: session.user.id }],
		select: ["providerId"],
	});
	return {
		displayName: session.user.name,
		email: session.user.email,
		methods: METHOD_KEYS.filter((method) => linked.some((a) => a.providerId === method)),
	};
}
