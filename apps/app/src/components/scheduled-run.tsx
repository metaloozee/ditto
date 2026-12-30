import { Alert02Icon, Clock01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import type { ComponentProps, ReactNode } from "react";

import type { ScheduleView, TurnSchedule } from "#/bot-rpc.ts";
import { ScheduleButtons, type ScheduleDoors } from "#/components/schedules.tsx";
import { Card } from "#/components/ui/card.tsx";
import { ReplyBubble } from "#/components/work-status.tsx";
import { capitalised } from "#/lib/capitalised.ts";
import { asSentence, isOver, momentInWords, skippedInWords } from "#/lib/schedule-words.ts";

function RunCard({
	what,
	caption,
	children,
}: {
	what: string;
	caption: string;
	children?: ReactNode;
}) {
	return (
		<Card
			data-align="start"
			role="group"
			aria-label={`Scheduled: ${what}`}
			className="message-in w-full max-w-md gap-3 p-4 not-last:mb-1"
		>
			<div className="flex flex-col gap-1">
				<p dir="auto" className="line-clamp-3 font-medium text-pretty wrap-anywhere">
					{what}
				</p>
				<p className="flex items-start gap-1 text-caption text-pretty text-ink/70 tabular-nums">
					<HugeiconsIcon
						icon={Clock01Icon}
						aria-hidden
						className="relative top-px size-3.5 shrink-0"
					/>
					<span className="min-w-0">{caption}</span>
				</p>
			</div>
			{children}
		</Card>
	);
}

export function ScheduledRunCard({
	run,
	isReport = false,
	reply,
	running,
	work,
	use,
	failure,
	stillThere,
	isNewestPaused = false,
	doors,
	now,
	children,
}: {
	run: TurnSchedule;
	isReport?: boolean;
	failure?: string;
	stillThere?: ScheduleView;
	isNewestPaused?: boolean;
	doors: ScheduleDoors;
	now: number;
	children?: ReactNode;
} & { reply: string } & Pick<ComponentProps<typeof ReplyBubble>, "running" | "work" | "use">) {
	const next = stillThere?.next;
	const caption = [
		run.rule ? capitalised(run.rule) : "Once",
		isReport && `from the run ${momentInWords(run.due, run.zone, now)}`,
	]
		.filter(Boolean)
		.join("\u00a0· ");
	return (
		<RunCard what={run.what} caption={caption}>
			{(reply || running) && (
				<ReplyBubble bare text={reply} running={running} work={work} use={use} />
			)}
			{failure && (
				<p className="flex items-start gap-2 text-pretty wrap-anywhere text-danger">
					<HugeiconsIcon
						icon={Alert02Icon}
						aria-hidden
						className="relative top-0.5 size-4 shrink-0"
					/>
					<span className="min-w-0">
						{asSentence(failure)}
						{next && ` The next run is ${momentInWords(next, run.zone, now)}.`}
					</span>
				</p>
			)}
			{children}
			{stillThere && !isOver(stillThere) && (
				<div className="pt-1">
					<ScheduleButtons
						schedule={stillThere}
						doors={doors}
						now={now}
						isPrimary={isNewestPaused}
					/>
				</div>
			)}
		</RunCard>
	);
}

export function SkippedRunCard({
	schedule,
	isNewest = true,
	isNewestPaused = false,
	doors,
	now,
}: {
	schedule: ScheduleView;
	isNewest?: boolean;
	isNewestPaused?: boolean;
	doors: ScheduleDoors;
	now: number;
}) {
	const skipped = skippedInWords(schedule, now);
	return (
		skipped && (
			<RunCard what={schedule.what} caption={skipped}>
				{isNewest && !isOver(schedule) && (
					<ScheduleButtons schedule={schedule} doors={doors} now={now} isPrimary={isNewestPaused} />
				)}
			</RunCard>
		)
	);
}
