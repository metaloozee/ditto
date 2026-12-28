import * as z from "zod/mini";

import type { TurnPublication } from "#/bot-rpc.ts";
import type { ActionApproval, PushAction, TooLate } from "#/workspace-rpc.ts";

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

export const proposedPushShape = {
	repository: z.string(),
	branch: z.string(),
	into: z.string(),
	commit: z.string(),
	files: z.array(z.object({ path: z.string(), added: z.number(), removed: z.number() })),
	title: z.string(),
	body: z.string(),
};

export interface PushApproval {
	push: ProposedPush;
	status: ActionApproval["status"] | "replaced" | TooLate;
}

export const pushApprovalOf = (
	{ status, replaced, tooLate }: ActionApproval,
	push: PushAction,
): PushApproval => ({
	push,
	status: replaced ? "replaced" : (tooLate ?? status),
});

export interface UncertainPush {
	push: ProposedPush;
	sentAt: string;
	status: "checking" | "missing" | "once" | "declined" | "expired" | TooLate;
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

export const pullRequestSchema: z.ZodMiniType<OpenedPullRequest> = z.object({
	repository: z.string(),
	number: z.number(),
	title: z.string(),
	url: z.string(),
});
