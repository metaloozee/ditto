import { BotApps, LoadingBotApps, UnreadBotApps } from "#/components/bot-apps.tsx";
import { useBotApps } from "#/hooks/use-bot-apps.ts";
import type { Member } from "#/workspace-rpc.ts";

export function LiveBotApps({
	workspaceId,
	bot,
	onOpenApps,
}: {
	workspaceId: string;
	bot: Pick<Member, "id" | "name">;
	onOpenApps: () => void;
}) {
	const { read, reload, ...handlers } = useBotApps(workspaceId, bot.id);
	if (read.state === "loading") return <LoadingBotApps bot={bot.name} />;
	if (read.state === "unavailable") return <UnreadBotApps bot={bot.name} onReload={reload} />;
	return (
		<BotApps
			bot={bot.name}
			apps={read.apps}
			onSwitch={handlers.onSwitch}
			onRepository={handlers.onRepository}
			onReloadRepositories={handlers.reloadRepositories}
			onOpenApps={onOpenApps}
		/>
	);
}
