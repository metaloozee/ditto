// The team timeline on live data: read through the Worker while it is open, and read again
// every few seconds so what the team says next arrives.
import { useEffect, useState } from "react";

import type { Account } from "#/components/account.tsx";
import { TeamTimeline } from "#/components/team.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { MonogramFace, type TeamBot } from "#/components/workspace.tsx";
import { readTimeline, timelineDays } from "#/lib/timeline.ts";
import type { Member, TimelineRecord } from "#/workspace-rpc.ts";

/** How often the open timeline reads what the team said since. */
const FOLLOW_MS = 5000;

function useTimeline(workspaceId: string): TimelineRecord[] | undefined {
	const [records, setRecords] = useState<TimelineRecord[]>();
	useEffect(() => {
		let live = true;
		let warned = false;
		const read = async () => {
			const entries = await readTimeline(workspaceId);
			if (!live) return;
			if (entries) setRecords(entries);
			else if (!warned) {
				warned = true;
				toast({
					id: "notice-timeline",
					state: "error",
					message: "The team timeline didn’t load",
					description: "Ditto couldn’t be reached. Check your connection and try again.",
				});
			}
		};
		void read();
		const timer = window.setInterval(() => void read(), FOLLOW_MS);
		return () => {
			live = false;
			window.clearInterval(timer);
		};
	}, [workspaceId]);
	return records;
}

/**
 * The workspace's team timeline, each bot as `team` shows it. A bot no longer on the team keeps
 * the name it had. Opening a message's place opens that bot's conversation or that thread.
 */
export function LiveTimeline({
	workspaceId,
	owner,
	team,
	onOpenBot,
	onOpenThread,
}: {
	workspaceId: string;
	owner: Account;
	team: readonly TeamBot[];
	onOpenBot: (id: string) => void;
	onOpenThread: (id: string) => void;
}) {
	const records = useTimeline(workspaceId);
	if (!records) return null;
	const botOf = ({ id, name }: Member): TeamBot =>
		team.find((bot) => bot.id === id) ?? {
			id,
			name,
			role: "Specialist",
			face: <MonogramFace letter={Array.from(name)[0]?.toUpperCase() ?? "?"} />,
		};
	return (
		<TeamTimeline
			days={timelineDays(records, botOf)}
			owner={owner}
			onOpen={(place) => {
				if (place.kind === "direct") onOpenBot(place.bot.id);
				else onOpenThread(place.thread.id);
			}}
		/>
	);
}
