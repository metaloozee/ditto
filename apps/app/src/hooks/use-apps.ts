import { useCallback, useEffect, useRef, useState } from "react";

import { readConnectedApps, readOfferedApps } from "#/lib/apps-api.ts";
import type { App, AppConnection, Catalogue, ConnectedApp } from "#/lib/apps.ts";

const offForEveryBot = (connected: ConnectedApp): AppConnection => ({
	...connected,
	bots: [],
	rules: [],
});

export function useApps(onRead: (known: readonly App[]) => void) {
	const [connections, setConnections] = useState<readonly AppConnection[]>([]);
	const [catalogue, setCatalogue] = useState<Catalogue>({ state: "loading" });
	const read = useRef(onRead);
	useEffect(() => {
		read.current = onRead;
	});

	const load = useCallback(async () => {
		setCatalogue({ state: "loading" });
		const offering = readOfferedApps();
		const connected = await readConnectedApps();
		if (connected) setConnections(connected.map(offForEveryBot));
		const offered = await offering;
		setCatalogue(connected && offered ? offered : { state: "unavailable" });
		read.current([
			...(connected ?? []).map(({ app }) => app),
			...(offered?.state === "ready" ? offered.apps : []),
		]);
	}, []);
	useEffect(() => {
		void load();
	}, [load]);

	return { connections, catalogue, reload: load };
}
