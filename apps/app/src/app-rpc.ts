import type { ShownApp } from "./lib/apps.ts";
import type { UnsendableMail } from "./lib/outgoing-mail.ts";
import type {
	ActionSchema,
	AppAction,
	AppCallRefusal,
	ReadPart,
	ReconnectRequest,
} from "./workspace-rpc.ts";

export interface CatalogueAction extends AppAction {
	name: string;
	description: string;
	tags: readonly string[];
	needs?: readonly (readonly string[])[];
	app: string;
}

export type AppFault =
	| "not-connected"
	| "not-set-up"
	| "no-such-action"
	| "not-found"
	| "no-permission"
	| "access-lost"
	| "bad-arguments"
	| "too-large"
	| "limited"
	| "unavailable"
	| "used-up"
	| "stale-session"
	| "unclassified";

export interface AppFailure {
	failed: AppFault;
	waitMs?: number;
	detail?: string;
}

export interface UsableApp {
	handle: string;
	connection: string;
	app: ShownApp;
	who?: string;
	repositories?: string[];
}

export interface FoundActions {
	actions: {
		slug: string;
		description: string;
		reads: boolean;
		parameters: ActionSchema;
	}[];
	repositories?: string[];
}

export interface AppOrder {
	app: string;
	action: string;
	args: Record<string, unknown>;
	from?: number;
}

export type MailRefusal = "withheld" | "other-mailbox" | UnsendableMail;

export type AppRefusal =
	| { refused: AppCallRefusal | "cancelled" | "no-such-app" | "too-long" | MailRefusal }
	| (AppFailure & { tries?: number; ends?: true; reconnect?: ReconnectRequest });

export type AppRead =
	| { part: ReadPart; repository?: string }
	| { nothing: true; repository?: string }
	| { repositories: string[] };

export interface EarlierResult extends Pick<UsableApp, "connection" | "app" | "who"> {
	id: string;
	action: string;
	repository?: string;
	at: string;
}

export type AppSource = Pick<EarlierResult, "connection" | "repository">;

export type ChangeAnswer = { changed: string | null } | { refused: AppFailure } | { lost: true };

export interface BotApps {
	bot: string;
	apps: (Pick<UsableApp, "app" | "who"> & { repositories?: string[] })[];
}

export type MissingApp =
	| { missing: ShownApp; accounts: number; holders: string[]; setup?: string }
	| { switchedOn: ShownApp }
	| { unknown: "not-offered" | "unavailable" | "off" };

export interface AppCallRecord {
	at: string;
	bot: string;
	app: string;
	connection: string;
	action: string;
	outcome: "sent" | "answered" | "discarded" | "lost" | AppFault;
	endedAt?: string;
}
