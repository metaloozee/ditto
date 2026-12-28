import * as z from "zod/mini";

import {
	type ActionApproval,
	type AnsweredVia,
	answeredViaSchema,
	tooLateSchema,
} from "#/workspace-rpc.ts";

import { gatedActionSchema } from "./actions.ts";

export type Decision = "approve" | "always" | "decline";

export const approvalSchema: z.ZodMiniType<ActionApproval> = z.object({
	id: z.string(),
	bot: z.string(),
	folder: z.optional(z.string()),
	task: z.string(),
	turn: z.optional(z.string()),
	action: gatedActionSchema,
	digest: z.string(),
	status: z.enum(["pending", "approved", "declined", "used", "expired", "withdrawn"]),
	askedAt: z.string(),
	expiresAt: z.optional(z.string()),
	answeredAt: z.optional(z.string()),
	always: z.optional(z.boolean()),
	usedAt: z.optional(z.string()),
	answeredVia: z.optional(answeredViaSchema),
	tooLate: z.optional(tooLateSchema),
	replaced: z.optional(z.literal(true)),
});

const refusedSchema = z.object({ error: z.string(), approval: z.optional(approvalSchema) });

export type Answered =
	| { approval: ActionApproval }
	| { refused: string; approval?: ActionApproval };

export async function answerApproval(
	workspaceId: string,
	approval: ActionApproval,
	decision: Decision,
	via: AnsweredVia,
): Promise<Answered> {
	const response = await fetch(`/api/workspaces/${workspaceId}/approvals/${approval.id}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ decision, digest: approval.digest, via }),
	}).catch(() => null);
	if (!response?.ok) {
		const answer = refusedSchema.safeParse(await response?.json().catch(() => null)).data;
		const refused = answer?.error ?? "Ditto couldn’t be reached";
		return answer?.approval ? { refused, approval: answer.approval } : { refused };
	}
	const answered = approvalSchema.safeParse(await response.json().catch(() => null)).data;
	return { approval: answered ?? approval };
}
