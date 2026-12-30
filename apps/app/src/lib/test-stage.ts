import type { ToolRegistration } from "@earendil-works/pi-durable";
import { obj } from "@earendil-works/pi-schema";

import type { LoggedMessage, Schedule, TranscriptMessage, Untrusted } from "../bot-rpc.ts";
import type { Member } from "../workspace-rpc.ts";
import type { LimitScope } from "./spending.ts";

export function testStageOnly(env: { TEST_HOOKS?: string }, message = "Test stage only"): void {
	if (env.TEST_HOOKS !== "on") throw new Error(message);
}

const PIXEL =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

export const testScreenshot: ToolRegistration = {
	name: "test_screenshot",
	description: "Test stage only: returns a screenshot of the shared computer. Takes no arguments.",
	parameters: obj({}),
	replay: "safe",
	execute: async () => ({
		output: [
			{ type: "text", text: "The shared computer's screen." },
			{ type: "image", data: PIXEL, mimeType: "image/png" },
		],
	}),
};

export type LostAck =
	| "assignment"
	| "proposal"
	| "result"
	| "thread"
	| "reconnect"
	| "command"
	| "place"
	| "computer";

export interface WorkspaceTestRpc {
	addSpecialist(member: Member): Promise<boolean>;
	evict(): void;
	failTellingBots(count: number): void;
	loseAcks(of?: LostAck[]): LostAck[];
	watchEvery(quietMs: number): Promise<void>;
	failListing(count: number): void;
}

export interface BotFaults {
	alarms?: number;
	erases?: number;
	grants?: number;
	logs?: number;
	turns?: number;
	wakes?: number;
}

export type HoldPoint =
	| "thread-start"
	| "carry-on"
	| "grant"
	| "at-limit"
	| "finish"
	| "schedule-list"
	| "tell-wrote"
	| "tell-schedules";

export type ScheduleDue = { at?: string; alarmOnly?: boolean };

export interface BotTestRpc {
	stored(): Promise<Record<string, unknown>>;
	evict(): void;
	writeStored(records: Record<string, unknown>): Promise<void>;
	logStored(): Promise<void>;
	conversation(): Promise<KeptConversation>;
	heldCredentials(): Promise<string[]>;
	keepMemoryFile(name: string, text: string, source: Untrusted): boolean;
	idleDue(): number | null;
	makeIdleDue(): Promise<boolean>;
	carryOnsWaiting(): number;
	schedulesKept(): (Schedule & { alarm: number | null })[];
	makeScheduleDue(accountId: string, id: string, due?: ScheduleDue): Promise<boolean>;
	failNext(faults: BotFaults): void;
	pauseErase(ms: number): void;
	holdAt(point: HoldPoint, hold?: boolean): boolean;
}

export interface KeptConversation {
	log: LoggedMessage[];
	transcript: TranscriptMessage[];
	usage: { input: number; output: number }[];
	images: number;
}

export interface CredentialsFaults {
	alarms?: number;
	answers?: number;
	records?: number;
}

export type OfferedForTest = boolean | string[];

export interface CredentialsTestRpc {
	stored(): Promise<Record<string, unknown>>;
	writeStored(records: Record<string, unknown>): Promise<void>;
	offerIncluded(offered: OfferedForTest): Promise<void>;
	limitIncluded(scope: LimitScope, microDollars: number | null): Promise<void>;
	loseComposioKey(): Promise<void>;
	loseGitHubApp(): Promise<void>;
	makeAppCleanUpDue(): Promise<void>;
	evict(): void;
	failNext(faults: CredentialsFaults): void;
}
