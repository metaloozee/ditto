import { redirect } from "@tanstack/react-router";
import { createIsomorphicFn, createServerFn } from "@tanstack/react-start";
import { getCookie, getRequestHeaders } from "@tanstack/react-start/server";

import type { OpenedWorkspace } from "#/workspace-rpc.ts";

export type Workspace = Exclude<OpenedWorkspace, { refused: string }>;

export const openWorkspace = createServerFn({ method: "POST" }).handler(
	async (): Promise<Workspace> => {
		const { env } = await import("cloudflare:workers");
		const { openPersonalWorkspace } = await import("./workspace.server.ts");
		if (env.TEST_HOOKS === "on" && getCookie("test-fail-open")) {
			throw new Error("The test stage failed this open");
		}
		const opened = await openPersonalWorkspace(getRequestHeaders());
		if (opened instanceof Response && opened.status === 401) throw redirect({ to: "/sign-in" });
		if (opened instanceof Response || "refused" in opened) {
			throw new Error("This workspace belongs to another account");
		}
		return opened;
	},
);

export const getSidebarPinned = createIsomorphicFn()
	.server(() => getCookie("sidebar_state") !== "false")
	.client(() => !document.cookie.split("; ").includes("sidebar_state=false"));

export const getSectionOpen = createIsomorphicFn()
	.server((section: string) => getCookie(`sidebar_${section}`) !== "false")
	.client((section: string) => !document.cookie.split("; ").includes(`sidebar_${section}=false`));
