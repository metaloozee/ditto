import { createIsomorphicFn } from "@tanstack/react-start";

import type { Account } from "#/components/account.tsx";
import { getAccount } from "#/lib/account.ts";

export function accountMemory(read: () => Promise<Account | null>) {
	let known: Account | undefined;
	let turn = 0;
	let changed = () => {};
	let rendered = (): Account | undefined => undefined;

	const takeRendered = () => {
		const account = rendered();
		rendered = () => undefined;
		return account;
	};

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
			const shown = known ?? takeRendered();
			if (!shown) return readAnew();
			known = shown;
			void checkBehind(shown);
			return shown;
		},
		forget: () => {
			turn += 1;
			known = undefined;
			rendered = () => undefined;
		},
		follow: (page: { rendered: () => Account | undefined; changed: () => void }) => {
			rendered = page.rendered;
			changed = page.changed;
		},
	};
}

const browserMemory = accountMemory(() => getAccount());

export const forgetAccount = browserMemory.forget;

export const followAccount = createIsomorphicFn().client(browserMemory.follow);

export const knownAccount = createIsomorphicFn()
	.server(() => getAccount())
	.client(browserMemory.recall);
