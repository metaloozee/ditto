// The team timeline on live data: read through the Worker while it is open, and read again
// every few seconds so what the team says next arrives.
import { useEffect, useState } from "react";

import type { Account } from "#/components/account.tsx";
import { TeamTimeline } from "#/components/team.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { type TeamBot, teamBotOf } from "#/components/workspace.tsx";
import { UNREACHABLE } from "#/lib/model-access-api.ts";
import { readTimeline, timelineDays } from "#/lib/timeline.ts";
import type { TimelineRecord } from "#/workspace-rpc.ts";

/** How often the open timeline reads what the team said since. */
const FOLLOW_MS = 5000;

function useTimeline(workspaceId: string): TimelineRecord[] | undefined {
	const [records, setRecords] = useState<TimelineRecord[]>();
	useEffect(() => {
		let live = true;
		let warned = false;
		// Reads are numbered as they start, so one that comes back after a later one is dropped.
		let asked = 0;
		let shown = 0;
		const read = async () => {
			const at = ++asked;
			const entries = await readTimeline(workspaceId);
			if (!live || at < shown) return;
			if (entries) {
				shown = at;
				setRecords(entries);
			} else if (!warned) {
				warned = true;
				toast({
					id: "notice-timeline",
					state: "error",
					message: "The team timeline didn’t load",
					description: UNREACHABLE,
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
 * The workspace's team timeline, each bot as `team` shows it. Opening a message's place opens that bot's conversation or that thread.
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
	return (
		<TeamTimeline
			days={timelineDays(records, teamBotOf(team))}
			owner={owner}
			onOpen={(place) => {
				if (place.kind === "direct") onOpenBot(place.bot.id);
				else onOpenThread(place.thread.id);
			}}
		/>
	);
}
