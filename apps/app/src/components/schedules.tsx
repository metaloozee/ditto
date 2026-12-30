import {
	Alert02Icon,
	ArrowDown01Icon,
	Clock01Icon,
	PauseCircleIcon,
	Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Ring } from "loading-dev";
import { type ReactNode, useCallback, useId, useRef, useState } from "react";

import type { ScheduleEdit, ScheduleView } from "#/bot-rpc.ts";
import { DittoMark } from "#/components/ditto-mark.tsx";
import { TaskSheet } from "#/components/model-access.tsx";
import { ScheduleForm } from "#/components/schedule-form.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Card } from "#/components/ui/card.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { capitalised } from "#/lib/capitalised.ts";
import { cn } from "#/lib/cn.ts";
import { RUN_HAS_BEGUN } from "#/lib/schedule-rules.ts";
import {
	asSentence,
	FAILURES_SPELLED,
	hasBegunRun,
	hereInWords,
	isOver,
	isPastItsTime,
	isSameZone,
	lastRunInWords,
	momentInWords,
	onceAt,
	type ScheduleNews,
	scheduleNews,
	whenInWords,
	zoneInWords,
} from "#/lib/schedule-words.ts";
import type { TeamSchedules } from "#/workspace-rpc.ts";

interface Clock {
	here: string;
	now: number;
}

type Change = "pause" | "resume" | "run";

type Changes<Shown> = Record<Change, (schedule: Shown) => Answer>;

export interface ScheduleDoors<Shown extends ScheduleView = ScheduleView> {
	busy?: { id: string; change: Change };
	onChange: (change: Change, schedule: Shown) => void;
	onEdit: (schedule: Shown) => void;
	onDelete: (schedule: Shown) => void;
}

type Answer = Promise<string | undefined>;

export function useScheduleDoors<Shown extends ScheduleView>({
	here,
	now,
	changes,
	onSave,
	onDelete,
	startsWith,
}: Clock & {
	changes: Changes<Shown>;
	onSave: (schedule: Shown, edit: ScheduleEdit) => Answer;
	onDelete: (schedule: Shown, stopsRun: boolean) => Answer;
	startsWith?: { sheet: "edit" | "delete"; schedule: Shown };
}): { doors: ScheduleDoors<Shown>; sheets: ReactNode } {
	const [busy, setBusy] = useState<ScheduleDoors["busy"]>();
	const [asked, setAsked] = useState<
		| { schedule: Shown; from: Element | null; within?: HTMLElement | null; hasBegunSince?: true }
		| undefined
	>(startsWith && { schedule: startsWith.schedule, from: null });
	const [open, setOpen] = useState(startsWith?.sheet);
	const [deleting, setDeleting] = useState(false);
	const ask = (about: "edit" | "delete") => (schedule: Shown) => {
		const from = document.activeElement;
		setAsked({ schedule, from, within: from?.closest<HTMLElement>("[data-schedules]") });
		setOpen(about);
	};
	const close = () => setOpen(undefined);
	const backTo = () => {
		if (asked?.from instanceof HTMLElement && asked.from.isConnected) return asked.from;
		if (asked?.within?.isConnected) return asked.within;
		return document.querySelector<HTMLElement>("[data-schedules]") ?? true;
	};
	const tellRefused = (description: string) =>
		toast({ id: "schedule-refused", state: "error", message: "Nothing changed", description });
	const name = asked?.schedule.what ?? "";
	const stopsRun = asked && (asked.hasBegunSince ?? hasBegunRun(asked.schedule));
	const make = (change: Change, schedule: Shown) => {
		if (busy) return;
		setBusy({ id: schedule.id, change });
		void changes[change](schedule).then((refused) => {
			setBusy(undefined);
			if (refused) tellRefused(refused);
		});
	};
	return {
		doors: {
			busy,
			onEdit: ask("edit"),
			onDelete: ask("delete"),
			onChange: make,
		},
		sheets: (
			<>
				<TaskSheet
					open={open === "edit"}
					onOpenChange={close}
					finalFocus={backTo}
					title="Edit schedule"
				>
					{asked && (
						<ScheduleForm
							key={asked.schedule.id}
							schedule={asked.schedule}
							here={here}
							now={now}
							onCancel={close}
							onSave={async (edit) => {
								const refused = await onSave(asked.schedule, edit);
								if (refused) return refused;
								close();
								toast({ message: "Schedule changed", state: "success" });
								return undefined;
							}}
						/>
					)}
				</TaskSheet>
				<TaskSheet
					open={open === "delete"}
					onOpenChange={close}
					finalFocus={backTo}
					title={`Delete “${name}”?`}
					description="It won’t run again. What it already wrote stays in the conversation. You can’t undo this."
					actions={
						<>
							<Button
								variant="destructive"
								loading={deleting}
								onClick={() => {
									if (!asked) return;
									setDeleting(true);
									void onDelete(asked.schedule, stopsRun === true).then((refused) => {
										setDeleting(false);
										if (refused === RUN_HAS_BEGUN) {
											return setAsked({ ...asked, hasBegunSince: true });
										}
										if (refused) return tellRefused(refused);
										close();
										toast({ message: "Schedule deleted", state: "success" });
									});
								}}
							>
								{stopsRun ? "Stop run and delete" : "Delete schedule"}
							</Button>
							<Button variant="ghost" autoFocus onClick={close}>
								Keep schedule
							</Button>
						</>
					}
				>
					{stopsRun && (
						<p role="alert" className="flex gap-2 rounded-lg bg-ink/6 p-3 text-pretty">
							<HugeiconsIcon
								icon={Alert02Icon}
								aria-hidden
								className="relative top-0.5 size-4 shrink-0 text-danger"
							/>
							A run is going now. Deleting the schedule stops it, with any work it handed on, and it
							may leave things half done.
						</p>
					)}
				</TaskSheet>
			</>
		),
	};
}

