import { BotApps } from "#/components/bot-apps.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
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
	if (read.state === "loading") {
		return (
			<div role="status">
				<span className="sr-only">Loading {bot.name}’s apps</span>
				<Skeleton className="h-12 w-full" />
			</div>
		);
	}
	if (read.state === "unavailable") {
		return (
			<div role="status" className="flex flex-col items-start gap-1">
				<p className="font-semibold">Apps</p>
				<p className="text-pretty text-muted-foreground">{bot.name}’s apps didn’t load.</p>
				<Button variant="outline" size="sm" className="mt-1 max-md:min-h-11" onClick={reload}>
					Try again
				</Button>
			</div>
		);
	}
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
