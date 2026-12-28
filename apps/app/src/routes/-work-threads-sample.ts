import type { TurnWork } from "#/bot-rpc.ts";
import type { DeskRequest } from "#/components/desk.tsx";
import type { AppUse, ShownApp } from "#/lib/apps.ts";
import type { WorkThread } from "#/lib/work-threads.ts";

import { appNamed, COMMENT, EMAIL_CHANGE, GITHUB, GMAIL } from "./-apps-sample.ts";
import { DITTO, RESEARCHER, WRITER } from "./-sample.tsx";

export interface SampleThread extends WorkThread {
	brief: string;
	steps: readonly string[];
	uses?: readonly AppUse[];
	work?: TurnWork;
}

export interface Scenario {
	threads: readonly [SampleThread, ...SampleThread[]];
	sent?: "unread" | "read" | "returned";
	earlier?: "folded" | "open";
	desk?: readonly DeskRequest[];
}

const LONG_TITLE =
	"Fix the flaky checkout test that fails about once in ten runs on the release branch and nowhere else";

export const STEER = "Leave the payment provider alone. Only change the test.";

export const ASKS: Record<string, string> = {
	checkout: "The checkout test fails about once in ten runs. Find out why and fix it.",
	pricing: "Compare what our ten vendors charge for 40 seats.",
	invoices: "Match November’s invoices to payments and tell me what’s missing.",
};

const file = (name: string, bytes: number) => ({
	name,
	bytes,
	link: `/design/files?file=${name}`,
});

const read = (app: ShownApp, who: string, at: string, steps: readonly string[]): AppUse => ({
	app,
	who,
	kind: "read",
	phase: "done",
	at,
	steps,
});

const CHECKOUT: SampleThread = {
	id: "checkout",
	title: "Fix the flaky checkout test",
	state: "running",
	minutes: 12,
	latest: "I’ve moved the timer onto the test’s own clock. Running it 50 times now.",
	brief:
		"In acme/web at commit 81d04be, checkout.test.ts fails about once in ten runs. Find the cause, fix it, and show 50 runs in a row that pass. Return a branch and a patch.",
	steps: [
		"It fails when the payment timer fires during the redirect. The test waits on real time, so a slow run loses the race.",
		"I’ve moved the timer onto the test’s own clock. Running it 50 times now.",
	],
	uses: [read(GITHUB, "ada-lovelace", "2:08 PM", ["Read #482 in acme/web", "Read 3 failed runs"])],
	work: "computer",
};

const PRICING: SampleThread = {
	id: "pricing",
	title: "Compare vendor pricing",
	state: "running",
	minutes: 6,
	latest:
		"Four vendors publish a price per seat. Northwind only shows prices after a form, so I’ll use the quote in your notes.",
	brief:
		"Compare what our ten vendors charge for 40 seats, annual prices where there’s a choice. Return a table with a source for each price.",
	steps: [
		"Four vendors publish a price per seat. Northwind only shows prices after a form, so I’ll use the quote in your notes.",
	],
	uses: [read(appNamed("notion"), "Acme HQ", "2:15 PM", ["Read “Vendors 2027”"])],
	work: "web",
};

const MAIL: SampleThread = {
	id: "mail",
	title: "Sort last week’s support mail",
	state: "running",
	minutes: 3,
	latest: "84 messages came in. Most of them are about invoices.",
	brief: "Group last week’s support mail by problem, with a count and two examples for each.",
	steps: ["84 messages came in. Most of them are about invoices."],
	uses: [read(GMAIL, "support@acme.example", "2:18 PM", ["Listed 84 messages"])],
};

const INVOICES: SampleThread = {
	id: "invoices",
	title: "Match November’s invoices to payments",
	state: "waiting",
	waitsFor: { kind: "place" },
	placeInLine: 1,
	minutes: 2,
	brief: "Match every invoice from November to a payment and list what’s missing.",
	steps: [],
};

const ended = (
	id: string,
	title: string,
	state: "completed" | "failed" | "cancelled",
	minutes: number,
	failure?: string,
): SampleThread => ({
	id,
	title,
	state,
	minutes,
	failure,
	brief: title,
	steps: [],
	...(state === "completed"
		? { result: { text: `${title}: done.`, files: [], appsRead: [] } }
		: {}),
});

export const EARLIER: readonly SampleThread[] = [
	ended("status", "Update the status page copy", "completed", 9),
	ended("links", "Check the API docs for dead links", "completed", 41),
	ended("interviews", "Summarise the user interviews", "cancelled", 4),
	ended(
		"node",
		"Move the build to Node 26",
		"failed",
		58,
		"The build ran out of memory. Ask Ditto to try it in smaller parts.",
	),
	ended("changelog", "Draft the December changelog", "completed", 16),
];

const NEEDS_OK: SampleThread = {
	...CHECKOUT,
	state: "waiting",
	waitsFor: { kind: "approval", id: "checkout" },
};
const NEEDS_SITE: SampleThread = {
	...PRICING,
	state: "waiting",
	waitsFor: { kind: "site", host: "northwind.example" },
};

