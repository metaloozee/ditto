import { useState } from "react";

import { AppsPage, PROBLEMS } from "#/components/apps.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { useApps } from "#/hooks/use-apps.ts";
import { leaveToConnect, leaveToReconnect } from "#/lib/apps-api.ts";
import type { App, ConnectReturn } from "#/lib/apps.ts";
import type { Member } from "#/workspace-rpc.ts";

export function LiveApps({
	workspaceId,
	bots,
	returned,
	onReturnShown,
}: {
	workspaceId: string;
	bots: readonly Pick<Member, "id" | "name">[];
	returned?: ConnectReturn;
	onReturnShown: () => void;
}) {
	const [arrival] = useState(returned);
	const [opened, setOpened] = useState<App>();
	const problem = arrival?.outcome === "connected" ? undefined : arrival?.outcome;
	const { connections, catalogue, unrevoked, reload, disconnect, removeRule, seenUnrevoked } =
		useApps(workspaceId, bots, (known) => {
			if (!returned) return;
			const app = known.find(({ id }) => id === returned.app);
			setOpened(app);
			if (!app && problem) {
				toast({
					id: "notice-apps",
					state: "error",
					message: "The app didn’t connect",
					description: PROBLEMS[problem]("the app"),
				});
			}
			onReturnShown();
		});
	return (
		<AppsPage
			key={opened ? `returned-${opened.id}` : "browse"}
			catalogue={catalogue}
			connections={connections}
			unrevoked={unrevoked}
			opened={opened}
			problem={problem}
			onConnect={leaveToConnect}
			onReconnect={leaveToReconnect}
			onDisconnect={disconnect}
			onRemoveRule={removeRule}
			onSeenUnrevoked={seenUnrevoked}
			onReload={() => void reload()}
		/>
	);
}
