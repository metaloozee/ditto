import { useEffect, useState } from "react";

import { readConnectedApps, readUnrevokedApps } from "#/lib/apps-api.ts";

async function readTrouble(): Promise<string | undefined> {
	const [connected, unrevoked] = await Promise.all([readConnectedApps(), readUnrevokedApps()]);
	const expired = connected?.find((each) => each.expired);
	if (expired) return `${expired.app.name}: sign in again`;
	const [left] = unrevoked ?? [];
	return left && `${left.app.name}: check its access`;
}

export function useAppTrouble(changedWith: string): string | undefined {
	const [trouble, setTrouble] = useState<string>();
	useEffect(() => {
		let isStale = false;
		void readTrouble().then((found) => {
			if (!isStale) setTrouble(found);
		});
		return () => {
			isStale = true;
		};
	}, [changedWith]);
	return trouble;
}
