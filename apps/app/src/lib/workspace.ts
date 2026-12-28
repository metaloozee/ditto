import { createIsomorphicFn, createServerFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import * as z from "zod/mini";

import type { OpenedBot } from "#/lib/bot-model.ts";
import type { OpenedWorkspace, WorkThreadView } from "#/workspace-rpc.ts";

export type Workspace = Exclude<OpenedWorkspace, { refused: string }>;

export const openWorkspace = createServerFn({ method: "POST" }).handler(
	async (): Promise<Workspace> => {
		const { openPersonalWorkspace } = await import("./workspace.server.ts");
		return (await openPersonalWorkspace()).opened;
	},
);

export const workThreadId = z.string().check(z.regex(/^task-[a-f0-9-]{1,40}$/));

export const openHome = createServerFn({ method: "POST" })
	.validator(z.object({ workThread: z.optional(workThreadId) }))
	.handler(
		async ({
			data,
		}): Promise<{ workspace: Workspace; bot: OpenedBot; workThread?: WorkThreadView }> => {
			const server = await import("./workspace.server.ts");
			const { admitted, opened } = await server.openPersonalWorkspace();
			const [workThread, bot] = await Promise.all([
				data.workThread === undefined
					? undefined
					: server.readWorkThread(admitted, data.workThread),
				server.readBot(admitted, opened.chiefOfStaff.id),
			]);
			return { workspace: opened, bot, workThread };
		},
	);

export const getSidebarPinned = createIsomorphicFn()
	.server(() => getCookie("sidebar_state") !== "false")
	.client(() => !document.cookie.split("; ").includes("sidebar_state=false"));

export const getSectionOpen = createIsomorphicFn()
	.server((section: string) => getCookie(`sidebar_${section}`) !== "false")
	.client((section: string) => !document.cookie.split("; ").includes(`sidebar_${section}=false`));
