import type { TurnPublication } from "#/bot-rpc.ts";

import type { AppApproval, UncertainAppChange } from "./apps.ts";

export interface ChangedFile {
	path: string;
	added: number;
	removed: number;
}

export interface ProposedPush {
	repository: string;
	branch: string;
	into: string;
	commit: string;
	files: readonly ChangedFile[];
	title: string;
	body: string;
}

export interface PushApproval {
	push: ProposedPush;
	status: AppApproval["status"] | "replaced";
}

export interface UncertainPush {
	push: ProposedPush;
	sentAt: string;
	status: "checking" | "missing" | Exclude<UncertainAppChange["status"], "waiting">;
}

export interface WorkflowPush {
	workflowFiles: readonly string[];
	patch: TurnPublication;
}

export interface OpenedPullRequest {
	repository: string;
	number: number;
	title: string;
	url: string;
}
