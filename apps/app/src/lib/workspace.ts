import { createIsomorphicFn, createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";

import type { OpenedBot } from "#/lib/bot-model.ts";
import type { OpenedWorkspace } from "#/workspace-rpc.ts";

export type Workspace = Exclude<OpenedWorkspace, { refused: string }>;

export const openWorkspace = createServerFn({ method: "POST" }).handler(
	async (): Promise<Workspace> => {
		const { openPersonalWorkspace } = await import("./workspace.server.ts");
		return (await openPersonalWorkspace()).opened;
	},
);

export const openHome = createServerFn({ method: "POST" }).handler(
	async (): Promise<{ workspace: Workspace; bot: OpenedBot }> => {
		const { openPersonalWorkspace, readBot } = await import("./workspace.server.ts");
		const { admitted, opened } = await openPersonalWorkspace();
		return { workspace: opened, bot: await readBot(admitted, opened.chiefOfStaff.id) };
	},
);

export const getSidebarPinned = createIsomorphicFn()
	.server(() => getCookie("sidebar_state") !== "false")
	.client(() => !document.cookie.split("; ").includes("sidebar_state=false"));

export const getSectionOpen = createIsomorphicFn()
	.server((section: string) => getCookie(`sidebar_${section}`) !== "false")
	.client((section: string) => !document.cookie.split("; ").includes(`sidebar_${section}=false`));
