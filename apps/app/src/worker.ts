import handler from "@tanstack/react-start/server-entry";

import { appsGateway } from "./lib/apps-gateway.server.ts";
import { modelAccessGateway } from "./lib/model-access-gateway.server.ts";
import { workspaceGateway } from "./lib/workspace-gateway.server.ts";

export { ContainerProxy } from "@cloudflare/containers";
export { Credentials } from "./credentials.ts";
export { Bot } from "./bot.ts";
export { Workspace } from "./workspace.ts";

export default {
	async fetch(request: Request) {
		return (
			(await workspaceGateway(request)) ??
			(await modelAccessGateway(request)) ??
			(await appsGateway(request)) ??
			handler.fetch(request)
		);
	},
};
