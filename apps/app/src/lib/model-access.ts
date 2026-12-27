import {
	type IncludedModel,
	type IncludedMonth,
	type ModelConnection,
	PROVIDERS,
} from "./model-connections.ts";

export type ConnectionState = "Connected" | "Throttled" | "Unavailable" | "ReconnectNeeded";

export interface Pair {
	connectionId: string;
	model: string;
	name?: string;
}

export const INCLUDED = "included";

export const WORKERS_AI_MODEL = {
	id: "@cf/deepseek-ai/deepseek-v4.1-flash-1017",
	name: "DeepSeek V4.1 Flash",
	contextWindow: 1_048_576,
	maxTokens: 32_768,
	prices: { input: 0.3, cachedInput: 0.006, output: 1.2 },
};

export interface ModelAccess {
	connections: readonly ModelConnection[];
	included?: IncludedMonth;
}

interface Offered {
	connections: readonly Pick<ModelConnection, "id" | "models">[];
	included?: { models: readonly IncludedModel[] };
}

const wasStoredByName = ({ connectionId, model }: Pair) =>
	connectionId === INCLUDED && model === WORKERS_AI_MODEL.name;

export function withModelId(pair: Pair): Pair {
	if (!wasStoredByName(pair)) return pair;
	const { id, name } = WORKERS_AI_MODEL;
	return { connectionId: INCLUDED, model: id, name };
}

export function offeredPair({ connections, included }: Offered, asked: Pair): Pair | undefined {
	const { connectionId, model } = withModelId(asked);
	if (connectionId === INCLUDED) {
		const name = included?.models.find((each) => each.id === model)?.name;
		return name === undefined ? undefined : { connectionId, model, name };
	}
	const connection = connections.find((each) => each.id === connectionId);
	return connection?.models.some((each) => each.id === model) ? { connectionId, model } : undefined;
}

export const offersPair = (offered: Offered, pair: Pair) =>
	offeredPair(offered, pair) !== undefined;

export function ownPair(access: ModelAccess, chosen: Pair | undefined): Pair | undefined {
	if (chosen && chosen.connectionId !== INCLUDED && offersPair(access, chosen)) return chosen;
	const usable = access.connections.find(({ trouble, models }) => !trouble && models.length > 0);
	const [first] = usable?.models ?? [];
	return usable && first && { connectionId: usable.id, model: first.id };
}

export function pairSource(access: ModelAccess, pair: Pair): string {
	const connection = access.connections.find((each) => each.id === pair.connectionId);
	if (connection) return connection.name;
	if (pair.connectionId === INCLUDED) return "Included";
	if (pair.connectionId === "opencode") return PROVIDERS.opencode.name;
	return "Disconnected";
}

export function pairLabel(access: ModelAccess, pair: Pair): string {
	return `${pairModel(access, pair)} · ${pairSource(access, pair)}`;
}

export const pairModel = (access: Offered, pair: Pair): string =>
	offeredPair(access, pair)?.name ?? pair.name ?? pair.model;

export function samePair(a: Pair | undefined, b: Pair | undefined): boolean {
	if (!a || !b) return a === b;
	return a.connectionId === b.connectionId && withModelId(a).model === withModelId(b).model;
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
