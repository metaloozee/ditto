// The Workspace object's RPC surface, kept free of Worker imports so the browser-side
// program can type its binding without loading the class.

import type { WorkspaceTestRpc } from "./lib/test-stage.ts";

export interface ChiefOfStaff {
	id: string;
	name: "Ditto";
}

export type OpenedWorkspace =
	| {
			workspaceId: string;
			chiefOfStaff: ChiefOfStaff;
			computer: "stopped" | "running";
	  }
	| { refused: "not the owner" };

/** What the shared computer's filter is told to enforce. */
export interface ComputerPolicy {
	workspaceId: string;
	/**
	 * The approved exact hosts and the chosen site sets' hosts; every other host is denied unless
	 * `everySite` is on.
	 */
	hosts: string[];
	/** The owner allowed every site (ADR-0014). `hosts` stays, so a list can come back. */
	everySite: boolean;
}

/** Why private sessions (restored logins, a signed-in computer) are unavailable. */
export type PrivateSessionsRefusal =
	/** No instance runs. */
	| "stopped"
	/** The instance runs, but no isolation check is recorded for this start yet. */
	| "unchecked"
	/** The instance did not report its isolation. */
	| "report-missing"
	/** The instance's isolation report could not be read. */
	| "report-unreadable"
	/** The instance runs under another workspace ID or sites than it was last sent. */
	| "policy-mismatch"
	/** Something besides the filter has a route out. */
	| "fence-absent"
	/** The approved sites changed, and the instance has not confirmed them yet. */
	| "list-changed";

export interface PrivateSessionsRefused {
	available: false;
	reason: PrivateSessionsRefusal;
	detail: string;
}

/**
 * Available while every site is allowed: the fence holds, but ADR-0004's restriction doesn't, so
 * any page the computer opens can act on the owner's signed-in accounts (ADR-0014).
 */
export interface PrivateSessionsWithEverySite {
	available: true;
	reason: "every-site";
	detail: string;
}

export type PrivateSessions =
	| { available: true }
	| PrivateSessionsWithEverySite
	| PrivateSessionsRefused;

/** The instance's answer at `/isolation` or to a new policy, or null when none came. */
export type IsolationReport = { status: number; body: string } | null;

/**
 * What the Workspace object recorded about the instance's isolation, at its start and after each
 * change to its sites.
 */
export interface IsolationCheck {
	checkedAt: string;
	/** The instance reported this workspace's ID and the sites it was last sent. */
	policy: boolean;
	/** The instance reported that only the filter has a route out. */
	fence: boolean;
	/** Why `policy` or `fence` is false; null when both were verified. */
	problem: { reason: PrivateSessionsRefusal; detail: string } | null;
}

export type ComputerStatus =
	| { computer: "stopped"; privateSessions: PrivateSessions }
	| {
			computer: "running";
			/** The policy last sent to the instance, at its start or with a later change. */
			policy: ComputerPolicy | null;
			/** When the instance is destroyed regardless, as scheduled at start. */
			deadline: string | null;
			/** Null until the start's check is recorded. */
			isolation: IsolationCheck | null;
			privateSessions: PrivateSessions;
	  };

export interface Member {
	id: string;
	name: string;
}

/** Test stage only: faults the object honours when TEST_HOOKS is on. */
export interface OpenFaults {
	failProjection?: boolean;
}

export interface WorkspaceRpc extends WorkspaceTestRpc {
	open(workspaceId: string, accountId: string, faults?: OpenFaults): Promise<OpenedWorkspace>;
	members(): Promise<Member[]>;
	reconcileBotList(): Promise<void>;
}
