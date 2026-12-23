import { useState } from "react";

import { AppsPage, PROBLEMS } from "#/components/apps.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { useApps } from "#/hooks/use-apps.ts";
import { leaveToConnect } from "#/lib/apps-api.ts";
import type { App, ConnectReturn } from "#/lib/apps.ts";

const NOT_YET = "Ditto can’t do this yet.";

export function LiveApps({
	returned,
	onReturnShown,
}: {
	returned?: ConnectReturn;
	onReturnShown: () => void;
}) {
	const [arrival] = useState(returned);
	const [opened, setOpened] = useState<App>();
	const problem = arrival?.outcome === "connected" ? undefined : arrival?.outcome;
	const { connections, catalogue, reload } = useApps((known) => {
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
			opened={opened}
			problem={problem}
			onConnect={leaveToConnect}
			onReconnect={async () => NOT_YET}
			onDisconnect={async () => ({ refused: NOT_YET })}
			onAskAgain={async () => NOT_YET}
			onReload={() => void reload()}
		/>
	);
}