export function ScheduleButtons<Shown extends ScheduleView>({
	schedule,
	doors,
	now,
	isInList = false,
	isPrimary = false,
}: {
	schedule: Shown;
	doors: ScheduleDoors<Shown>;
	now: number;
	isInList?: boolean;
	isPrimary?: boolean;
}) {
	const { id, what, paused, going } = schedule;
	const isBusy = (change: Change) => doors.busy?.id === id && doors.busy.change === change;
	const about = <span className="sr-only"> “{what}”</span>;
	const isTooLateToResume = paused && isPastItsTime(schedule, now);
	const turn = paused ? "resume" : "pause";
	return (
		<div className="flex flex-wrap gap-2 max-md:*:data-[slot=button]:h-11">
			{!isOver(schedule) && (
				<>
					{!isTooLateToResume && (
						<Button
							variant={!paused ? "outline" : isPrimary ? "default" : "secondary"}
							loading={isBusy(turn)}
							onClick={() => doors.onChange(turn, schedule)}
						>
							{paused ? "Resume" : "Pause"}
							{about}
						</Button>
					)}
					{isInList && (
						<Button
							variant="outline"
							loading={isBusy("run")}
							aria-disabled={going || undefined}
							className="aria-disabled:cursor-default aria-disabled:opacity-50"
							onClick={() => !going && doors.onChange("run", schedule)}
						>
							Run now{about}
						</Button>
					)}
					<Button variant="outline" onClick={() => doors.onEdit(schedule)}>
						Edit{about}
					</Button>
				</>
			)}
			<Button
				variant="ghost"
				className="text-danger hover:text-danger"
				onClick={() => doors.onDelete(schedule)}
			>
				Delete{about}
			</Button>
		</div>
	);
}

const NEWS_MARKS: Record<ScheduleNews["kind"], { icon?: typeof Clock01Icon; className: string }> = {
	running: { className: "text-accent" },
	waiting: { icon: Clock01Icon, className: "text-ink/70" },
	skipped: { icon: Clock01Icon, className: "text-ink/70" },
	paused: { icon: PauseCircleIcon, className: "text-ink/70" },
	failed: { icon: Alert02Icon, className: "text-danger" },
};

function News({ kind, words }: ScheduleNews) {
	const { icon, className } = NEWS_MARKS[kind];
	return (
		<span className={cn("flex items-start gap-1", kind === "failed" && "text-danger")}>
			<span aria-hidden className={cn("mt-px grid shrink-0 place-items-center", className)}>
				{icon ? (
					<HugeiconsIcon icon={icon} className="size-3.5" />
				) : (
					<Ring size={14} color="currentColor" />
				)}
			</span>
			<span className="min-w-0 text-pretty wrap-anywhere">{words}</span>
		</span>
	);
}

const nextInWords = ({ next, zone }: ScheduleView, { here, now }: Clock) => {
	if (!next) return undefined;
	const local = hereInWords(next, { zone, here, now });
	return `${capitalised(momentInWords(next, zone, now))}${local ? ` (${local})` : ""}`;
};

