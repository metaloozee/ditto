import type { ScheduleTime, ScheduleView, TurnPublication } from "#/bot-rpc.ts";
import type { TeamSchedule } from "#/components/schedules.tsx";
import { nextRun, ruleInWords } from "#/lib/schedule-rules.ts";
import { onceAt } from "#/lib/schedule-words.ts";
import type { WorkThread } from "#/lib/work-threads.ts";

export const NOW = Date.parse("2026-12-30T10:12:00Z");
export const LONDON = "Europe/London";
export const NEW_YORK = "America/New_York";
export const TODAY = "2026-12-30T09:00:00Z";
export const YESTERDAY = "2026-12-29T09:00:00Z";

const DITTO = { id: "ditto", name: "Ditto" };
const WRITER = { id: "writer", name: "Writer" };
const RESEARCHER = { id: "researcher", name: "Researcher" };
export const ANALYST = { id: "analyst", name: "Analyst" };

export function onceMore(schedule: TeamSchedule): TeamSchedule {
	const { when, zone } = schedule;
	const next =
		when.kind === "repeats"
			? nextRun(when.rule, zone, { after: NOW }).getTime()
			: (onceAt(schedule) ?? NOW);
	return {
		...schedule,
		rule: when.kind === "repeats" ? ruleInWords(when.rule) : undefined,
		next: new Date(next).toISOString(),
		paused: undefined,
	};
}

const scheduled = (
	bot: TeamSchedule["bot"],
	id: string,
	what: string,
	asked: string,
	when: ScheduleTime,
	rest: Partial<ScheduleView> = {},
): TeamSchedule => ({
	...onceMore({
		id,
		bot,
		what,
		asked,
		when,
		zone: LONDON,
		next: null,
		going: false,
		createdAt: "2026-12-01T09:00:00Z",
	}),
	...rest,
});

const finished = (due: string) => ({ turn: `run-${due}`, due, outcome: "completed" as const });

export const WORKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday"] as const;

export const SUPPORT = scheduled(
	DITTO,
	"support",
	"Sum up the support email that came in overnight",
	"Every weekday at 9, sum up the support email that came in overnight.",
	{ kind: "repeats", rule: { every: "week", weekdays: [...WORKDAYS], times: ["09:00"] } },
	{ last: finished(TODAY) },
);
export const PRIYA = scheduled(
	DITTO,
	"priya",
	"Remind me to call Priya about the contract",
	"Remind me on Saturday at 4 to call Priya about the contract.",
	{ kind: "once", at: "2027-01-02T16:00" },
);
export const INVOICES = scheduled(
	DITTO,
	"invoices",
	"Collect the vendor invoices and tell me which ones are missing",
	"On the 1st, the 15th and the last day of the month at 8:30, collect the vendor invoices and tell me which ones are missing.",
	{ kind: "repeats", rule: { every: "month", monthDays: [1, 15, 31], times: ["08:30"] } },
	{ last: finished("2026-12-15T08:30:00Z") },
);
export const CHANGELOG = scheduled(
	WRITER,
	"changelog",
	"Draft the changelog",
	"Draft the changelog every Monday and Thursday at 2.",
	{
		kind: "repeats",
		rule: { every: "week", weekdays: ["monday", "thursday"], times: ["14:00"] },
	},
	{ last: finished("2026-12-28T14:00:00Z") },
);
const SEATS = scheduled(
	RESEARCHER,
	"seats",
	"Check what Vercel and Netlify charge per seat",
	"Check Vercel’s and Netlify’s seat prices every Monday at 8:30.",
	{ kind: "repeats", rule: { every: "week", weekdays: ["monday"], times: ["08:30"] } },
	{ last: finished("2026-12-28T08:30:00Z") },
);
export const SALES = scheduled(
	ANALYST,
	"sales",
	"Add the day’s sales to Seats.xlsx",
	"Every day at 8, 1 and 6, add the day’s sales to Seats.xlsx.",
	{ kind: "repeats", rule: { every: "day", times: ["08:00", "13:00", "18:00"] } },
	{ last: finished("2026-12-30T08:00:00Z") },
);
export const STATUS = scheduled(
	ANALYST,
	"status",
	"Look at the status page and tell me if anything is down",
	"Every hour, look at the status page and tell me if anything is down.",
	{
		kind: "repeats",
		rule: {
			every: "week",
			weekdays: [...WORKDAYS],
			times: Array.from({ length: 24 }, (_, hour) => `${String(hour).padStart(2, "0")}:05`),
		},
	},
	{ last: finished("2026-12-30T10:05:00Z") },
);

