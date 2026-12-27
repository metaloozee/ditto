export type ProviderKind = "openai" | "openrouter" | "opencode" | "custom";

export interface ConnectedModel {
	id: string;
	contextWindow: number;
}

export type ConnectionTrouble = "OutOfCredit" | "Throttled" | "Unavailable" | "ReconnectNeeded";

export interface ModelConnection {
	id: string;
	kind: ProviderKind;
	name: string;
	url: string;
	models: readonly ConnectedModel[];
	trouble?: ConnectionTrouble;
	resetsAt?: Date;
}

export const SUGGESTED_CONTEXT_WINDOW = 128_000;
export const SMALLEST_CONTEXT_WINDOW = 16_000;
export const LARGEST_CONTEXT_WINDOW = 100_000_000;

export const PROVIDERS: Record<ProviderKind, { name: string; line: string }> = {
	openai: { name: "OpenAI", line: "Your own key, billed by OpenAI." },
	openrouter: { name: "OpenRouter", line: "Models from many companies on one key." },
	opencode: { name: "OpenCode", line: "The models on your OpenCode account." },
	custom: {
		name: "Another provider",
		line: "Any address that speaks OpenAI’s chat completions.",
	},
};

export const PROVIDER_KINDS: readonly ProviderKind[] = [
	"openai",
	"openrouter",
	"opencode",
	"custom",
];

export interface ProviderAccess {
	kind: ProviderKind;
	url: string;
	key: string;
}

export interface KeyAnswer {
	listed: readonly string[] | "none";
	accepted: boolean;
}

export interface NewConnection extends ProviderAccess {
	models: readonly ConnectedModel[];
}

export interface ConnectionEdit {
	name: string;
	url: string;
	key?: string;
	models: readonly ConnectedModel[];
}

export function providerName(kind: ProviderKind, url: string): string {
	if (kind !== "custom") return PROVIDERS[kind].name;
	return (URL.canParse(url) && new URL(url).host) || "This provider";
}

export type ConnectField = "url" | "key" | "model";

export type ConnectFailure =
	| "AddressRefused"
	| "AddressSilent"
	| "Unavailable"
	| "KeyRefused"
	| "OutOfCredit"
	| "ModelUnknown"
	| "ModelWithoutTools";

export function connectFailure(
	failure: ConnectFailure,
	name: string,
	{ addressShown, keyShown = true }: { addressShown: boolean; keyShown?: boolean },
): { field: ConnectField; text: string } {
	const notResponding = {
		field: addressShown ? "url" : keyShown ? "key" : "model",
		text: `${name} isn’t responding. Try again in a moment.`,
	} as const;
	switch (failure) {
		case "AddressRefused":
			return {
				field: "url",
				text: "Use a public https address, without a username or an IP address.",
			};
		case "AddressSilent":
			return addressShown
				? { field: "url", text: "Nothing answered at this address." }
				: notResponding;
		case "Unavailable":
			return notResponding;
		case "KeyRefused":
			return { field: "key", text: `${name} didn’t accept this key.` };
		case "OutOfCredit":
			return {
				field: "model",
				text: `Your account is out of credit. Add some at ${name}, then try again.`,
			};
		case "ModelUnknown":
			return { field: "model", text: `${name} doesn’t offer this model to your key.` };
		case "ModelWithoutTools":
			return {
				field: "model",
				text: "This model can’t use tools, and bots need them. Pick another.",
			};
	}
}

export interface TroubleView {
	label?: string;
	detail: string;
	fix?: { kind: "check" | "reconnect"; label: string };
}

export function troubleView({
	name,
	trouble,
	resetsAt,
}: Pick<ModelConnection, "name" | "resetsAt"> & { trouble: ConnectionTrouble }): TroubleView {
	switch (trouble) {
		case "OutOfCredit":
			return {
				label: "Out of credit",
				detail: `Add credit at ${name}. Your key still works, and paused replies carry on.`,
				fix: { kind: "check", label: "Check again" },
			};
		case "Throttled":
			return {
				label: "Limit reached",
				detail: resetsAt
					? `Resets at ${resetsAt.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}`
					: "Your bots carry on when it lifts.",
			};
		case "Unavailable":
			return {
				detail: `${name} isn’t responding. Ditto keeps checking.`,
				fix: { kind: "check", label: "Check again" },
			};
		case "ReconnectNeeded":
			return {
				detail: `${name} no longer accepts this key.`,
				fix: { kind: "reconnect", label: "Reconnect" },
			};
	}
}

export function readTokens(text: string): number | undefined {
	const [, amount = "", unit] = /^\s*([\d.,\s]+?)\s*([km])?\s*$/i.exec(text) ?? [];
	const tokens = unit
		? Math.round(Number(amount.replace(",", ".")) * (unit.toLowerCase() === "k" ? 1e3 : 1e6))
		: Number(amount.replace(/\D/g, ""));
	return tokens > 0 ? tokens : undefined;
}

export interface IncludedModel {
	id: string;
	name: string;
	unavailable?: boolean;
}

export interface IncludedMonth {
	models: readonly IncludedModel[];
	used: number;
	limit?: number;
	reached?: "account" | "deployment";
	resetsAt: Date;
}

const nextMonth = (now: Date) => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1));

export const unlimitedMonth = (model: string): IncludedMonth => ({
	models: [{ id: model, name: model }],
	used: 0,
	resetsAt: nextMonth(new Date()),
});

const MICRO_DOLLARS_PER_CENT = 10_000;

export const dollars = (microDollars: number) =>
	(Math.floor(microDollars / MICRO_DOLLARS_PER_CENT) / 100).toLocaleString("en-US", {
		style: "currency",
		currency: "USD",
	});

export const resetDay = (resetsAt: Date) =>
	resetsAt.toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "UTC" });

export const isDown = ({ models }: IncludedMonth) => models.every((each) => each.unavailable);

export const nameList = (names: readonly string[]) =>
	names.length <= 3
		? names.join(", ")
		: `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
