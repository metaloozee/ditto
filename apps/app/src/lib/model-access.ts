export type ConnectionState =
	| "Connected"
	| "Refreshing"
	| "Throttled"
	| "Unavailable"
	| "ReconnectNeeded";

export type ConnectionProvider = "opencode" | "chatgpt";

export interface Connection {
	id: string;
	provider: ConnectionProvider;
	state: ConnectionState;
	resetsAt?: Date;
	models: readonly string[];
}

export const OPENCODE_MODELS: readonly string[] = [
	"deepseek-v4.1-flash",
	"glm-5.3",
	"glm-5.3-flash",
	"gpt-6-luna",
];

export const CHATGPT_MODELS: readonly string[] = [
	"gpt-5.6-luna",
	"gpt-5.5",
	"gpt-5.4",
	"gpt-5.4-mini",
];

export const PROVIDER_NAMES: Record<ConnectionProvider, string> = {
	opencode: "OpenCode",
	chatgpt: "ChatGPT plan",
};

const CREDENTIAL: Record<ConnectionProvider, { issuer: string; noun: string }> = {
	opencode: { issuer: "OpenCode", noun: "key" },
	chatgpt: { issuer: "OpenAI", noun: "sign-in" },
};

export type StateTone = "success" | "busy" | "muted" | "destructive";
export type StateActionKind = "disconnect" | "check" | "reconnect";

export interface StateView {
	label: string;
	tone: StateTone;
	detail?: string;
	action?: { kind: StateActionKind; label: string; primary: boolean };
}

export function stateView(
	connection: Pick<Connection, "state" | "resetsAt"> & { provider?: ConnectionProvider },
	format: { locale?: string; timeZone?: string } = {},
): StateView {
	const { issuer, noun } = connection.provider
		? CREDENTIAL[connection.provider]
		: { issuer: "The model provider", noun: "credential" };
	switch (connection.state) {
		case "Connected":
			return {
				label: "Connected",
				tone: "success",
				action: { kind: "disconnect", label: "Disconnect", primary: false },
			};
		case "Refreshing":
			return { label: "Refreshing", tone: "busy" };
		case "Throttled":
			return {
				label: "Limit reached",
				tone: "muted",
				detail: connection.resetsAt
					? `Resets at ${connection.resetsAt.toLocaleTimeString(format.locale ?? "en-US", {
							hour: "numeric",
							minute: "2-digit",
							timeZone: format.timeZone,
						})}`
					: "Your bots carry on when it lifts.",
			};
		case "Unavailable":
			return {
				label: "Unavailable",
				tone: "muted",
				detail: `${issuer} isn’t responding. Ditto keeps checking.`,
				action: { kind: "check", label: "Check again", primary: false },
			};
		case "ReconnectNeeded":
			return {
				label: "Reconnect needed",
				tone: "destructive",
				detail: `${issuer} no longer accepts this ${noun}.`,
				action: { kind: "reconnect", label: "Reconnect", primary: true },
			};
	}
}

export interface Pair {
	connectionId: string;
	model: string;
}

export const INCLUDED = "included";

export interface ModelAccess {
	connections: readonly Connection[];
	included?: string;
}

type Offered = Pick<ModelAccess, "included"> & {
	connections: readonly Pick<Connection, "id" | "models">[];
};

export function offersPair({ connections, included }: Offered, pair: Pair): boolean {
	if (pair.connectionId === INCLUDED) return pair.model === included;
	return connections.some(
		({ id, models }) => id === pair.connectionId && models.includes(pair.model),
	);
}

export function isUsable(state: ConnectionState): boolean {
	return state === "Connected" || state === "Refreshing";
}

export interface PairGroup {
	key: string;
	label: string;
	status?: string;
	disabled: boolean;
	pairs: Pair[];
}

export function pairGroups(access: ModelAccess): PairGroup[] {
	const groups: PairGroup[] = access.connections.map((connection) => {
		const usable = isUsable(connection.state);
		return {
			key: connection.id,
			label: PROVIDER_NAMES[connection.provider],
			...(usable ? {} : { status: stateView(connection).label }),
			disabled: !usable,
			pairs: connection.models.map((model) => ({ connectionId: connection.id, model })),
		};
	});
	if (access.included) {
		groups.push({
			key: INCLUDED,
			label: "Included",
			disabled: false,
			pairs: [{ connectionId: INCLUDED, model: access.included }],
		});
	}
	return groups;
}

export function pairSource(access: ModelAccess, pair: Pair): string {
	const connection = access.connections.find((each) => each.id === pair.connectionId);
	if (connection) return PROVIDER_NAMES[connection.provider];
	if (pair.connectionId === INCLUDED) return "Included";
	if (pair.connectionId === "opencode" || pair.connectionId === "chatgpt") {
		return PROVIDER_NAMES[pair.connectionId];
	}
	return "Disconnected";
}

export function pairLabel(access: ModelAccess, pair: Pair): string {
	return `${pair.model} · ${pairSource(access, pair)}`;
}

export function samePair(a: Pair | undefined, b: Pair | undefined): boolean {
	return a?.connectionId === b?.connectionId && a?.model === b?.model;
}

export function canMessage(access: ModelAccess): boolean {
	return (
		Boolean(access.included) || access.connections.some((connection) => isUsable(connection.state))
	);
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
