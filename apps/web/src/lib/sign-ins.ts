// The owner's side of a bot's sign-in request (#89): answering Not now through the Worker.
import * as z from "zod/mini";

import type { SignInRequest } from "#/workspace-rpc.ts";

import { refusalSchema } from "./model-access-api.ts";

export const signInSchema: z.ZodMiniType<SignInRequest> = z.object({
	bot: z.string(),
	task: z.string(),
	origin: z.string(),
	status: z.enum(["pending", "declined", "done"]),
	askedAt: z.string(),
});

/** The owner's Not now on `request`: the request as it now stands, or why not. */
export async function declineSignIn(
	workspaceId: string,
	request: SignInRequest,
): Promise<SignInRequest | string> {
	const response = await fetch(`/api/workspaces/${workspaceId}/sign-ins/${request.task}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: JSON.stringify({ decision: "decline" }),
	}).catch(() => null);
	if (!response?.ok) {
		const answer = refusalSchema.safeParse(await response?.json().catch(() => null));
		return answer.data?.error ?? "Ditto couldn’t be reached";
	}
	return signInSchema.safeParse(await response.json().catch(() => null)).data ?? request;
}
