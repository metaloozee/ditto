import { createIsomorphicFn } from "@tanstack/react-start";

import type { Account } from "#/components/account.tsx";
import { getAccount } from "#/lib/account.ts";

export function accountMemory(read: () => Promise<Account | null>) {
	let known: Account | undefined;
	let turn = 0;
	let changed = () => {};

	const readAnew = async () => {
		const mine = turn;
		const account = await read();
		if (mine === turn) known = account ?? undefined;
		return account;
	};

	const checkBehind = async (shown: Account) => {
		const mine = turn;
		const account = await read().catch(() => shown);
		if (mine !== turn || JSON.stringify(account) === JSON.stringify(shown)) return;
		known = account ?? undefined;
		changed();
	};

	return {
		recall: async () => {
			const shown = known;
			if (!shown) return readAnew();
			void checkBehind(shown);
			return shown;
		},
		forget: () => {
			turn += 1;
			known = undefined;
		},
		whenChanged: (tell: () => void) => {
			changed = tell;
		},
	};
}

const browserMemory = accountMemory(() => getAccount());

export const forgetAccount = browserMemory.forget;

export const whenAccountChanges = createIsomorphicFn().client(browserMemory.whenChanged);

export const knownAccount = createIsomorphicFn()
	.server(() => getAccount())
	.client(browserMemory.recall);
