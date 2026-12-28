import { notFound, redirect } from "@tanstack/react-router";
import { getCookie, getRequestHeaders } from "@tanstack/react-start/server";
import { env } from "cloudflare:workers";

import type { Fact, History, Pending } from "../bot-rpc.ts";
import type { Member, WorkspaceRpc, WorkThreadView } from "../workspace-rpc.ts";
import type { OpenedBot } from "./bot-model.ts";
import type { Pair } from "./model-access.ts";
import { type Admitted, admit } from "./workspace-gateway.server.ts";
import type { Workspace } from "./workspace.ts";

export async function openPersonalWorkspace(): Promise<{ admitted: Admitted; opened: Workspace }> {
	if (env.TEST_HOOKS === "on" && getCookie("test-fail-open")) {
		throw new Error("The test stage failed this open");
	}
	const admitted = await admit(getRequestHeaders(), null);
	if (admitted instanceof Response && admitted.status === 401) throw redirect({ to: "/sign-in" });
	if (admitted instanceof Response) throw new Error("This workspace belongs to another account");
	const opened = await admitted.workspace.open(admitted.workspaceId, admitted.accountId);
	if ("refused" in opened) throw new Error("This workspace belongs to another account");
	return { admitted, opened };
}

export async function readWorkThread({ workspace }: Admitted, id: string): Promise<WorkThreadView> {
	const found: Awaited<ReturnType<WorkspaceRpc["workThread"]>> = await workspace.workThread(id);
	if (!found) throw notFound();
	return found.view;
}

export async function readBot({ workspace }: Admitted, botId: string): Promise<OpenedBot> {
	const team: Member[] = await workspace.members();
	if (!team.some((member) => member.id === botId)) throw notFound();
	const bot = env.BOT.getByName(botId);
	if (env.TEST_HOOKS === "on" && getCookie("test-fail-history")) {
		throw new Error("The test stage failed this read");
	}
	const [override, history, pending, memory, shared, deleted]: [
		Pair | null,
		History,
		Pending,
		Fact[],
		Fact[],
		Member[],
	] = await Promise.all([
		bot.override(),
		bot.history(null),
		bot.pending([]),
		bot.memory(),
		workspace.sharedProfile(),
		workspace.deletedBots(),
	]);
	return { override, history, pending, memory, shared, team, deleted };
}