function ScheduleRow<Shown extends ScheduleView>({
	schedule,
	clock,
	doors,
}: {
	schedule: Shown;
	clock: Clock;
	doors: ScheduleDoors<Shown>;
}) {
	const [open, setOpen] = useState(false);
	const id = useId();
	const { now, here } = clock;
	const { zone, asked, what } = schedule;
	const once = onceAt(schedule);
	const onceHere = once && hereInWords(once, { zone, here, now });
	const when = `${whenInWords(schedule, now)}, ${zoneInWords(zone)}${onceHere ? ` (${onceHere})` : ""}`;
	const next = once ? undefined : nextInWords(schedule, clock);
	const facts = [
		["You asked", asked !== what && `“${asked}”`],
		["When", when],
		["Next run", next],
		["Last run", lastRunInWords(schedule, now)],
	] as const;
	return (
		<li className="-mx-2">
			<button
				type="button"
				aria-expanded={open}
				aria-controls={id}
				onClick={() => setOpen(!open)}
				className="flex w-full cursor-pointer touch-manipulation items-start gap-3 rounded-lg px-2 py-3 text-start transition-[background-color] duration-150 ease-out outline-none select-none [-webkit-tap-highlight-color:transparent] hover:bg-ink/6 focus-visible:ring-3 focus-visible:ring-accent/50 active:bg-ink/6"
			>
				<span className="flex min-w-0 flex-1 flex-col gap-1">
					<span
						dir="auto"
						className={cn("font-medium text-pretty wrap-anywhere", !open && "line-clamp-3")}
					>
						{what}
					</span>
					<span className="flex flex-col gap-1 text-caption text-pretty text-ink/70 tabular-nums">
						{!open && <span>{when}</span>}
						{!open && next && !isSameZone(zone, here) && <span>Next: {next}</span>}
						{scheduleNews(schedule, now).map((news) => (
							<News key={news.kind} {...news} />
						))}
					</span>
				</span>
				<HugeiconsIcon
					icon={ArrowDown01Icon}
					aria-hidden
					className={cn(
						"relative top-0.5 size-4 shrink-0 text-ink/70 transition-[rotate] duration-200 ease-out-strong motion-reduce:transition-none",
						open && "rotate-180",
					)}
				/>
			</button>
			<div id={id}>
				{open && (
					<div className="flex flex-col gap-4 px-2 pt-1 pb-4">
						<dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 tabular-nums">
							{facts.map(
								([term, value]) =>
									value && (
										<div key={term} className="contents">
											<dt className="text-ink/70">{term}</dt>
											<dd className="text-pretty wrap-anywhere">{capitalised(value)}</dd>
										</div>
									),
							)}
						</dl>
						<ScheduleButtons schedule={schedule} doors={doors} now={now} isInList />
					</div>
				)}
			</div>
		</li>
	);
}

function ZoneWarning({ schedules, here }: { schedules: readonly ScheduleView[]; here: string }) {
	const elsewhere = schedules.filter(({ zone }) => !isSameZone(zone, here));
	if (elsewhere.length === 0) return null;
	const zones = [...new Set(elsewhere.map(({ zone }) => zoneInWords(zone)))];
	return (
		<p className="flex items-start gap-2 rounded-lg bg-ink/6 px-3 py-2 text-pretty">
			<HugeiconsIcon icon={Alert02Icon} aria-hidden className="relative top-0.5 size-4 shrink-0" />
			<span>
				Your browser is on {zoneInWords(here)}.{" "}
				{elsewhere.length === schedules.length ? "These schedules" : "Some of these schedules"} run
				on {new Intl.ListFormat("en-US").format(zones)}.
			</span>
		</p>
	);
}

function DidNotLoad({ whose, onRetry }: { whose: string; onRetry: () => void }) {
	return (
		<div role="status" className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
			<span className="flex min-w-0 flex-1 basis-48 items-start gap-2">
				<HugeiconsIcon
					icon={Alert02Icon}
					aria-hidden
					className="relative top-0.5 size-4 shrink-0 text-danger"
				/>
				<span className="min-w-0 wrap-anywhere">{whose} didn’t load.</span>
			</span>
			<Button variant="outline" className="max-md:h-11" onClick={onRetry}>
				Try again<span className="sr-only"> to load {whose}</span>
			</Button>
		</div>
	);
}

const Loading = () => (
	<div role="status" className="flex flex-col gap-6 py-3">
		<span className="sr-only">Loading schedules</span>
		{["w-3/5", "w-4/5", "w-2/5"].map((width) => (
			<span key={width} aria-hidden className="flex flex-col gap-2">
				<Skeleton className={cn("h-4", width)} />
				<Skeleton className="h-3 w-1/2" />
			</span>
		))}
	</div>
);

const NoSchedules = ({ bot = "a bot" }: { bot?: string }) => (
	<div role="status" className="flex flex-col gap-1 py-3">
		<p className="font-medium">No schedules yet</p>
		<p className="text-pretty text-ink/70">
			Tell {bot} what to do and when, such as “Every weekday at 9, sum up my support email.”
		</p>
	</div>
);

