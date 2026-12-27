import { type ModelConnection, PROVIDERS } from "./model-connections.ts";

export type ConnectionState = "Connected" | "Throttled" | "Unavailable" | "ReconnectNeeded";

export interface Pair {
	connectionId: string;
	model: string;
}

export const INCLUDED = "included";

export interface ModelAccess {
	connections: readonly ModelConnection[];
	included?: string;
}

type Offered = Pick<ModelAccess, "included"> & {
	connections: readonly Pick<ModelConnection, "id" | "models">[];
};

export function offersPair({ connections, included }: Offered, pair: Pair): boolean {
	if (pair.connectionId === INCLUDED) return pair.model === included;
	return connections.some(
		({ id, models }) => id === pair.connectionId && models.some((each) => each.id === pair.model),
	);
}

export function pairSource(access: ModelAccess, pair: Pair): string {
	const connection = access.connections.find((each) => each.id === pair.connectionId);
	if (connection) return connection.name;
	if (pair.connectionId === INCLUDED) return "Included";
	if (pair.connectionId === "opencode") return PROVIDERS.opencode.name;
	return "Disconnected";
}

export function pairLabel(access: ModelAccess, pair: Pair): string {
	return `${pair.model} · ${pairSource(access, pair)}`;
}

export function samePair(a: Pair | undefined, b: Pair | undefined): boolean {
	return a?.connectionId === b?.connectionId && a?.model === b?.model;
}

export function canMessage(access: ModelAccess): boolean {
	return Boolean(access.included) || access.connections.some(({ trouble }) => !trouble);
}

export type Interruption = "Throttled" | "Unavailable" | "ReconnectNeeded" | "Settled";

export type InterruptionAction =
	| { kind: "resume"; pair: Pair; primary: true }
	| { kind: "settings" | "check" | "reconnect"; primary: boolean };

export function interruptionActions(
	interruption: Interruption,
	turnPair: Pair,
	defaultPair: Pair | undefined,
): InterruptionAction[] {
	switch (interruption) {
		case "Throttled":
			return defaultPair && !samePair(turnPair, defaultPair)
				? [
						{ kind: "resume", pair: defaultPair, primary: true },
						{ kind: "settings", primary: false },
					]
				: [{ kind: "settings", primary: false }];
		case "Unavailable":
			return [{ kind: "check", primary: false }];
		case "ReconnectNeeded":
			return [{ kind: "reconnect", primary: true }];
		case "Settled":
			return [];
	}
}