const COMMAND_REQUEST: DeskRequest = {
	id: "checkout-command",
	bot: DITTO,
	workThread: "checkout",
	task: CHECKOUT.title,
	waited: 41,
	kind: "approval",
	approval: {
		bot: DITTO.id,
		action: {
			kind: "shell",
			command: "rm -rf node_modules .next && pnpm install --frozen-lockfile",
		},
		status: "pending",
	},
};
const SITE_REQUEST: DeskRequest = {
	id: "pricing-site",
	bot: DITTO,
	workThread: "pricing",
	task: PRICING.title,
	waited: 26,
	kind: "site",
	site: {
		host: "northwind.example",
		url: "https://northwind.example/pricing?seats=40",
		status: "pending",
	},
};
const FROM_EVERYWHERE: readonly DeskRequest[] = [
	COMMAND_REQUEST,
	SITE_REQUEST,
	{
		id: "marco",
		bot: DITTO,
		task: "Tell Marco the Safari bug is fixed",
		waited: 12,
		kind: "app-change",
		approval: EMAIL_CHANGE,
	},
	{
		id: "changelog-comment",
		bot: WRITER,
		task: "Draft the December changelog",
		waited: 2,
		kind: "app-change",
		approval: COMMENT,
	},
	{
		id: "plans-site",
		bot: RESEARCHER,
		task: "Check Northwind’s new plans",
		waited: 1,
		kind: "site",
		site: { host: "northwind.example", status: "pending" },
	},
];
const LONG: SampleThread = { ...NEEDS_OK, title: LONG_TITLE };

export const SCENARIOS = {
	working: { threads: [CHECKOUT] },
	several: {
		earlier: "folded",
		threads: [CHECKOUT, NEEDS_SITE, MAIL, INVOICES],
		desk: [SITE_REQUEST],
	},
	earlier: { earlier: "open", threads: [CHECKOUT, PRICING] },
	place: { threads: [INVOICES, CHECKOUT, PRICING, MAIL] },
	computer: {
		threads: [{ ...PRICING, state: "waiting", waitsFor: { kind: "computer" } }, CHECKOUT],
	},
	approval: { threads: [NEEDS_OK], desk: [COMMAND_REQUEST] },
	site: { threads: [NEEDS_SITE], desk: [SITE_REQUEST] },
	checking: { threads: [{ ...CHECKOUT, state: "waiting", waitsFor: { kind: "check" } }] },
	done: {
		threads: [
			{
				...CHECKOUT,
				state: "completed",
				minutes: 24,
				result: {
					text: "The test waited on a real timer that sometimes fired during the redirect. It now uses the test’s own clock, and 50 runs in a row passed. The fix is on the branch ditto/checkout-timer, 4 files changed.",
					files: [file("checkout-timer.patch", 3_481), file("50-runs.log", 18_204)],
					appsRead: [GITHUB],
				},
			},
		],
	},
	research: {
		threads: [
			{
				...PRICING,
				state: "completed",
				minutes: 19,
				result: {
					text: "At 40 seats Northwind is cheapest at $5,760 a year and Contoso the dearest at $12,240. Two vendors don’t publish a price, so I used the quotes in your Notion page.",
					files: [file("vendor-pricing.csv", 2_867), file("vendor-pricing.md", 6_144)],
					appsRead: [appNamed("notion"), GMAIL],
				},
			},
			CHECKOUT,
		],
	},
	failed: {
		threads: [
			{
				...CHECKOUT,
				state: "failed",
				minutes: 31,
				result: {
					text: "I found the cause but couldn’t prove the fix. The tests need a Stripe test key, and there isn’t one here. The patch so far is below.",
					files: [file("checkout-timer.patch", 3_481)],
					appsRead: [GITHUB],
				},
			},
		],
	},
	stopped: { sent: "returned", threads: [{ ...CHECKOUT, state: "cancelled", minutes: 8 }] },
	stalled: { threads: [{ ...CHECKOUT, state: "stalled", minutes: 22 }] },
	restarting: { threads: [{ ...CHECKOUT, startingAgain: true, minutes: 24 }] },
	unsaved: {
		threads: [{ ...CHECKOUT, minutes: 238, filesUnsaved: { savedAt: "1:42 PM" } }],
	},
	unread: { threads: [CHECKOUT], sent: "unread" },
	read: { threads: [CHECKOUT], sent: "read" },
	long: { threads: [LONG], desk: [{ ...COMMAND_REQUEST, task: LONG_TITLE }] },
	desk: { threads: [NEEDS_OK, NEEDS_SITE], desk: FROM_EVERYWHERE },
} satisfies Record<string, Scenario>;

export type ScenarioName = keyof typeof SCENARIOS;

export const SCENARIO_NAMES = Object.keys(SCENARIOS) as ScenarioName[];