const failed = {
	turn: "run",
	due: TODAY,
	outcome: "failed" as const,
	problem: "Gmail didn’t answer",
};

export const FAILED: TeamSchedule = { ...SUPPORT, last: failed };
export const PAUSED_ITSELF: TeamSchedule = {
	...SUPPORT,
	next: null,
	last: failed,
	paused: { by: "failures", at: TODAY, problem: "Gmail didn’t answer" },
};
export const RUNNING: TeamSchedule = {
	...SUPPORT,
	going: true,
	last: { turn: "run", due: TODAY },
};
export const SKIPPED: TeamSchedule = {
	...SUPPORT,
	going: true,
	last: { turn: "run", due: YESTERDAY, skipped: { due: TODAY, because: "owner", times: 1 } },
};
export const PASSED: TeamSchedule = {
	...PRIYA,
	when: { kind: "once", at: "2026-12-29T16:00" },
	next: null,
	paused: { by: "owner", at: "2026-12-28T17:00:00Z" },
};
export const TOO_CLOSE: TeamSchedule = {
	...SUPPORT,
	when: { kind: "repeats", rule: { every: "day", times: ["09:00", "09:30"] } },
};

export const ALL = [SUPPORT, PRIYA, INVOICES, CHANGELOG, SEATS, SALES, STATUS];

export const EVERY_STATE: TeamSchedule[] = [
	PAUSED_ITSELF,
	{ ...PRIYA, going: true, next: null, last: { turn: "run", due: TODAY } },
	{ ...INVOICES, next: null, paused: { by: "owner", at: "2026-12-24T17:00:00Z" } },
	{
		...CHANGELOG,
		last: {
			turn: "run",
			due: "2026-12-28T14:00:00Z",
			outcome: "failed",
			problem: "The CMS didn’t open",
		},
	},
	{ ...SEATS, ...onceMore({ ...SEATS, zone: NEW_YORK }) },
	{ ...SALES, going: true, last: { turn: "run", due: "2026-12-30T08:00:00Z" } },
	{ ...SKIPPED, id: "waiting", bot: ANALYST },
	{ ...PASSED, id: "passed", bot: ANALYST },
	{
		...PRIYA,
		id: "in-line",
		when: { kind: "once", at: "2026-12-30T09:00" },
		next: null,
		going: true,
		waits: true,
		last: { turn: "run", due: TODAY },
	},
];

export const SUMMARY =
	"12 new emails overnight. Three need you:\n\n• Northwind can’t export their invoices since the update.\n• Kepler asks for a refund on two seats.\n• Ada from Lumen wants to move her call to Friday.\n\nThe other nine are answered.";
export const LONG_SUMMARY = `${SUMMARY}\n\nNorthwind\nTheir finance lead wrote twice, at 11:40 PM and 6:15 AM. The export stops at invoice 1,204 with a timeout, and they close their books tomorrow. I found the same timeout in yesterday’s release notes under known problems. A smaller date range works, so I’ve drafted a reply that says so and asks for their workspace ID.\n\nKepler\nThey removed two people on December 12 and were charged for them on the 15th. The refund would be $36. Your policy covers it, but I don’t send money back without you, so the draft waits for your word.\n\nLumen\nAda can’t make Thursday at 3. She offers Friday at 10 or 11:30. Your calendar has nothing before noon on Friday.\n\nAnswered without you\nFour password resets, two questions about seats, a thank-you, a newsletter that got through the filter and a request for the security page. All nine replies are in the Sent folder, and none of them promise anything new.`;

export const FILES: TurnPublication[] = [
	{
		name: "overnight-support.csv",
		bytes: 18_432,
		link: "/design/files?file=overnight-support.csv",
	},
	{ name: "replies.md", bytes: 4_300, link: "/design/files?file=replies.md" },
];

export const THREAD: WorkThread = {
	id: "northwind",
	title: "Find out why Northwind’s export stops",
	state: "running",
	minutes: 8,
	latest: "The export times out after 1,204 invoices. Reading the query now.",
};
export const DONE_THREAD: WorkThread = {
	...THREAD,
	state: "completed",
	minutes: 41,
	result: {
		text: "The export reads every line item in one query. Splitting it by month finishes in four seconds. The patch is ready.",
		files: [{ name: "export-by-month.patch", bytes: 2_867, link: "/design/files?file=patch" }],
		appsRead: [],
	},
};
