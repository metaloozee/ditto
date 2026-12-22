import type { IsolationReport } from "../../src/workspace-rpc.ts";

export const NO_ROUTE = { dns: "failed", direct: "failed", direct6: "failed" };

export const NO_BYPASS = { browser: NO_ROUTE, shell: NO_ROUTE };

export function fenced(
	workspace: string,
	hosts: string[] = [],
	bypass: unknown = NO_BYPASS,
): IsolationReport {
	return {
		status: 200,
		body: JSON.stringify({ workspace, isolation: "filter-user-only", hosts, bypass }),
	};
}
