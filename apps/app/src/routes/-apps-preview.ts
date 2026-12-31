import { useState } from "react";

import type { TeamBot } from "#/components/workspace.tsx";
import type { AppConnection, RepositoryChoice } from "#/lib/apps.ts";

import { REPOSITORIES } from "./-apps-sample.ts";

export function usePreviewApps(
	start: readonly AppConnection[],
	team: readonly TeamBot[],
	hasPrivateCode = false,
) {
	const [connections, setConnections] = useState(start);
	const [chosen, setChosen] = useState<Readonly<Record<string, readonly string[]>>>({});
	const change = (id: string, next: (was: AppConnection) => AppConnection) =>
		setConnections((was) => was.map((each) => (each.id === id ? next(each) : each)));
	return {
		connections,
		setConnections,
		change,
		handlers: {
			team,
			repositoriesOf: (connection: string, bot: string): RepositoryChoice => ({
				chosen: chosen[`${connection} ${bot}`] ?? [],
				available: REPOSITORIES,
				hasPrivateCode,
			}),
			onName: async (id: string, name: string) => {
				change(id, (was) => {
					const { who: _, isNamedByOwner: __, ...unnamed } = was;
					return { ...unnamed, ...(name && { who: name, isNamedByOwner: true }) };
				});
				return undefined;
			},
			onSwitch: async (id: string, bot: string, on: boolean) => {
				const name = team.find((each) => each.id === bot)?.name ?? bot;
				change(id, (was) => ({
					...was,
					bots: [...was.bots.filter((each) => each !== name), ...(on ? [name] : [])],
				}));
				return undefined;
			},
			onRepository: async (
				id: string,
				bots: readonly string[],
				repository: string,
				on: boolean,
			) => {
				setChosen((was) => ({
					...was,
					...Object.fromEntries(
						bots.map((bot) => {
							const key = `${id} ${bot}`;
							const others = (was[key] ?? []).filter((each) => each !== repository);
							return [key, on ? [...others, repository] : others];
						}),
					),
				}));
				return undefined;
			},
			onReadRepositories: async () => {},
			onRemoveRule: async (id: string, rule: string) => {
				change(id, (was) => ({ ...was, rules: was.rules.filter((each) => each.id !== rule) }));
				return undefined;
			},
		},
	};
}
