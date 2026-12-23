import { useCallback, useEffect, useRef, useState } from "react";

import {
	disconnectApp,
	readAppAccess,
	readConnectedApps,
	readOfferedApps,
} from "#/lib/apps-api.ts";
import { withBots, type App, type Catalogue, type ConnectedApp } from "#/lib/apps.ts";
import type { BotAppAccess, Member } from "#/workspace-rpc.ts";

interface Connected {
	apps: readonly ConnectedApp[];
	access: readonly BotAppAccess[];
}

export function useApps(
	workspaceId: string,
	bots: readonly Pick<Member, "id" | "name">[],
	onRead: (known: readonly App[]) => void,
) {
	const [connected, setConnected] = useState<Connected>({ apps: [], access: [] });
	const [catalogue, setCatalogue] = useState<Catalogue>({ state: "loading" });
	const read = useRef(onRead);
	useEffect(() => {
		read.current = onRead;
	});

	const load = useCallback(async () => {
		setCatalogue({ state: "loading" });
		const offering = readOfferedApps();
		const [apps, access] = await Promise.all([readConnectedApps(), readAppAccess(workspaceId)]);
		const known = apps && access;
		if (known) setConnected({ apps, access });
		const offered = await offering;
		setCatalogue(known && offered ? offered : { state: "unavailable" });
		read.current([
			...(known ? apps : []).map(({ app }) => app),
			...(offered?.state === "ready" ? offered.apps : []),
		]);
	}, [workspaceId]);
	useEffect(() => {
		void load();
	}, [load]);

	const disconnect = async (connection: string) => {
		const ended = await disconnectApp(connection);
		if ("refused" in ended) {
			void load();
		} else {
			setConnected((was) => ({ ...was, apps: was.apps.filter(({ id }) => id !== connection) }));
		}
		return ended;
	};

	return {
		connections: withBots(connected.apps, connected.access, bots),
		catalogue,
		reload: load,
		disconnect,
	};
}
