import { useCallback, useEffect, useRef, useState } from "react";

import { actionRules, removeActionRule } from "#/lib/action-rules-api.ts";
import {
	disconnectApp,
	readAppAccess,
	readConnectedApps,
	readOfferedApps,
	readPrivateCode,
	readUnrevokedApps,
	sawUnrevoked,
} from "#/lib/apps-api.ts";
import {
	withBots,
	type App,
	type Catalogue,
	type ConnectedApp,
	type PrivateCode,
	type UnrevokedApp,
	type WhyUnrevoked,
} from "#/lib/apps.ts";
import type { ActionRule, BotAppAccess, Member } from "#/workspace-rpc.ts";

interface Connected {
	apps: readonly ConnectedApp[];
	access: readonly BotAppAccess[];
	rules: readonly ActionRule[];
}

export function useApps(
	workspaceId: string,
	bots: readonly Pick<Member, "id" | "name">[],
	onRead: (known: readonly App[]) => void,
) {
	const [connected, setConnected] = useState<Connected>({
		apps: [],
		access: [],
		rules: [],
	});
	const [unrevoked, setUnrevoked] = useState<readonly UnrevokedApp[]>([]);
	const [privateCode, setPrivateCode] = useState<PrivateCode>();
	const [catalogue, setCatalogue] = useState<Catalogue>({ state: "loading" });
	const read = useRef(onRead);
	useEffect(() => {
		read.current = onRead;
	});

	const load = useCallback(async () => {
		setCatalogue({ state: "loading" });
		const offering = readOfferedApps();
		const [apps, access, rules, left, code] = await Promise.all([
			readConnectedApps(),
			readAppAccess(workspaceId),
			actionRules(workspaceId),
			readUnrevokedApps(),
			readPrivateCode(),
		]);
		if (left) setUnrevoked(left);
		if (code) setPrivateCode(code);
		const known = apps && access && rules;
		if (known) setConnected({ apps, access, rules });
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
			const code = await readPrivateCode();
			if (code) setPrivateCode(code);
		}
		return ended;
	};

	const seenUnrevoked = async (id: string, why: WhyUnrevoked) => {
		const refused = await sawUnrevoked(id, why);
		if (refused) return refused;
		setUnrevoked((was) => was.filter((each) => each.id !== id));
		return undefined;
	};

	const removeRule = async (_connection: string, rule: string) => {
		const refused = await removeActionRule(workspaceId, rule);
		if (refused) return refused;
		setConnected((was) => ({ ...was, rules: was.rules.filter(({ id }) => id !== rule) }));
		return undefined;
	};

	return {
		connections: withBots(connected.apps, connected.access, bots, connected.rules),
		catalogue,
		privateCode,
		unrevoked,
		reload: load,
		disconnect,
		removeRule,
		seenUnrevoked,
	};
}