const LIST =
	"flex flex-col rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-accent/50";

export function BotSchedules({
	bot,
	schedules,
	doors,
	onRetry,
	...clock
}: Clock & {
	bot: string;
	schedules: readonly ScheduleView[] | null | undefined;
	doors: ScheduleDoors;
	onRetry: () => void;
}) {
	return (
		<div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2">
			{schedules === undefined ? (
				<Loading />
			) : schedules === null ? (
				<DidNotLoad whose={`${bot}’s schedules`} onRetry={onRetry} />
			) : schedules.length === 0 ? (
				<NoSchedules bot={bot} />
			) : (
				<div data-schedules tabIndex={-1} className={cn(LIST, "gap-2")}>
					<ZoneWarning schedules={schedules} here={clock.here} />
					<ul aria-label={`${bot}’s schedules`} className="flex flex-col">
						{schedules.map((schedule) => (
							<ScheduleRow key={schedule.id} schedule={schedule} clock={clock} doors={doors} />
						))}
					</ul>
				</div>
			)}
		</div>
	);
}

export type TeamSchedule = TeamSchedules["schedules"][number];

export function AllSchedules({
	read,
	doors,
	onRetry,
	...clock
}: Clock & {
	read: TeamSchedules | null | undefined;
	doors: ScheduleDoors<TeamSchedule>;
	onRetry: () => void;
}) {
	if (read === undefined) return <Loading />;
	if (read === null) return <DidNotLoad whose="Schedules" onRetry={onRetry} />;
	const { schedules, missing } = read;
	if (schedules.length + missing.length === 0) return <NoSchedules />;
	const bots = new Map(
		[...schedules.map(({ bot }) => bot), ...missing].map((bot) => [bot.id, bot]),
	);
	return (
		<div data-schedules tabIndex={-1} className={cn(LIST, "gap-6")}>
			<ZoneWarning schedules={schedules} here={clock.here} />
			{[...bots.values()].map(({ id, name }) => (
				<section key={id} aria-label={name} className="flex flex-col gap-1">
					<h3 className="flex items-center gap-2 text-body font-semibold">
						<span className="size-6 shrink-0 *:size-full!">
							<DittoMark bot={name} still />
						</span>
						<span dir="auto" className="min-w-0 truncate">
							{name}
						</span>
					</h3>
					<div className="ps-8">
						{missing.some((bot) => bot.id === id) ? (
							<DidNotLoad whose={`${name}’s schedules`} onRetry={onRetry} />
						) : (
							<ul className="flex flex-col">
								{schedules
									.filter(({ bot }) => bot.id === id)
									.map((schedule) => (
										<ScheduleRow
											key={schedule.id}
											schedule={schedule}
											clock={clock}
											doors={doors}
										/>
									))}
							</ul>
						)}
					</div>
				</section>
			))}
		</div>
	);
}

export function PausedScheduleCard<Shown extends ScheduleView>({
	schedule,
	settled,
	now,
	doors,
}: {
	schedule: Shown;
	settled?: string;
	now: number;
	doors: ScheduleDoors<Shown>;
}) {
	const { paused, zone } = schedule;
	const card = useRef<HTMLDivElement>(null);
	const takesFocusOfItsButtons = useCallback(
		(buttons: HTMLDivElement | null) => () => {
			if (buttons?.contains(document.activeElement)) card.current?.focus();
		},
		[],
	);
	return (
		<Card
			ref={card}
			data-schedules
			tabIndex={-1}
			role="region"
			aria-label="Paused schedule"
			className="gap-4 p-4 outline-none focus-visible:ring-3 focus-visible:ring-accent/50"
		>
			<div role={settled ? "status" : undefined} className="flex items-start gap-3">
				{settled && (
					<HugeiconsIcon
						icon={Tick02Icon}
						aria-hidden
						className="relative top-0.5 size-4 shrink-0"
					/>
				)}
				<div className="flex min-w-0 flex-col gap-1">
					<p className="font-medium text-pretty">
						{settled ?? `${capitalised(FAILURES_SPELLED)} runs in a row failed`}
					</p>
					{!settled && paused?.by === "failures" && paused.problem && (
						<p className="text-pretty wrap-anywhere">{asSentence(paused.problem)}</p>
					)}
					<p className="text-pretty text-ink/70 tabular-nums">
						{whenInWords(schedule, now)}, {zoneInWords(zone)}
					</p>
				</div>
			</div>
			{!settled && (
				<div ref={takesFocusOfItsButtons}>
					<ScheduleButtons schedule={schedule} doors={doors} now={now} isPrimary />
				</div>
			)}
		</Card>
	);
}
