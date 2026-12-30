import { useState } from "react";

import type { ScheduleView } from "#/bot-rpc.ts";
import { type TeamSchedule, useScheduleDoors } from "#/components/schedules.tsx";
import { useNow } from "#/hooks/use-now.ts";
import { usePolling } from "#/hooks/use-polling.ts";
import {
	deleteSchedule,
	pauseSchedule,
	readAllSchedules,
	readSchedules,
	resumeSchedule,
} from "#/lib/schedules-api.ts";
import type { TeamSchedules } from "#/workspace-rpc.ts";

const GOING_READ_MS = 5_000;
const OPEN_BOT_READ_MS = 30_000;
const EVERY_BOT_READ_MS = 60_000;
const TICK_MS = 30_000;

type Settled = ScheduleView | "deleted";

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function useLiveDoors<Shown extends ScheduleView>({
	workspaceId,
	enabled,
	botOf,
	onSettled,
	onRefused,
}: {
	workspaceId: string;
	enabled: boolean;
	botOf: (schedule: Shown) => string;
	onSettled: (schedule: Shown, bot: string, settled: Settled) => void;
	onRefused: () => void;
}) {
	const now = useNow(TICK_MS, enabled);
	const [here] = useState(browserZone);
	const settle =
		(
			send: (
				workspaceId: string,
				bot: string,
				id: string,
			) => Promise<{ changed: ScheduleView } | "deleted" | { refused: string }>,
		) =>
		async (schedule: Shown) => {
			const bot = botOf(schedule);
			const answer = await send(workspaceId, bot, schedule.id);
			if (answer !== "deleted" && "refused" in answer) {
				onRefused();
				return answer.refused;
			}
			onSettled(schedule, bot, answer === "deleted" ? answer : answer.changed);
			return undefined;
		};
	const { doors, sheets } = useScheduleDoors<Shown>({
		here,
		now,
		changes: { pause: settle(pauseSchedule), resume: settle(resumeSchedule) },
		onDelete: settle(deleteSchedule),
	});
	return { here, now, doors, sheets };
}

const settledIn = <Shown extends ScheduleView>(
	all: readonly Shown[],
	{ id }: ScheduleView,
	settled: Settled,
): Shown[] =>
	settled === "deleted"
		? all.filter((each) => each.id !== id)
		: all.map((each) => (each.id === id ? { ...each, ...withoutEnded(settled) } : each));

const withoutEnded = (changed: ScheduleView) => ({
	...changed,
	last: changed.last,
	paused: changed.paused,
});

export function useBotSchedules({
	workspaceId,
	bot,
	enabled,
	moved,
}: {
	workspaceId: string;
	bot: string;
	enabled: boolean;
	moved: string;
}) {
	const [byBot, setByBot] = useState<Record<string, ScheduleView[] | null | undefined>>({});
	const listed = byBot[bot];
	const keep = (
		of: string,
		edit: (was: ScheduleView[] | null | undefined) => ScheduleView[] | null | undefined,
	) => setByBot((all) => ({ ...all, [of]: edit(all[of]) }));
	const { readNow, dropReadsUnderWay } = usePolling({
		read: () => readSchedules(workspaceId, bot),
		onAnswer: (read) => keep(bot, () => read),
		onNoAnswer: () => keep(bot, (was) => was ?? null),
		everyMs: listed?.some(({ going }) => going) ? GOING_READ_MS : OPEN_BOT_READ_MS,
		enabled,
		subject: `${bot} ${moved}`,
	});
	const live = useLiveDoors<ScheduleView>({
		workspaceId,
		enabled,
		botOf: () => bot,
		onSettled: (schedule, of, settled) => {
			dropReadsUnderWay();
			keep(of, (was) => was && settledIn(was, schedule, settled));
			void readNow();
		},
		onRefused: () => void readNow(),
	});
	return {
		listed,
		retry: () => {
			keep(bot, () => undefined);
			void readNow();
		},
		...live,
	};
}

export function useTeamSchedules(workspaceId: string, enabled: boolean) {
	const [read, setRead] = useState<TeamSchedules | null>();
	const { readNow, dropReadsUnderWay } = usePolling({
		read: () => readAllSchedules(workspaceId),
		onAnswer: setRead,
		onNoAnswer: () => setRead((shown) => shown ?? null),
		everyMs: EVERY_BOT_READ_MS,
		enabled,
		subject: workspaceId,
	});
	const live = useLiveDoors<TeamSchedule>({
		workspaceId,
		enabled,
		botOf: ({ bot }) => bot.id,
		onSettled: (schedule, _, settled) => {
			dropReadsUnderWay();
			setRead((was) => was && { ...was, schedules: settledIn(was.schedules, schedule, settled) });
		},
		onRefused: () => void readNow(),
	});
	return {
		read,
		retry: () => {
			setRead(undefined);
			void readNow();
		},
		...live,
	};
}
