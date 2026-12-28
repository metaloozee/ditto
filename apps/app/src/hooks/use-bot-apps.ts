import { useCallback, useEffect, useRef, useState } from "react";

import {
	chooseRepository,
	readAppAccess,
	readAvailableRepositories,
	readConnectedApps,
	readPrivateCode,
	switchApp,
} from "#/lib/apps-api.ts";
import { withAccess, type BotApp, type RepositoryChoice } from "#/lib/apps.ts";

export type BotAppsRead =
	| { state: "loading" }
	| { state: "unavailable" }
	| { state: "ready"; apps: readonly BotApp[] };

const withChosen = (choice: RepositoryChoice, name: string, on: boolean): RepositoryChoice => {
	const others = choice.chosen.filter((each) => each !== name);
	return { ...choice, chosen: on ? [...others, name] : others };
};

export function useBotApps(workspaceId: string, bot: string) {
	const [read, setRead] = useState<BotAppsRead>({ state: "loading" });
	const sending = useRef<Promise<unknown>>(Promise.resolve());

	const edit = useCallback((connection: string, change: (app: BotApp) => BotApp) => {
		setRead((was) =>
			was.state === "ready"
				? {
						...was,
						apps: was.apps.map((app) => (app.connection.id === connection ? change(app) : app)),
					}
				: was,
		);
	}, []);

	const editChoice = useCallback(
		(connection: string, change: (choice: RepositoryChoice) => RepositoryChoice) =>
			edit(connection, (app) =>
				app.repositories ? { ...app, repositories: change(app.repositories) } : app,
			),
		[edit],
	);

	const loadRepositories = useCallback(
		async (connection: string) => {
			editChoice(connection, (was) => ({ ...was, available: "loading" }));
			const listed = await readAvailableRepositories(workspaceId, connection, bot);
			editChoice(connection, ({ chosen, hasPrivateCode }) =>
				listed
					? {
							hasPrivateCode,
							chosen: chosen.filter((name) => !listed.replaced.includes(name)),
							available: listed.available,
							isCut: listed.isCut,
						}
					: { hasPrivateCode, chosen, available: "unavailable" },
			);
		},
		[workspaceId, bot, editChoice],
	);

	const load = useCallback(async () => {
		const [connected, access, code] = await Promise.all([
			readConnectedApps(),
			readAppAccess(workspaceId),
			readPrivateCode(),
		]);
		if (!connected || !access) return setRead({ state: "unavailable" });
		const apps = withAccess(connected, access, bot, code?.state === "added");
		setRead({ state: "ready", apps });
		for (const { on, repositories, connection } of apps) {
			if (on && repositories) void loadRepositories(connection.id);
		}
	}, [workspaceId, bot, loadRepositories]);
	useEffect(() => {
		void load();
	}, [load]);

	const inOrder = async (send: () => Promise<string | undefined>) => {
		const answer = sending.current.then(send);
		sending.current = answer;
		const refused = await answer;
		if (refused) await load();
		return refused;
	};

	return {
		read,
		reload: () => {
			setRead({ state: "loading" });
			void load();
		},
		reloadRepositories: (connection: string) => void loadRepositories(connection),
		onSwitch: async (connection: string, on: boolean) => {
			edit(connection, (app) => ({ ...app, on }));
			const refused = await inOrder(() => switchApp(workspaceId, connection, bot, on));
			if (on && !refused) void loadRepositories(connection);
			return refused;
		},
		onRepository: (connection: string, name: string, on: boolean) => {
			editChoice(connection, (choice) => withChosen(choice, name, on));
			return inOrder(() => chooseRepository(workspaceId, connection, bot, name, on));
		},
	};
}
