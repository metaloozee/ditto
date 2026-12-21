import type { ToolRegistration } from "@earendil-works/pi-durable";
import { obj } from "@earendil-works/pi-schema";

import type { LoggedMessage, TranscriptMessage, Untrusted } from "../bot-rpc.ts";
import type { Deployment } from "../credentials-rpc.ts";
import type { Member } from "../workspace-rpc.ts";

/** Refuses a test-only call anywhere but the test stage, the same way every time. */
export function testStageOnly(env: { TEST_HOOKS?: string }, message = "Test stage only"): void {
	if (env.TEST_HOOKS !== "on") throw new Error(message);
}

/** A 1×1 PNG. */
const PIXEL =
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/**
 * Test stage only: a tool whose result carries a screenshot, as the desktop tools of a later
 * spec will. Nothing else puts an image in a conversation yet.
 */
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

/** What a task's bots and the Workspace tell each other, whose acknowledgement may be lost. */
export type LostAck = "assignment" | "proposal" | "result" | "thread";

export interface WorkspaceTestRpc {
	/** Test stage only: adds `member` to membership under its own ID. False when it can't be added. */
	addSpecialist(member: Member): Promise<boolean>;
	evict(): void;
	/**
	 * Test stage only: the next `count` tries to tell a bot about its site request, or to hand it
	 * a task, fail.
	 */
	failTellingBots(count: number): void;
	/**
	 * Test stage only: the next acknowledgement of each kind in `of` is lost after the message
	 * arrived. Answers the kinds still to be lost.
	 */
	loseAcks(of?: LostAck[]): LostAck[];
	/**
	 * Test stage only: from now on a task is looked after once it made no progress for `quietMs`,
	 * which must be a positive whole number: anything else throws.
	 */
	watchEvery(quietMs: number): Promise<void>;
	/** Test stage only: the next `count` updates of the D1 bot list fail. */
	failListing(count: number): void;
}

/** How many of a bot's next alarm writes, asks for a model, owner messages logged and turns begun fail. */
export interface BotFaults {
	alarms?: number;
	grants?: number;
	logs?: number;
	turns?: number;
}

export interface BotTestRpc {
	/** Test stage only: everything the object stores, exactly as stored. */
	stored(): Promise<Record<string, unknown>>;
	/** Test stage only: drops the live instance, as an eviction would. */
	evict(): void;
	/** Test stage only: stores `records` as they are, as an earlier version of the Bot would have. */
	writeStored(records: Record<string, unknown>): Promise<void>;
	/** Test stage only: carries stored records forward again, as a retried upgrade would. */
	upgrade(): Promise<void>;
	/** Test stage only: what the bot keeps of its conversation. */
	conversation(): Promise<KeptConversation>;
	/** Test stage only: the providers the object holds a credential for in memory now. */
	heldCredentials(): Promise<string[]>;
	/**
	 * Test stage only, until mail and bot-to-bot messages reach a bot: keeps a memory file it
	 * took in from `source`, as that would. False when the file can't be kept.
	 */
	keepMemoryFile(name: string, text: string, source: Untrusted): boolean;
	/** Test stage only: when the bot's idle tidy-up is due, in epoch milliseconds, or null. */
	idleDue(): number | null;
	/** Test stage only: makes the idle tidy-up due now, as if the hour had passed. False: none waits. */
	makeIdleDue(): Promise<boolean>;
	/** Test stage only: how many answered site requests wait for their turn to carry on. */
	carryOnsWaiting(): number;
	/** Test stage only: the bot's next calls of each kind fail, as many as `faults` says. */
	failNext(faults: BotFaults): void;
	/**
	 * Test stage only: holds the bot between hearing that a thread post still stands and committing
	 * to it, until `hold` is false. Answers whether it waits there now.
	 */
	holdThreadStart(hold?: boolean): boolean;
}

/**
 * Ditto's log of a bot's conversation, Pi's transcript as the model sees it, the tokens the
 * provider reported for each model reply in that transcript, in order, and how many images Pi
 * keeps across every entry, the summarized ones included.
 */
export interface KeptConversation {
	log: LoggedMessage[];
	transcript: TranscriptMessage[];
	usage: { input: number; output: number }[];
	images: number;
}

/** How many of an account's next alarm writes, and records of a fault or a wait, fail. */
export interface CredentialsFaults {
	alarms?: number;
	records?: number;
}

export interface CredentialsTestRpc {
	/** Test stage only: answers this account as if the stage were configured as `deployment`. */
	deployAs(deployment: Deployment): Promise<void>;
	/**
	 * Test stage only: the next ChatGPT rotation saves its replacement, then drops the live
	 * instance before answering anyone, as an eviction at that moment would.
	 */
	evictAfterRotation(): Promise<void>;
	/** Test stage only: everything the object stores, exactly as stored. */
	stored(): Promise<Record<string, unknown>>;
	/** Test stage only: offers this account the included model, or not, whatever the stage says. */
	offerIncluded(offered: boolean): Promise<void>;
	/** Test stage only: the object's next calls of each kind fail, as many as `faults` says. */
	failNext(faults: CredentialsFaults): void;
}
