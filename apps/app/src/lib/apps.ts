import type { AnsweredVia, BotAppAccess } from "#/workspace-rpc.ts";

export interface App {
	id: string;
	name: string;
	what: string;
	about?: string;
	kind: string;
	logo: string;
	accessPage?: string;
	hasRepositories?: boolean;
	missingSetup?: string;
}

export type ShownApp = Pick<App, "id" | "name" | "logo">;

export interface AppRule {
	id: string;
	action: string;
}

export interface AppConnection {
	id: string;
	app: App;
	who?: string;
	expired?: boolean;
	bots: readonly string[];
	rules: readonly AppRule[];
}

export type ConnectedApp = Pick<AppConnection, "id" | "app" | "who">;

export type OfferedApps =
	| { state: "ready"; apps: readonly App[] }
	| { state: "unavailable" | "off" };

export type Catalogue = OfferedApps | { state: "loading" };

export const CONNECT_PROBLEMS = ["cancelled", "failed", "expired", "spent", "not-asked"] as const;

export type ConnectProblem = (typeof CONNECT_PROBLEMS)[number];

export const CONNECT_OUTCOMES = ["connected", ...CONNECT_PROBLEMS] as const;

export interface ConnectReturn {
	app?: string;
	outcome: (typeof CONNECT_OUTCOMES)[number];
	askedBy?: { bot: string; via: AnsweredVia };
}

export type Disconnected =
	| { revoked: true }
	| { revoked: false; why: "trying-again" | "not-possible" | "shared" };

export interface RepositoryChoice {
	chosen: readonly string[];
	available: readonly string[] | "loading" | "unavailable";
	isCut?: boolean;
}

export interface BotApp {
	connection: AppConnection;
	on: boolean;
	repositories?: RepositoryChoice;
}

export interface AppUse {
	app: ShownApp;
	who?: string;
	kind: "read" | "change";
	phase: "working" | "done" | "failed" | "earlier";
	steps: readonly string[];
	at: string;
	problem?: string;
}

export type FieldValue = string | number | boolean | readonly string[];

export type Field = readonly [name: string, value: FieldValue];

export type ChangeContent =
	| {
			kind: "email";
			to: string;
			cc?: string;
			bcc?: string;
			subject: string;
			body: string;
			others?: readonly Field[];
	  }
	| {
			kind: "record";
			place: string;
			object: string;
			body?: string;
			groups?: readonly { title: string; fields: readonly Field[] }[];
			empty?: readonly string[];
	  };

export interface AppChange {
	app: App;
	who?: string;
	action: string;
	effect: "change" | "unmarked" | "delete";
	content: ChangeContent;
}

export interface AppApproval {
	change: AppChange;
	status: "pending" | "used" | "declined" | "expired" | "withdrawn";
	always?: boolean;
}

export interface UncertainAppChange {
	change: AppChange;
	sentAt: string;
	risk: string;
	status: "waiting" | "once" | "declined" | "expired";
}

export interface ReconnectRequestState {
	app: App;
	who?: string;
	status: "waiting" | "reconnected" | "different" | "declined";
	signedInAs?: string;
}

export const withBots = (
	connected: readonly ConnectedApp[],
	access: readonly BotAppAccess[],
	bots: readonly { id: string; name: string }[],
): AppConnection[] =>
	connected.map((connection) => ({
		...connection,
		bots: bots
			.filter(({ id }) =>
				access.some((each) => each.on && each.bot === id && each.connection === connection.id),
			)
			.map(({ name }) => name),
		rules: [],
	}));

export const withAccess = (
	connected: readonly ConnectedApp[],
	access: readonly BotAppAccess[],
	bot: string,
): BotApp[] =>
	withBots(connected, access, []).map((connection) => {
		const own = access.find((each) => each.bot === bot && each.connection === connection.id);
		return {
			connection,
			on: own?.on ?? false,
			...(connection.app.hasRepositories && {
				repositories: { chosen: own?.repositories ?? [], available: "loading" },
			}),
		};
	});

export const accountName = ({ app, who }: { app: ShownApp; who?: string }) =>
	who ?? `${app.name} didn’t say which account this is`;

export const lowerFirst = (text: string) => `${text[0]?.toLowerCase() ?? ""}${text.slice(1)}`;

export const matchingApps = (apps: readonly App[], query: string) => {
	const needle = query.trim().toLowerCase();
	return apps.filter(({ name, what, about = "", kind }) =>
		`${name} ${what} ${about} ${kind}`.toLowerCase().includes(needle),
	);
};
