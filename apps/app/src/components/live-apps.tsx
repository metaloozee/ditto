import { useState } from "react";

import { AppsPage, PROBLEMS } from "#/components/apps.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { useApps } from "#/hooks/use-apps.ts";
import { leaveToChooseCode, leaveToConnect, leaveToReconnect } from "#/lib/apps-api.ts";
import type { App, CodeReturn, ConnectReturn, PrivateCode } from "#/lib/apps.ts";
import type { Member } from "#/workspace-rpc.ts";

function withReturn(access: PrivateCode, returned?: CodeReturn): PrivateCode {
	if (!returned || returned === "added" || access.state === "not-set-up") return access;
	return { ...access, problem: returned };
}

export function LiveApps({
	workspaceId,
	bots,
	returned,
	returnedCode,
	onReturnShown,
}: {
	workspaceId: string;
	bots: readonly Pick<Member, "id" | "name">[];
	returned?: ConnectReturn;
	returnedCode?: CodeReturn;
	onReturnShown: () => void;
}) {
	const [arrival] = useState(returned);
	const [codeArrival] = useState(returnedCode);
	const [opened, setOpened] = useState<App>();
	const problem = arrival?.outcome === "connected" ? undefined : arrival?.outcome;
	const {
		connections,
		catalogue,
		unrevoked,
		reload,
		disconnect,
		removeRule,
		seenUnrevoked,
		...read
	} = useApps(workspaceId, bots, (known) => {
		if (!returned && !returnedCode) return;
		const returnedTo = returnedCode ? "github" : returned?.app;
		const app = known.find(({ id }) => id === returnedTo);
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
			privateCode={
				read.privateCode && {
					access: withReturn(read.privateCode, codeArrival),
					onChoose: leaveToChooseCode,
				}
			}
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
