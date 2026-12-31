import * as z from "zod/mini";

import type { AppOrder, EarlierResult } from "#/app-rpc.ts";
import type {
	ActionRule,
	AnsweredVia,
	BotAppAccess,
	ChangeEffect,
	JsonText,
	TooLate,
} from "#/workspace-rpc.ts";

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
	hasUnconfirmedAccess?: boolean;
}

export type ShownApp = Pick<App, "id" | "name" | "logo">;

export const shownAppSchema: z.ZodMiniType<ShownApp> = z.object({
	id: z.string(),
	name: z.string(),
	logo: z.string(),
});

export function nameOfAction(slug: string): string {
	const words = slug.split("_").slice(1).join(" ").toLowerCase();
	return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

const INITIALISMS = /\b(ai|api|crm|erp|hr|seo|sms|url)\b/g;

export function nameOfKind(category: string): string {
	const name = category
		.replace(INITIALISMS, (word) => word.toUpperCase())
		.replaceAll(" & ", " and ");
	return `${name.charAt(0).toUpperCase()}${name.slice(1)}`;
}

const ITS_VERB = /^(is (an? |the )?|provides |offers )/;
const ASIDE =
	/,? (that|which|featuring|offering|designed) |, (an?|the|with|providing|allowing|enabling|including|known) /;

export function inShort(name: string, description: string): string {
	const [sentence = ""] = description.split(/\.(?:\s|$)/);
	const said = sentence.startsWith(`${name} `)
		? sentence.slice(name.length + 1).replace(ITS_VERB, "")
		: sentence;
	const short = (said.split(ASIDE)[0] || name).replaceAll(/(\w)'(?=\w)/g, "$1’");
	return `${short.charAt(0).toUpperCase()}${short.slice(1)}`;
}

export const argumentsOf = (text: JsonText): Record<string, unknown> =>
	z.record(z.string(), z.unknown()).parse(JSON.parse(text));

export const whatWasDone = ({ action, repository }: Pick<EarlierResult, "action" | "repository">) =>
	repository ? `${nameOfAction(action)}, in ${repository}` : nameOfAction(action);

export function repositoryIn({ owner, repo }: AppOrder["args"]): { repository?: string } {
	const isInRepository = typeof owner === "string" && typeof repo === "string";
	return isInRepository ? { repository: `${owner}/${repo}` } : {};
}

export const stepOf = ({ action, args }: Pick<AppOrder, "action" | "args">) =>
	whatWasDone({ action, ...repositoryIn(args) });

export interface AppRule {
	id: string;
	action: string;
	effect: ActionRule["effect"];
}

export interface AppConnection {
	id: string;
	app: App;
	who?: string;
	isNamedByOwner?: boolean;
	expired?: boolean;
	connectedAt: string;
	bots: readonly string[];
	rules: readonly AppRule[];
}

export type ConnectedApp = Omit<AppConnection, "bots" | "rules">;

export type OfferedApps =
	| { state: "ready"; apps: readonly App[] }
	| { state: "unavailable" | "off" };

export type Catalogue = OfferedApps | { state: "loading" };

export const CONNECT_PROBLEMS = [
	"cancelled",
	"failed",
	"expired",
	"spent",
	"not-asked",
	"already-connected",
] as const;

export type ConnectProblem = (typeof CONNECT_PROBLEMS)[number];

export const CONNECT_OUTCOMES = ["connected", ...CONNECT_PROBLEMS] as const;

export interface ConnectReturn {
	app?: string;
	outcome: (typeof CONNECT_OUTCOMES)[number];
	connection?: string;
	askedBy?: { bot: string; via: AnsweredVia; workThread?: string };
}

export const whyUnrevokedSchema = z.enum(["trying-again", "not-possible", "shared"]);

export type WhyUnrevoked = z.infer<typeof whyUnrevokedSchema>;

export type Disconnected = { revoked: true } | { revoked: false; why: WhyUnrevoked };

export type UnrevokedApp = Pick<AppConnection, "id" | "app" | "who"> & {
	why: WhyUnrevoked;
};

export const CODE_PROBLEMS = ["cancelled", "failed", "requested", "other-account"] as const;

export type CodeProblem = (typeof CODE_PROBLEMS)[number];

export const CODE_RETURNS = ["added", ...CODE_PROBLEMS] as const;

export type CodeReturn = (typeof CODE_RETURNS)[number];

export type PrivateCode =
	| { state: "absent"; problem?: CodeProblem | "removed" }
	| { state: "added"; repositories: number; problem?: CodeProblem }
	| { state: "not-set-up" };

export interface RepositoryChoice {
	chosen: readonly string[];
	available: readonly string[] | "loading" | "unavailable";
	isCut?: boolean;
	hasPrivateCode?: boolean;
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
			empty?: readonly string[];
			emptyDefaults?: readonly string[];
			mayAddMore?: true;
	  }
	| {
			kind: "record";
			place: string;
			object?: string;
			body?: string;
			groups?: readonly { title: string; fields: readonly Field[] }[];
			empty?: readonly string[];
			emptyDefaults?: readonly string[];
			mayAddMore?: true;
	  };

export interface AppChange {
	app: ShownApp;
	who?: string;
	action: string;
	effect: ChangeEffect;
	content: ChangeContent;
}

export interface AppApproval {
	change: AppChange;
	status: "pending" | "approved" | "used" | "declined" | "expired" | "withdrawn";
	tooLate?: TooLate;
	always?: boolean;
}

export interface UncertainAppChange {
	change: AppChange;
	sentAt: string;
	risk: string;
	status: "waiting" | "once" | "declined" | "expired" | TooLate;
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
	rules: readonly ActionRule[] = [],
): AppConnection[] =>
	connected.map((connection) => ({
		...connection,
		bots: bots
			.filter(({ id }) =>
				access.some((each) => each.on && each.bot === id && each.connection === connection.id),
			)
			.map(({ name }) => name),
		rules: rules.flatMap((rule) =>
			rule.kind === "app" && rule.connection === connection.id
				? [{ id: rule.id, action: nameOfAction(rule.action), effect: rule.effect }]
				: [],
		),
	}));

export const withAccess = (
	connected: readonly ConnectedApp[],
	access: readonly BotAppAccess[],
	bot: string,
	hasPrivateCode = false,
): BotApp[] =>
	withBots(connected, access, []).map((connection) => {
		const own = access.find((each) => each.bot === bot && each.connection === connection.id);
		return {
			connection,
			on: own?.on ?? false,
			...(connection.app.hasRepositories && {
				repositories: {
					chosen: own?.repositories ?? [],
					available: "loading",
					...(hasPrivateCode && connection.app.id === "github" && { hasPrivateCode }),
				},
			}),
		};
	});

export const labelOf = ({ app, who }: { app: Pick<ShownApp, "name">; who?: string }) =>
	who ? `${app.name} (${who})` : app.name;

export const accountName = ({ app, who }: { app: ShownApp; who?: string }) =>
	who ?? `${app.name} didn’t say which account this is`;

export const lowerFirst = (text: string) => `${text[0]?.toLowerCase() ?? ""}${text.slice(1)}`;

export const matchingApps = (apps: readonly App[], query: string) => {
	const needle = query.trim().toLowerCase();
	return apps.filter(({ name, what, about = "", kind }) =>
		`${name} ${what} ${about} ${kind}`.toLowerCase().includes(needle),
	);
};
