import type { OpenFaults, OpenedWorkspace } from "../workspace-rpc.ts";
import { admit } from "./workspace-gateway.server.ts";

export async function openPersonalWorkspace(
	headers: Headers,
	faults?: OpenFaults,
): Promise<OpenedWorkspace | Response> {
	const admitted = await admit(headers, null);
	if (admitted instanceof Response) return admitted;
	return admitted.workspace.open(admitted.workspaceId, admitted.accountId, faults);
}
