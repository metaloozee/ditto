import { Add01Icon, Alert02Icon, Cancel01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ReactNode, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import { type ScheduleEdit, type ScheduleView, WEEKDAYS } from "#/bot-rpc.ts";
import { shake } from "#/components/form.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Label } from "#/components/ui/label.tsx";
import {
	Select,
	SelectContent,
	SelectGroup,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "#/components/ui/select.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { ZoneSelect } from "#/components/zone-select.tsx";
import { capitalised } from "#/lib/capitalised.ts";
import { cn } from "#/lib/cn.ts";
import {
	type DraftPart,
	draftOf,
	HOW_OFTEN,
	type HowOften,
	readDraft,
	type ScheduleDraft,
	takesAnotherTime,
	withAnotherTime,
	withHowOften,
} from "#/lib/schedule-draft.ts";
import { clockInWords, LAST_DAY, ordinal, WORKWEEK } from "#/lib/schedule-rules.ts";
import {
	hasBegunRun,
	hereInWords,
	isPastItsTime,
	momentInWords,
	zoneInWords,
} from "#/lib/schedule-words.ts";

const TALL = "max-md:h-11!";
const NATIVE = "w-auto focus-within:border-accent focus-within:ring-3 focus-within:ring-accent/50";
const MOST_NAMED_IN_FULL = 2;

const listed = (words: string[]) => new Intl.ListFormat("en-US").format(words);

const HOW_OFTEN_NAMES = Object.keys(HOW_OFTEN) as HowOften[];
const MONTH_DAYS = Array.from({ length: LAST_DAY }, (_, index) => index + 1);
const monthDayName = (day: number) => (day === LAST_DAY ? "last day" : ordinal(day));

function weekdaysInWords(chosen: ScheduleDraft["weekdays"]): string {
	const days = WEEKDAYS.filter((day) => chosen.includes(day));
	if (days.length === 0) return "Choose days";
	if (days.length === WEEKDAYS.length) return "every day";
	if (days.join() === WORKWEEK.join()) return "Monday to Friday";
	const isShort = days.length > MOST_NAMED_IN_FULL;
	return listed(days.map((day) => capitalised(isShort ? day.slice(0, 3) : day)));
}

function monthDaysInWords(chosen: readonly number[]): string {
	if (chosen.length === 0) return "Choose days";
	return listed([...chosen].sort((a, b) => a - b).map(monthDayName));
}

const pastTheHourInWords = (minutes: string) =>
	minutes === "00" ? "on the hour" : `at ${Number(minutes)} past`;

const minuteChoices = (chosen: string) =>
	[
		...new Set([
			chosen,
			...Array.from({ length: 12 }, (_, step) => String(step * 5).padStart(2, "0")),
		]),
	].sort();

const Phrase = ({ says, children }: { says?: string; children: ReactNode }) => (
	<span className="flex max-w-full min-w-0 items-center gap-2">
		{says && <span className="shrink-0">{says}</span>}
		{children}
	</span>
);

function Options({ of }: { of: readonly (readonly [string, string])[] }) {
	return (
		<SelectContent alignItemWithTrigger={false} align="start" className="max-h-80 w-auto">
			<SelectGroup>
				{of.map(([value, name]) => (
					<SelectItem key={value} value={value} className="h-8 max-md:h-11">
						{name}
					</SelectItem>
				))}
			</SelectGroup>
		</SelectContent>
	);
}

function Choice({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: string;
	options: readonly (readonly [string, string])[];
	onChange: (value: string) => void;
}) {
	return (
		<Select value={value} onValueChange={(next) => next && onChange(next)}>
			<SelectTrigger aria-label={label} className={TALL}>
				<SelectValue>
					{(shown: string) => options.find(([each]) => each === shown)?.[1]}
				</SelectValue>
			</SelectTrigger>
			<Options of={options} />
		</Select>
	);
}

function DaysChoice({
	label,
	value,
	words,
	options,
	problem,
	onChange,
}: {
	label: string;
	value: readonly string[];
	words: string;
	options: readonly (readonly [string, string])[];
	problem: { "aria-invalid"?: true; "aria-describedby": string };
	onChange: (value: string[]) => void;
}) {
	return (
		<Select multiple value={[...value]} onValueChange={onChange}>
			<SelectTrigger aria-label={label} className={cn("min-w-0", TALL)} {...problem}>
				<SelectValue>{() => words}</SelectValue>
			</SelectTrigger>
			<Options of={options} />
		</Select>
	);
}

function Times({
	draft,
	problem,
	onChange,
}: {
	draft: ScheduleDraft;
	problem: { "aria-invalid"?: true; "aria-describedby": string };
	onChange: (draft: ScheduleDraft) => void;
}) {
	const group = useRef<HTMLSpanElement>(null);
	const { howOften, times } = draft;
	const shown = howOften === "once" ? times.slice(0, 1) : times;
	const change = (next: readonly string[]) => onChange({ ...draft, times: next });
	const focusTime = (index: number) =>
		group.current?.querySelectorAll<HTMLInputElement>("input[type=time]")[index]?.focus();
	return (
		<span ref={group} className="contents">
			{shown.map((time, index) => (
				<Phrase key={index} says={index === 0 ? "at" : "and"}>
					<Input
						type="time"
						aria-label={shown.length > 1 ? `Time ${index + 1} of ${shown.length}` : "Time"}
						value={time}
						className={cn(NATIVE, TALL)}
						onChange={(event) =>
							change(times.map((each, at) => (at === index ? event.target.value : each)))
						}
						{...problem}
					/>
					{shown.length > 1 && (
						<Button
							variant="ghost"
							size="icon"
							aria-label={`Remove ${time ? clockInWords(time) : `time ${index + 1}`}`}
							className="-ms-1 text-ink/70 max-md:size-11"
							onClick={() => {
								focusTime(Math.max(0, index - 1));
								change(times.filter((_, at) => at !== index));
							}}
						>
							<HugeiconsIcon icon={Cancel01Icon} />
						</Button>
					)}
				</Phrase>
			))}
			{takesAnotherTime(draft) && (
				<Button
					variant="ghost"
					className={cn("px-2 text-ink/70", TALL)}
					onClick={() => {
						flushSync(() => onChange(withAnotherTime(draft)));
						focusTime(times.length);
					}}
				>
					<HugeiconsIcon icon={Add01Icon} aria-hidden data-icon="inline-start" />
					Add a time
				</Button>
			)}
		</span>
	);
}

function Sentence({
	draft,
	here,
	wrong,
	noteId,
	labelId,
	onChange,
}: {
	draft: ScheduleDraft;
	here: string;
	wrong: DraftPart | undefined;
	noteId: string;
	labelId: string;
	onChange: (draft: ScheduleDraft) => void;
}) {
	const { howOften, weekdays, monthDays, pastTheHour, date } = draft;
	const problem = (part: DraftPart) => ({
		"aria-describedby": noteId,
		...(wrong === part && { "aria-invalid": true as const }),
	});
	return (
		<div
			role="group"
			aria-labelledby={labelId}
			className="flex flex-wrap items-center gap-x-2 gap-y-2 text-heading font-normal"
		>
			<Choice
				label="How often"
				value={howOften}
				options={HOW_OFTEN_NAMES.map((name) => [name, HOW_OFTEN[name]])}
				onChange={(next) => onChange(withHowOften(draft, next as HowOften))}
			/>
			{howOften === "hour" && (
				<Choice
					label="Minutes past the hour"
					value={pastTheHour}
					options={minuteChoices(pastTheHour).map((each) => [each, pastTheHourInWords(each)])}
					onChange={(next) => onChange({ ...draft, pastTheHour: next })}
				/>
			)}
			{(howOften === "week" || howOften === "hour") && (
				<Phrase says={weekdays.length === WEEKDAYS.length ? undefined : "on"}>
					<DaysChoice
						label="Days of the week"
						value={weekdays}
						words={weekdaysInWords(weekdays)}
						options={WEEKDAYS.map((day) => [day, capitalised(day)])}
						problem={problem("days")}
						onChange={(next) =>
							onChange({ ...draft, weekdays: WEEKDAYS.filter((day) => next.includes(day)) })
						}
					/>
				</Phrase>
			)}
			{howOften === "month" && (
				<Phrase says="on the">
					<DaysChoice
						label="Days of the month"
						value={monthDays.map(String)}
						words={monthDaysInWords(monthDays)}
						options={MONTH_DAYS.map((day) => [String(day), capitalised(monthDayName(day))])}
						problem={problem("days")}
						onChange={(next) => onChange({ ...draft, monthDays: next.map(Number) })}
					/>
				</Phrase>
			)}
			{howOften === "once" && (
				<Phrase says="on">
					<Input
						type="date"
						aria-label="Date"
						value={date}
						className={cn(NATIVE, TALL)}
						onChange={(event) => onChange({ ...draft, date: event.target.value })}
						{...problem("date")}
					/>
				</Phrase>
			)}
			{howOften !== "hour" && (
				<Times
					draft={draft}
					problem={problem(howOften === "once" ? "date" : "times")}
					onChange={onChange}
				/>
			)}
			<span className="flex basis-full">
				<ZoneSelect
					value={draft.zone}
					here={here}
					onValueChange={(zone) => onChange({ ...draft, zone })}
					className={TALL}
				/>
			</span>
		</div>
	);
}

const Warning = ({ children, isError }: { children: ReactNode; isError?: boolean }) => (
	<p className={cn("flex items-start gap-2 text-pretty", isError && "text-danger")}>
		<HugeiconsIcon icon={Alert02Icon} aria-hidden className="relative top-0.5 size-4 shrink-0" />
		{children}
	</p>
);

export function ScheduleForm({
	schedule,
	here,
	now,
	onSave,
	onCancel,
}: {
	schedule: ScheduleView;
	here: string;
	now: number;
	onSave: (edit: ScheduleEdit) => Promise<string | undefined>;
	onCancel: () => void;
}) {
	const id = useId();
	const form = useRef<HTMLFormElement>(null);
	const [what, setWhat] = useState(schedule.what);
	const [draft, setDraft] = useState(() => draftOf(schedule, now));
	const [attempted, setAttempted] = useState(false);
	const [saving, setSaving] = useState(false);
	const [refusal, setRefusal] = useState<string>();
	const last = schedule.lastPlanned === undefined ? undefined : Date.parse(schedule.lastPlanned);
	const staysPaused = schedule.paused && !isPastItsTime(schedule, now);
	const read = readDraft(draft, { now, last });
	const isEmpty = attempted && !what.trim();
	const place = { zone: draft.zone, here, now };
	const hereTime = "next" in read && hereInWords(read.next.getTime(), place);
	return (
		<form
			ref={form}
			noValidate
			className="flex flex-col gap-4"
			onSubmit={(event) => {
				event.preventDefault();
				flushSync(() => {
					setAttempted(true);
					setRefusal(undefined);
				});
				if (!what.trim() || "refused" in read) {
					const wrong = [...(form.current?.querySelectorAll<HTMLElement>("[aria-invalid]") ?? [])];
					wrong.forEach(shake);
					wrong[0]?.focus();
					return;
				}
				setSaving(true);
				void onSave({ what: what.trim(), zone: draft.zone, when: read.when }).then((refused) => {
					setSaving(false);
					setRefusal(refused);
				});
			}}
		>
			<div className="flex flex-col gap-2">
				<Label htmlFor={`${id}-what`}>What to do</Label>
				<Textarea
					id={`${id}-what`}
					value={what}
					onChange={(event) => setWhat(event.target.value)}
					className="max-h-48"
					aria-invalid={isEmpty || undefined}
					aria-describedby={isEmpty ? `${id}-empty` : undefined}
				/>
				{isEmpty && (
					<p id={`${id}-empty`} className="text-caption text-danger">
						Say what the bot should do.
					</p>
				)}
			</div>
			<div className="flex flex-col gap-2">
				<span id={`${id}-when`} className="font-medium">
					When
				</span>
				<Sentence
					draft={draft}
					here={here}
					wrong={"refused" in read ? read.at : undefined}
					noteId={`${id}-note`}
					labelId={`${id}-when`}
					onChange={setDraft}
				/>
			</div>
			<div id={`${id}-note`} role="status" className="flex flex-col gap-1 tabular-nums">
				{"refused" in read ? (
					<Warning isError>{read.refused}</Warning>
				) : (
					<>
						<p className="text-ink/70">
							{staysPaused
								? "Next run, once you resume it:"
								: read.when.kind === "once"
									? "Runs"
									: "Next run:"}{" "}
							{momentInWords(read.next.getTime(), draft.zone, now)}
						</p>
						{hereTime && (
							<Warning>
								Your browser is on {zoneInWords(here)}, so that’s {hereTime}.
							</Warning>
						)}
					</>
				)}
			</div>
			{hasBegunRun(schedule) && (
				<p className="text-pretty text-ink/70">A run that has started isn’t changed.</p>
			)}
			{refusal && (
				<div role="alert">
					<Warning isError>{refusal}</Warning>
				</div>
			)}
			<div className="mt-2 flex flex-wrap items-center gap-2 max-md:flex-col max-md:items-stretch max-md:*:data-[slot=button]:h-11">
				<Button type="submit" loading={saving}>
					Save changes
				</Button>
				<Button type="button" variant="ghost" onClick={onCancel}>
					Cancel
				</Button>
			</div>
		</form>
	);
}
