// The isolation report the image writes once its fence applied, which tests hand the synthetic
// instance so private sessions can open (#46, #88).
import type { IsolationReport } from "../../src/workspace-rpc.ts";

/** What a probe run as a user found: neither a DNS lookup nor a direct connection, over IPv4 or IPv6, got out. */
export const NO_ROUTE = { dns: "failed", direct: "failed", direct6: "failed" };

/** The image's probes of its browser and shell users: neither has a route out but the filter. */
export const NO_BYPASS = { browser: NO_ROUTE, shell: NO_ROUTE };

/** The report for `workspace` enforcing `hosts` behind the fence, with its users' probes `bypass`. */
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
