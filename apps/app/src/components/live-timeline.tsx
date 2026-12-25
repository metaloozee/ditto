import { useRef, useState } from "react";

import type { Account } from "#/components/account.tsx";
import { TeamTimeline } from "#/components/team.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { type TeamBot, teamBotOf } from "#/components/workspace.tsx";
import { usePolling } from "#/hooks/use-polling.ts";
import { UNREACHABLE } from "#/lib/model-access-api.ts";
import { readTimeline, timelineDays } from "#/lib/timeline.ts";
import type { TimelineRead } from "#/workspace-rpc.ts";

const FOLLOW_MS = 5000;

const dateToday = () => new Date().toDateString();

function useTimeline(workspaceId: string) {
	const [timeline, setTimeline] = useState<Extract<TimelineRead, { revision: string }>>();
	const [today, setToday] = useState(dateToday);
	const warned = useRef(false);
	usePolling({
		read: () => readTimeline(workspaceId, timeline?.revision),
		onAnswer: (answer) => {
			setToday(dateToday());
			if ("entries" in answer) setTimeline(answer);
		},
		onNoAnswer: () => {
			if (warned.current) return;
			warned.current = true;
			toast({
				id: "notice-timeline",
				state: "error",
				message: "The team timeline didn’t load",
				description: UNREACHABLE,
			});
		},
		everyMs: FOLLOW_MS,
		subject: workspaceId,
	});
	return { records: timeline?.entries, today };
}

export function LiveTimeline({
	workspaceId,
	owner,
	team,
	onOpenBot,
	onOpenThread,
	onMessageDitto,
}: {
	workspaceId: string;
	owner: Account;
	team: readonly TeamBot[];
	onOpenBot: (id: string) => void;
	onOpenThread: (id: string) => void;
	onMessageDitto: () => void;
}) {
	const { records, today } = useTimeline(workspaceId);
	if (!records) return null;
	return (
		<TeamTimeline
			days={timelineDays(records, teamBotOf(team), new Date(today))}
			owner={owner}
			onMessageDitto={onMessageDitto}
			onOpen={(place) => {
				if (place.kind === "direct") onOpenBot(place.bot.id);
				else onOpenThread(place.thread.id);
			}}
		/>
	);
}
