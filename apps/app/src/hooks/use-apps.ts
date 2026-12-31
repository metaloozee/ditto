import { useCallback, useEffect, useRef, useState } from "react";

import { actionRules, removeActionRule } from "#/lib/action-rules-api.ts";
import {
	chooseRepository,
	disconnectApp,
	nameApp,
	readAppAccess,
	readAvailableRepositories,
	readConnectedApps,
	readOfferedApps,
	readPrivateCode,
	readUnrevokedApps,
	sawUnrevoked,
	switchApp,
} from "#/lib/apps-api.ts";
import {
	withBots,
	type App,
	type Catalogue,
	type ConnectedApp,
	type PrivateCode,
	type RepositoryChoice,
	type UnrevokedApp,
	type WhyUnrevoked,
} from "#/lib/apps.ts";
import type { ActionRule, BotAppAccess, Member } from "#/workspace-rpc.ts";

interface Connected {
	apps: readonly ConnectedApp[];
	access: readonly BotAppAccess[];
	rules: readonly ActionRule[];
}

type Listing = Pick<RepositoryChoice, "available" | "isCut">;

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
	const [listings, setListings] = useState<Readonly<Record<string, Listing>>>({});
	const sending = useRef<Promise<unknown>>(Promise.resolve());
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

	const name = async (connection: string, given: string) => {
		const refused = await nameApp(connection, given);
		if (refused) return refused;
		setConnected((was) => ({
			...was,
			apps: was.apps.map((each) => {
				if (each.id !== connection) return each;
				const { who: _, isNamedByOwner: __, ...unnamed } = each;
				return { ...unnamed, ...(given && { who: given, isNamedByOwner: true }) };
			}),
		}));
		return undefined;
	};

	const editAccess = (
		connection: string,
		changed: readonly string[],
		change: (was: BotAppAccess) => BotAppAccess,
	) =>
		setConnected((was) => {
			const isChanged = (each: BotAppAccess) =>
				each.connection === connection && changed.includes(each.bot);
			return {
				...was,
				access: [
					...was.access.filter((each) => !isChanged(each)),
					...changed.map((bot) =>
						change(
							was.access.find((each) => isChanged(each) && each.bot === bot) ?? {
								bot,
								connection,
								on: false,
							},
						),
					),
				],
			};
		});

	const orReadAgain = async (refused: string | undefined) => {
		const access = refused && (await readAppAccess(workspaceId));
		if (access) setConnected((was) => ({ ...was, access }));
		return refused;
	};

	const switchBot = async (connection: string, bot: string, on: boolean) => {
		const refused = await switchApp(workspaceId, connection, bot, on);
		if (!refused) editAccess(connection, [bot], (was) => ({ ...was, on }));
		return orReadAgain(refused);
	};

	const chooseFor = async (
		connection: string,
		chosenFor: readonly string[],
		repository: string,
		on: boolean,
	) => {
		editAccess(connection, chosenFor, ({ repositories = [], ...was }) => {
			const others = repositories.filter((each) => each !== repository);
			return { ...was, repositories: on ? [...others, repository] : others };
		});
		const answer = sending.current.then(() =>
			Promise.all(
				chosenFor.map((bot) => chooseRepository(workspaceId, connection, bot, repository, on)),
			),
		);
		sending.current = answer;
		return orReadAgain((await answer).find((refused) => refused !== undefined));
	};

	const readRepositories = async (connection: string, chosenFor: readonly string[]) => {
		const [first, ...others] = chosenFor;
		if (!first) return;
		const list = (listing: Listing) => setListings((was) => ({ ...was, [connection]: listing }));
		list({ available: "loading" });
		const listed = await readAvailableRepositories(workspaceId, connection, first);
		if (!listed) return list({ available: "unavailable" });
		const { available, isCut, replaced } = listed;
		if (replaced.length > 0) {
			await Promise.all(
				others.map((bot) => readAvailableRepositories(workspaceId, connection, bot)),
			);
			editAccess(connection, chosenFor, ({ repositories = [], ...was }) => ({
				...was,
				repositories: repositories.filter((each) => !replaced.includes(each)),
			}));
		}
		list({ available, isCut });
	};

	const repositoriesOf = (connection: string, bot: string): RepositoryChoice => ({
		...(listings[connection] ?? { available: "loading" }),
		chosen:
			connected.access.find((each) => each.connection === connection && each.bot === bot)
				?.repositories ?? [],
		hasPrivateCode: privateCode?.state === "added",
	});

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
		name,
		switchBot,
		chooseRepository: chooseFor,
		readRepositories,
		repositoriesOf,
		removeRule,
		seenUnrevoked,
	};
}
