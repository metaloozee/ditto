import { createFileRoute, Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";

import { SettingsView } from "#/components/account.tsx";
import { ActionRulesSection } from "#/components/action-rules.tsx";
import {
	AppApprovalRequest,
	MissingApp,
	ReconnectRequest,
	UncertainAppRequest,
} from "#/components/app-requests.tsx";
import { AppTile, SearchField } from "#/components/app-tile.tsx";
import { AppUseChip } from "#/components/app-use.tsx";
import { ApprovalRequest } from "#/components/approval-request.tsx";
import { ApprovedSitesSection } from "#/components/approved-sites.tsx";
import { AppsPage } from "#/components/apps.tsx";
import { CodeStep, SignInForm, SignUpForm } from "#/components/auth.tsx";
import { BotApps } from "#/components/bot-apps.tsx";
import { MemoryFacts } from "#/components/bot-memory.tsx";
import {
	ScreenCaption,
	ScreenFrame,
	ScreenTaken,
	ScreenWait,
	ScreenWaitEnded,
} from "#/components/bot-screen.tsx";
import { ComputerPanel } from "#/components/computer-panel.tsx";
import { ComputerPowerControl } from "#/components/computer-power.tsx";
import { ExchangeItem } from "#/components/conversation-history.tsx";
import { Desk, type DeskRequest } from "#/components/desk.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import { EmptyPane, GhostLines } from "#/components/empty-pane.tsx";
import { FilesPanel, type WorkspaceFile } from "#/components/files-panel.tsx";
import { Field } from "#/components/form.tsx";
import { HoodieSetting } from "#/components/hoodie.tsx";
import { IdleBotsSection } from "#/components/idle-bots.tsx";
import { IncludedInterruption, IncludedModels } from "#/components/included-models.tsx";
import { MemoryReceipt, ProfileCaption, ShareCard } from "#/components/memory-share.tsx";
import {
	InterruptionCard,
	QueuedBubble,
	SteeredBubble,
	UnsentNotice,
} from "#/components/model-access.tsx";
import { ModelChecklist } from "#/components/model-checklist.tsx";
import { ModelConnections } from "#/components/model-connections.tsx";
import { NotFound } from "#/components/not-found.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { PublishedFiles } from "#/components/published-files.tsx";
import {
	PullRequestLink,
	PushApprovalRequest,
	UncertainPushRequest,
	WorkflowPushRefused,
} from "#/components/push-requests.tsx";
import { ScheduleForm } from "#/components/schedule-form.tsx";
import { ScheduledRunCard, SkippedRunCard } from "#/components/scheduled-run.tsx";
import {
	AllSchedules,
	BotSchedules,
	PausedScheduleCard,
	type ScheduleDoors,
	type TeamSchedule,
} from "#/components/schedules.tsx";
import { SITE_SET_CHOICES, SiteRequest } from "#/components/site-request.tsx";
import { TaskNotice, TaskPill, UncertainCard } from "#/components/tasks.tsx";
import {
	GroupThreadMessages,
	TeamTimeline,
	ThreadStopped,
	ThreadWithoutBots,
	type TimelineDay,
} from "#/components/team.tsx";
import { Avatar, AvatarFallback } from "#/components/ui/avatar.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
	Card,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardPanel,
	CardTitle,
} from "#/components/ui/card.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import { InputOTP, InputOTPSlot } from "#/components/ui/input-otp.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import { Label } from "#/components/ui/label.tsx";
import { MessageScroller, MessageScrollerProvider } from "#/components/ui/message-scroller.tsx";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "#/components/ui/select.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { Tabs, TabsList, TabsTrigger } from "#/components/ui/tabs.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { WorkThreadCards } from "#/components/work-threads.tsx";
import { WorkspacePending } from "#/components/workspace-pending.tsx";
import {
	type GroupThread,
	type TeamBot,
	ThreadTile,
	WorkspaceFailed,
	WorkspaceView,
} from "#/components/workspace.tsx";
import { ZoneSelect } from "#/components/zone-select.tsx";
import type { AppChange, AppConnection, BotApp, ShownApp } from "#/lib/apps.ts";
import type { BotState } from "#/lib/bot-activity.ts";
import {
	type FaultState,
	type IncludedMonth,
	type ModelConnection,
} from "#/lib/model-connections.ts";
import type { ProposedPush } from "#/lib/pushes.ts";
import type { Task } from "#/lib/tasks.ts";

import { appNamed, APPS, GITHUB } from "./-apps-sample.ts";
import { Home, MockScreen, sampleTabs, Said, useHome } from "./-sample.tsx";
import {
	EVERY_STATE,
	FAILED,
	LONDON,
	NEW_YORK,
	NOW,
	PAUSED_ITSELF,
	SKIPPED,
	TODAY,
} from "./-schedules-sample.ts";

const LONG_WORD = "Donaudampfschiffahrtsgesellschaftskapitänswitwenrentenauszahlung";
const TEXTS = {
	"Empty string": "",
	"One word": "Go",
	Typical: "Compare vendor pricing",
	"Several sentences":
		"Compare what our ten vendors charge for forty seats. Use annual prices where there’s a choice, and say which ones hide overage fees. Send me a table I can paste into the board update.",
	"One unbreakable string": `https://example.com/${LONG_WORD}/${LONG_WORD}?ref=launch-post`,
	Emoji: "🚀 Ship 👩‍👩‍👧‍👦 the 🎉 launch 🏳️‍🌈",
	"RTL text": "قارن أسعار جميع البائعين قبل اجتماع مجلس الإدارة.",
	"Mixed direction": "أرسل Acme Dashboard v2.9 إلى Marco قبل 4:00 PM.",
	"Diacritics and tall scripts": "Žluťoučký kůň Ǻ Ḗ ก็ยังไม่ถึงที่สุด हिन्दी",
};
type TextScenario = keyof typeof TEXTS;

const noop = () => {};
const never = async () => undefined;
const names = (count: number, name = "Bot") =>
	Array.from({ length: count }, (_, at) => `${name} ${at + 1}`);
const teamBot = (name: string, role = name, id = name): TeamBot => ({
	id: `break-${id}`,
	name,
	role,
	face: <DittoMark bot={name || "Bot"} still />,
});
const push = (text: string, files = 1): ProposedPush => ({
	repository: text,
	branch: text,
	into: text,
	commit: "4f2c91e07ab35d28c6f19e40b7d5832ac1e6f094",
	files: Array.from({ length: files }, (_, at) => ({
		path: `src/${text}/${at}.ts`,
		added: 12,
		removed: 3,
	})),
	title: text,
	body: text,
});
const shown = (name: string): ShownApp => ({ id: "break", name, logo: GITHUB.logo });
const change = (text: string, count = 2): AppChange => ({
	app: shown(text),
	who: text,
	action: text,
	effect: "change",
	content: {
		kind: "record",
		place: text,
		object: "#482",
		body: text,
		groups: [{ title: text, fields: names(count, text).map((name) => [name, text] as const) }],
	},
});
const connection = (text: string, id = "one"): AppConnection => ({
	id,
	app: { ...GITHUB, name: text },
	who: text,
	connectedAt: "2026-12-02T12:00:00Z",
	expired: id === "one-1",
	bots: [text],
	rules: [{ id: "rule", action: text, effect: "ask" }],
});
const botApps = (text: string, count = 2): BotApp[] =>
	names(count, "one").map((_, at) => ({
		connection: connection(text, `one-${at}`),
		on: at % 2 === 0,
		repositories: { chosen: [`acme/${text}`], available: [`acme/${text}`, "acme/api"] },
	}));
const file = (text: string, at = 0): WorkspaceFile => ({
	link: `#${at}`,
	name: `${text}.csv`,
	bytes: 21_000 * (at + 1),
	bot: { name: text, deleted: at === 1 },
	day: "Today",
	time: "2:14 PM",
});
const task = (text: string, phase: Task["phase"], at = 0): Task => ({
	id: `task-${phase}-${at}`,
	title: text,
	bot: text || "Writer",
	lead: text || "Ditto",
	checker: "Ditto",
	phase,
	note: text,
	next: text,
	files: [{ name: `${text}.md`, bytes: 4200, link: "#" }],
});
const facts = (text: string, count = 3) =>
	names(count).map((id, at) => ({
		id,
		versions: [{ text, when: "Yesterday, 11:20 AM", how: "saved" as const }],
		source:
			at % 2 === 0
				? ({ kind: "message", when: "Today" } as const)
				: ({ kind: "site", host: text, when: "Today" } as const),
		unverified: at === 1,
		forgotten: false,
	}));
const requests = (text: string, count = 1): DeskRequest[] =>
	names(count).flatMap((id, at) => {
		const base = { id, bot: teamBot(text), task: text, waited: at + 6 };
		return [
			{
				...base,
				id: `${id}-command`,
				kind: "approval" as const,
				approval: {
					bot: text,
					status: "pending" as const,
					action: { kind: "shell" as const, command: text },
				},
			},
			{
				...base,
				id: `${id}-app`,
				kind: "app-change" as const,
				approval: { change: change(text), status: "pending" as const },
			},
		];
	});
const thread = (text: string, count = 3): GroupThread => ({
	id: `thread-${text}`,
	name: text,
	members: names(count).map((id) => teamBot(text, text, id)),
	last: { from: "owner", text },
});
const days = (text: string, count = 3): TimelineDay[] => [
	{
		label: "Today",
		entries: names(count).flatMap((id) => [
			{
				kind: "message" as const,
				id,
				at: "9:58 AM",
				from: teamBot(text),
				to: ["owner" as const],
				place: { kind: "thread" as const, thread: thread(text) },
				text,
			},
			{
				kind: "result" as const,
				id: `${id}-result`,
				at: "10:12 AM",
				from: teamBot(text),
				to: teamBot("Ditto"),
				task: text,
				files: [text],
				verdict: { kind: "returned" as const, note: text },
			},
		]),
	},
];
const sites = (text: string, count = 3) => ({
	hosts: names(count, text).map((name) => name.replaceAll(" ", "-")),
	sets: SITE_SET_CHOICES.slice(0, 1).map(({ id }) => id),
	everySite: false,
	computer: "confirmed" as const,
});
const connected = (id: string, model: string, fault?: FaultState): ModelConnection => ({
	id,
	kind: "opencode",
	name: "OpenCode",
	url: "https://opencode.ai/inference/openai/v1",
	models: [{ id: model, contextWindow: 128_000 }],
	fault,
});
const access = (text: string) => ({
	connections: [connected("oc", text), connected("oc-2", "Model B", "ReconnectNeeded")],
	included: {
		models: [{ id: text, name: text }],
		used: 0,
		resetsAt: new Date("2027-01-01T00:00:00Z"),
	},
});
const connections = (text: string, count: number): ModelConnection[] =>
	names(count).map((id, at) => ({
		id,
		kind: (["openai", "openrouter", "custom"] as const)[at % 3] ?? "custom",
		name: text,
		url: "https://api.example.com/v1",
		models: names(count, text).map((model) => ({ id: model, contextWindow: 128_000 })),
		fault: (["OutOfCredit", undefined, "ReconnectNeeded", "Unavailable"] as const)[at % 4],
	}));
const month = (text: string, count: number): IncludedMonth => ({
	models: names(count, text).map((name) => ({ id: name, name, unavailable: name.endsWith("2") })),
	used: 4_370_000,
	limit: 5_000_000,
	resetsAt: new Date("2027-01-01T00:00:00Z"),
});
const modelConnections = (text: string, count: number) => (
	<ModelConnections
		connections={connections(text, count)}
		included={month(text, 3)}
		defaultModel={{ connectionId: "included", model: text }}
		onDefaultModelChange={noop}
		onCheckKey={async () => ({ listed: names(count, text), accepted: true })}
		onConnect={never}
		onListModels={async () => names(count, text)}
		onSave={never}
		onCheck={async () => {}}
		onDisconnect={async () => {}}
	/>
);
const account = (text: string) => ({
	displayName: text,
	email: text.includes("@") ? text : `${text}@example.com`,
	methods: ["email" as const],
});

const doors: ScheduleDoors = { onChange: noop, onEdit: noop, onDelete: noop };
const scheduleSaying = (text: string, id = "break"): TeamSchedule => ({
	...PAUSED_ITSELF,
	id,
	bot: { id, name: text },
	what: text,
	asked: `${text}, every weekday`,
	paused: { by: "failures", at: TODAY, problem: text },
});
const runSaying = (text: string) => ({
	id: "break",
	what: text,
	asked: text,
	due: TODAY,
	zone: LONDON,
	rule: FAILED.rule,
});
const scheduleForm = (schedule: TeamSchedule) => (
	<ScheduleForm schedule={schedule} here={LONDON} now={NOW} onCancel={noop} onSave={never} />
);
const zoneSelect = (value: string, here = LONDON) => (
	<ZoneSelect value={value} here={here} onValueChange={noop} />
);

interface Part {
	text?: (text: string) => ReactNode;
	count?: { show: (count: number) => ReactNode; typical: number };
	states?: Record<string, ReactNode>;
	page?: boolean;
}

function Bots({ text, count }: { text: string; count: number }) {
	const bots = names(count).map((id) => teamBot(text || "Bot", text, id));
	const home = useHome(bots[0]?.id ?? "ditto");
	return (
		<Home
			home={home}
			bots={bots}
			threads={count === 0 ? [] : [thread(text), { ...thread(text), id: "two" }]}
			account={account(text)}
			messages={
				<>
					<Said you>{text}</Said>
					<Said>{text}</Said>
				</>
			}
		/>
	);
}

const PARTS: Record<string, Part> = {
	button: {
		text: (text) => (
			<div className="flex flex-wrap gap-2">
				{(["default", "outline", "secondary", "ghost", "destructive", "link"] as const).map(
					(variant) => (
						<Button key={variant} variant={variant}>
							{text}
						</Button>
					),
				)}
			</div>
		),
		states: {
			Loading: <Button loading>Create bot</Button>,
			Disabled: (
				<div className="flex flex-wrap gap-2">
					<Button disabled>Create bot</Button>
					<Button disabled size="sm">
						Save
					</Button>
					<Button disabled variant="destructive">
						Delete
					</Button>
				</div>
			),
		},
	},
	badge: { text: (text) => <Badge>{text}</Badge> },
	card: {
		text: (text) => (
			<Card>
				<CardPanel>
					<CardHeader>
						<CardTitle>{text}</CardTitle>
						<CardDescription>{text}</CardDescription>
					</CardHeader>
					<CardContent>{text}</CardContent>
				</CardPanel>
				<CardFooter>
					<Button>{text}</Button>
				</CardFooter>
			</Card>
		),
	},
	"scheduled-run": {
		text: (text) => (
			<ScheduledRunCard
				run={runSaying(text)}
				reply={text}
				running={false}
				failure={text}
				stillThere={scheduleSaying(text)}
				isNewestPaused
				doors={doors}
				now={NOW}
			/>
		),
		states: {
			Running: (
				<ScheduledRunCard
					run={runSaying("Sum up the email")}
					reply=""
					running
					doors={doors}
					now={NOW}
				/>
			),
			Skipped: <SkippedRunCard schedule={SKIPPED} doors={doors} now={NOW} />,
		},
	},
	schedules: {
		text: (text) => (
			<AllSchedules
				read={{
					schedules: [scheduleSaying(text)],
					missing: [{ id: "missing", name: text }],
				}}
				here={NEW_YORK}
				now={NOW}
				doors={doors}
				onRetry={noop}
			/>
		),
		count: {
			typical: 4,
			show: (count) => (
				<BotSchedules
					bot="Ditto"
					schedules={names(count, "Sum up the email").map((name) => scheduleSaying(name, name))}
					here={LONDON}
					now={NOW}
					doors={doors}
					onRetry={noop}
				/>
			),
		},
		states: {
			"Every state": (
				<BotSchedules
					bot="Ditto"
					schedules={EVERY_STATE}
					here={LONDON}
					now={NOW}
					doors={doors}
					onRetry={noop}
				/>
			),
		},
	},
	"paused-schedule": {
		text: (text) => <PausedScheduleCard schedule={scheduleSaying(text)} doors={doors} now={NOW} />,
		states: {
			Settled: (
				<PausedScheduleCard
					schedule={PAUSED_ITSELF}
					settled={TEXTS["Several sentences"]}
					doors={doors}
					now={NOW}
				/>
			),
		},
	},
	"schedule-form": {
		text: (text) => scheduleForm(scheduleSaying(text)),
		count: {
			typical: 3,
			show: (count) =>
				scheduleForm({
					...PAUSED_ITSELF,
					when: {
						kind: "repeats",
						rule: {
							every: "month",
							monthDays: Array.from({ length: Math.min(count, 31) }, (_, at) => at + 1),
							times: Array.from(
								{ length: Math.min(count, 23) },
								(_, hour) => `${String(hour).padStart(2, "0")}:00`,
							),
						},
					},
				}),
		},
	},
	"zone-select": {
		states: {
			Typical: zoneSelect(LONDON),
			"Longest name": zoneSelect("America/Argentina/ComodRivadavia", NEW_YORK),
			"Same time under two names": zoneSelect("Asia/Calcutta", "Asia/Kolkata"),
		},
	},
	field: {
		text: (text) => <Field label={text} hint={text} name="field" defaultValue={text} />,
		states: {
			Error: (
				<Field
					label="Email address"
					name="error"
					defaultValue={LONG_WORD}
					error={TEXTS["Several sentences"]}
				/>
			),
			Disabled: <Field label="Email address" name="disabled" defaultValue="ada@acme.co" disabled />,
		},
	},
	input: {
		text: (text) => (
			<div className="flex flex-col gap-3">
				<Input aria-label="Input" defaultValue={text} placeholder="Placeholder" />
				<Textarea aria-label="Textarea" defaultValue={text} placeholder="Placeholder" />
				<SearchField label="Search" value={text} onChange={noop} />
			</div>
		),
		states: {
			Disabled: (
				<div className="flex flex-col gap-3">
					<Input aria-label="Disabled" disabled defaultValue="Typed" />
					<Textarea aria-label="Disabled area" disabled defaultValue="Typed" />
				</div>
			),
			Error: <Input aria-label="Invalid" aria-invalid defaultValue="nope" />,
		},
	},
	controls: {
		text: (text) => (
			<div className="flex flex-col items-start gap-3">
				<Label>
					<Checkbox defaultChecked /> {text}
				</Label>
				<Label>
					<Switch defaultChecked /> {text}
				</Label>
				<Kbd>⌘K</Kbd>
				<Avatar>
					<AvatarFallback>{text.slice(0, 2)}</AvatarFallback>
				</Avatar>
				<Skeleton className="h-4 w-32" />
			</div>
		),
		states: {
			Disabled: (
				<div className="flex items-center gap-3">
					<Checkbox disabled aria-label="Off" />
					<Checkbox disabled defaultChecked aria-label="On" />
					<Switch disabled aria-label="Off" />
					<Switch disabled defaultChecked aria-label="On" />
				</div>
			),
		},
	},
	otp: {
		states: Object.fromEntries(
			["", "123", "123456"].map((value) => [
				`${value.length} digits`,
				<InputOTP key={value} maxLength={6} value={value} onChange={noop} aria-label="Code">
					{names(6).map((name, at) => (
						<InputOTPSlot key={name} index={at} />
					))}
				</InputOTP>,
			]),
		),
	},
	select: {
		text: (text) => (
			<Select defaultValue={text || "none"} items={{ [text || "none"]: text }}>
				<SelectTrigger aria-label="Choice">
					<SelectValue />
				</SelectTrigger>
				<SelectContent>
					<SelectItem value={text || "none"}>{text}</SelectItem>
				</SelectContent>
			</Select>
		),
	},
	tabs: {
		text: (text) => (
			<Tabs defaultValue="1">
				<TabsList>
					<TabsTrigger value="1">{text}</TabsTrigger>
					<TabsTrigger value="2">Files</TabsTrigger>
				</TabsList>
			</Tabs>
		),
		count: {
			typical: 3,
			show: (count) => (
				<Tabs defaultValue="Tab 1">
					<TabsList>
						{names(count, "Tab").map((name) => (
							<TabsTrigger key={name} value={name}>
								{name}
							</TabsTrigger>
						))}
					</TabsList>
				</Tabs>
			),
		},
	},
	toast: {
		text: (text) => (
			<Button
				variant="outline"
				className="max-w-full"
				onClick={() => toast({ message: text, description: text, lifetime: 60_000 })}
			>
				Show toast
			</Button>
		),
	},
	"page-header": { text: (text) => <PageHeader title={text}>{text}</PageHeader> },
	"empty-pane": {
		text: (text) => (
			<EmptyPane
				art={<GhostLines widths={["80%", "50%"]} />}
				title={text}
				action={<Button>{text}</Button>}
			>
				{text}
			</EmptyPane>
		),
	},
	bubbles: {
		text: (text) => (
			<div className="flex flex-col gap-3">
				<Said you>{text}</Said>
				<Said>{text}</Said>
				<QueuedBubble onSteer={noop}>{text}</QueuedBubble>
				<SteeredBubble name={text}>{text}</SteeredBubble>
				<UnsentNotice name={text} count={2} onDismiss={noop} />
			</div>
		),
	},
	exchange: {
		text: (text) => (
			<MessageScrollerProvider>
				<MessageScroller>
					<ExchangeItem
						exchange={{ id: "one", message: text, caption: text, replies: [text, text] }}
					/>
				</MessageScroller>
			</MessageScrollerProvider>
		),
		count: {
			typical: 2,
			show: (count) => (
				<MessageScrollerProvider>
					<MessageScroller>
						<ExchangeItem
							exchange={{ id: "many", message: "Draft it", replies: names(count, "Reply") }}
						/>
					</MessageScroller>
				</MessageScrollerProvider>
			),
		},
	},
	"thread-messages": {
		text: (text) => (
			<GroupThreadMessages
				items={[
					{ id: "1", kind: "message", from: teamBot(text), at: "10:06 AM", text },
					{ id: "2", kind: "message", from: teamBot(text), at: "10:06 AM", text },
					{ id: "3", kind: "note", at: "10:07 AM", text },
					{ id: "4", kind: "message", from: "owner", at: "10:09 AM", text },
				]}
				stop={{ kind: "depth", bot: teamBot(text), at: "10:12 AM", task: text, max: 4 }}
			/>
		),
		states: {
			Hops: (
				<ThreadStopped
					stop={{
						kind: "hops",
						bot: teamBot(LONG_WORD),
						with: teamBot(LONG_WORD),
						at: "1:00 PM",
						count: 20,
					}}
				/>
			),
		},
	},
	"thread-tile": {
		count: {
			typical: 3,
			show: (count) => (
				<ThreadTile members={names(count).map((name) => teamBot(name))} className="size-12" />
			),
		},
	},
	"thread-without-bots": {
		text: (text) => <ThreadWithoutBots bots={[teamBot(text), teamBot("Writer")]} onAdd={noop} />,
		count: {
			typical: 3,
			show: (count) => (
				<ThreadWithoutBots bots={names(count).map((name) => teamBot(name))} onAdd={noop} />
			),
		},
	},
	"approval-request": {
		text: (text) => (
			<ApprovalRequest
				approval={{
					bot: text,
					status: "pending",
					action: { kind: "shell", command: text },
				}}
				task={text}
				onAnswer={never}
			/>
		),
		states: Object.fromEntries(
			(["approved", "used", "declined", "expired", "withdrawn"] as const).map((status) => [
				status,
				<ApprovalRequest
					key={status}
					approval={{ bot: "writer", status, action: { kind: "shell", command: LONG_WORD } }}
					task="Ship it"
					onAnswer={never}
				/>,
			]),
		),
	},
	"site-request": {
		text: (text) => (
			<SiteRequest
				request={{
					host: text,
					url: `https://${text}`,
					status: "pending",
				}}
				task={text}
				sets={SITE_SET_CHOICES}
				onAnswer={never}
				onUndo={never}
				onReadList={async () => "No sites in that."}
			/>
		),
		states: {
			Declined: (
				<SiteRequest
					request={{ host: `${LONG_WORD}.example.com`, status: "declined" }}
					task="Ship it"
					sets={SITE_SET_CHOICES}
					onAnswer={never}
					onUndo={never}
					onReadList={async () => "No sites in that."}
				/>
			),
		},
	},
	"app-request": {
		text: (text) => (
			<div className="flex flex-col gap-4">
				<AppApprovalRequest
					approval={{ change: change(text), status: "pending" }}
					bot={text}
					onAnswer={never}
				/>
				<UncertainAppRequest
					uncertain={{ change: change(text), sentAt: "2:10 PM", risk: text, status: "waiting" }}
					onAnswer={never}
				/>
				<ReconnectRequest
					request={{ app: { ...GITHUB, name: text }, who: text, status: "waiting" }}
					bot={text}
					onAnswer={never}
				/>
				<MissingApp app={shown(text)} bot={text} accounts={2} onOpen={noop} />
			</div>
		),
		count: {
			typical: 3,
			show: (count) => (
				<AppApprovalRequest
					approval={{ change: change("Label", count), status: "pending" }}
					bot="Support"
					onAnswer={never}
				/>
			),
		},
	},
	"push-request": {
		text: (text) => (
			<div className="flex flex-col gap-4">
				<PushApprovalRequest
					approval={{ push: push(text), status: "pending" }}
					app={GITHUB}
					bot={text}
					onAnswer={never}
				/>
				<UncertainPushRequest
					uncertain={{ push: push(text), sentAt: "2:34 PM", status: "missing" }}
					app={GITHUB}
					onAnswer={never}
				/>
				<WorkflowPushRefused
					refused={{ workflowFiles: [text], patch: { name: text, bytes: 3_481, link: "#" } }}
					bot={text}
				/>
				<PullRequestLink pull={{ repository: text, number: 214, title: text, url: "#" }} />
			</div>
		),
		count: {
			typical: 3,
			show: (count) => (
				<PushApprovalRequest
					approval={{ push: push("Fix it", count), status: "pending" }}
					app={GITHUB}
					bot="Ditto"
					onAnswer={never}
				/>
			),
		},
	},
	"app-use": {
		text: (text) => (
			<div className="flex flex-col items-start gap-2">
				{(["working", "done", "failed", "earlier"] as const).map((phase) => (
					<AppUseChip
						key={phase}
						use={{
							app: shown(text),
							who: text,
							kind: "read",
							phase,
							steps: [text, text],
							at: "9:12 AM",
							problem: text,
						}}
					/>
				))}
			</div>
		),
	},
	"app-tile": {
		text: (text) => <AppTile app={shown(text)} size={48} />,
	},
	"uncertain-card": {
		text: (text) => (
			<UncertainCard
				action={{ what: text, happened: text, risk: text, status: "waiting" }}
				onAnswer={never}
			/>
		),
	},
	"task-notice": {
		text: (text) => (
			<div className="flex flex-col gap-3">
				{(["running", "approval", "verified", "failed"] as const).map((phase) => (
					<TaskNotice key={phase} task={task(text, phase)} time="2:05 PM" onAnswer={noop} />
				))}
			</div>
		),
	},
	"task-pill": {
		text: (text) => (
			<TaskPill tasks={[task(text, "running")]} open={false} onOpenChange={noop} onCancel={never} />
		),
		count: {
			typical: 2,
			show: (count) => (
				<TaskPill
					tasks={names(count, "Task").map((name, at) => task(name, "running", at))}
					open={false}
					onOpenChange={noop}
				/>
			),
		},
	},
	"work-threads": {
		text: (text) => (
			<WorkThreadCards
				threads={[
					{ id: "one", title: text, state: "running", minutes: 6, latest: text },
					{ id: "two", title: text, state: "failed", minutes: 6, failure: text },
					{
						id: "three",
						title: text,
						state: "completed",
						minutes: 6,
						result: {
							text,
							files: [{ name: text, bytes: 3_481, link: "#" }],
							appsRead: [{ ...appNamed("github"), name: text }],
						},
					},
				]}
				onOpen={noop}
				onStop={noop}
			/>
		),
		count: {
			typical: 3,
			show: (count) => (
				<WorkThreadCards
					threads={names(count, "Thread").map((title) => ({
						id: title,
						title,
						state: "running",
						minutes: 6,
					}))}
					onOpen={noop}
					onStop={noop}
				/>
			),
		},
	},
	"interruption-card": {
		text: (text) => (
			<InterruptionCard
				access={access(text)}
				interruption="Throttled"
				turnPair={{ connectionId: "oc", model: text }}
				defaultPair={{ connectionId: "oc-2", model: "Model A" }}
				onResume={noop}
			/>
		),
		states: Object.fromEntries(
			(["OutOfCredit", "Throttled", "Unavailable", "ReconnectNeeded", "Settled"] as const).map(
				(interruption) => [
					interruption,
					<InterruptionCard
						key={interruption}
						access={access("Model A")}
						interruption={interruption}
						turnPair={{ connectionId: "oc", model: "Model A" }}
						defaultPair={{ connectionId: "oc-2", model: "Model A" }}
						settledPair={{ connectionId: "oc-2", model: LONG_WORD }}
						onResume={noop}
						onCheck={noop}
					/>,
				],
			),
		),
	},
	"model-connections": {
		text: (text) => modelConnections(text, 4),
		count: { show: (count) => modelConnections("Studio server", count), typical: 4 },
	},
	"model-checklist": {
		text: (text) => (
			<ModelChecklist
				value={[{ id: text, contextWindow: 1_000_000 }]}
				onChange={noop}
				listed={names(3, text)}
			/>
		),
		count: {
			show: (count) => (
				<ModelChecklist value={[]} onChange={noop} listed={names(count, "openai/gpt")} />
			),
			typical: 20,
		},
	},
	"included-models": {
		text: (text) => <IncludedModels month={month(text, 3)} ownModels />,
		count: {
			show: (count) => <IncludedModels month={month("Model", count)} ownModels={false} />,
			typical: 3,
		},
		states: {
			"Deployment limit and no account limit": (
				<IncludedModels
					month={{ ...month("Model", 3), limit: undefined, reached: "deployment" }}
					ownModels
				/>
			),
			"No limit and everything down": (
				<IncludedModels
					month={{
						...month("Model", 0),
						limit: undefined,
						models: [{ id: "c", name: "Model C", unavailable: true }],
					}}
					ownModels
				/>
			),
			"Very large amounts": (
				<IncludedModels
					month={{ ...month("Model", 1), used: 1_234_567_890_000, limit: 9_999_999_990_000 }}
					ownModels
				/>
			),
		},
	},
	"included-interruption": {
		text: (text) => (
			<IncludedInterruption
				model={text}
				stop={{ cause: "account", resetsAt: new Date("2027-01-01T00:00:00Z") }}
				resumePair={text}
				onResume={noop}
				onCheck={noop}
			/>
		),
	},
	"idle-bots": {
		text: (text) => <IdleBotsSection on onChange={noop} lastTidied={text} />,
	},
	"action-rules": {
		text: (text) => (
			<ActionRulesSection
				rules={[
					{
						id: "one",
						kind: "shell",
						createdAt: "2026-12-01T00:00:00Z",
						pattern: text,
						effect: "allow",
					},
				]}
				onAdd={async () => undefined}
				onRemove={noop}
				initialAdding
			/>
		),
		count: {
			typical: 4,
			show: (count) => (
				<ActionRulesSection
					rules={names(count, "npm run").map((command) => ({
						id: command,
						kind: "shell" as const,
						createdAt: "2026-12-01T00:00:00Z",
						pattern: command,
						effect: "deny" as const,
					}))}
					onAdd={async () => undefined}
					onRemove={noop}
				/>
			),
		},
		states: {
			Loading: <ActionRulesSection rules={null} onAdd={async () => undefined} onRemove={noop} />,
		},
	},
	"approved-sites": {
		text: (text) => (
			<ApprovedSitesSection
				sites={sites(text)}
				onAdd={never}
				onRemoveSite={never}
				onRemoveSet={never}
				onLeaveEverySite={never}
			/>
		),
		count: {
			typical: 4,
			show: (count) => (
				<ApprovedSitesSection
					sites={{ ...sites("site.example", count), sets: [] }}
					onAdd={never}
					onRemoveSite={never}
					onRemoveSet={never}
					onLeaveEverySite={never}
				/>
			),
		},
		states: {
			Loading: (
				<ApprovedSitesSection
					sites={undefined}
					onAdd={never}
					onRemoveSite={never}
					onRemoveSet={never}
					onLeaveEverySite={never}
				/>
			),
		},
	},
	"memory-share": {
		text: (text) => (
			<div className="flex flex-col gap-3">
				{(["pending", "shared", "undone"] as const).map((state) => (
					<ShareCard
						key={state}
						state={state}
						preference={text}
						from={text}
						onView={noop}
						onUndo={noop}
						onShareAgain={noop}
					/>
				))}
				<MemoryReceipt name={text} onView={noop} />
				<ProfileCaption how={text} onView={noop} />
			</div>
		),
	},
	"memory-facts": {
		text: (text) => <Facts text={text} count={3} />,
		count: { typical: 5, show: (count) => <Facts text="Marco reviews billing." count={count} /> },
	},
	"bot-apps": {
		text: (text) => <BotAppsPart text={text} count={2} />,
		count: { typical: 3, show: (count) => <BotAppsPart text="GitHub" count={count} /> },
	},
	"published-files": {
		text: (text) => (
			<PublishedFiles
				files={[
					{ name: `${text}.csv`, bytes: 2100, link: "#1" },
					{ name: `${text}.md`, bytes: 0, link: "#2", deleted: true },
				]}
			/>
		),
		count: {
			typical: 3,
			show: (count) => (
				<PublishedFiles
					files={names(count, "report").map((name) => ({ name, bytes: 4200, link: name }))}
				/>
			),
		},
	},
	"files-panel": {
		text: (text) => (
			<div className="flex h-96 flex-col px-4">
				<FilesPanel files={[file(text), file(text, 1)]} onDelete={async () => false} />
			</div>
		),
		count: {
			typical: 7,
			show: (count) => (
				<div className="flex h-96 flex-col px-4">
					<FilesPanel
						files={names(count, "report").map((name, at) => file(name, at + 2))}
						onDelete={async () => false}
					/>
				</div>
			),
		},
		states: {
			Loading: (
				<div className="flex h-96 flex-col px-4">
					<FilesPanel files={undefined} onDelete={async () => false} />
				</div>
			),
			Error: (
				<div className="flex h-96 flex-col px-4">
					<FilesPanel files={undefined} failed onRetry={noop} onDelete={async () => false} />
				</div>
			),
		},
	},
	screen: {
		text: (text) => (
			<div className="flex flex-col gap-3">
				<ScreenFrame caption={<ScreenCaption busy>{text}</ScreenCaption>}>
					<MockScreen page="writer" />
				</ScreenFrame>
				<ScreenFrame>
					<ScreenTaken
						bot={teamBot(text)}
						by={teamBot(text, text, "by")}
						why="idle"
						onWatch={noop}
						onShared={noop}
					/>
				</ScreenFrame>
				<ScreenFrame>
					<ScreenWait bot={teamBot(text)} holders={[teamBot(text, text, "by")]} waited={81} />
				</ScreenFrame>
				<ScreenFrame>
					<ScreenWaitEnded bot={teamBot(text)} onShared={noop} />
				</ScreenFrame>
			</div>
		),
	},
	"computer-panel": {
		text: (text) => (
			<div className="h-[48rem] p-4">
				<ComputerPanel
					name={text}
					running
					using={[text, "Writer"]}
					power={{
						moving: undefined,
						confirming: false,
						losing: [],
						onStart: noop,
						onStop: noop,
						onStopAnyway: noop,
						onKeepRunning: noop,
					}}
					screen={
						<ScreenFrame
							caption={<ScreenCaption>{`${text}’s screen · watching only`}</ScreenCaption>}
						>
							<MockScreen page="writer" />
						</ScreenFrame>
					}
					tabs={sampleTabs(text)}
					onOpenSettings={noop}
				/>
			</div>
		),
	},
	"computer-power": {
		text: (text) => <ComputerPowerControl running using={[text, "Writer"]} />,
		states: {
			Running: <ComputerPowerControl running />,
			Stopped: <ComputerPowerControl running={false} />,
		},
	},
	hoodie: { states: { Typical: <HoodieSetting name="Writer" /> } },
	auth: {
		states: {
			"Sign in": <SignInForm onEmail={noop} onProvider={noop} />,
			"Sign up": <SignUpForm onEmail={noop} onProvider={noop} />,
			"Long address": (
				<CodeStep
					email={`${LONG_WORD}@example.com`}
					onChangeEmail={noop}
					status={{ kind: "invalid", attemptsLeft: 2 }}
					submitLabel="Sign in"
					onSubmit={noop}
					onResend={noop}
				/>
			),
		},
	},
	desk: {
		text: (text) => (
			<Desk
				requests={requests(text)}
				onAnswer={never}
				onReadList={async () => ""}
				onOpenConversation={noop}
			/>
		),
		count: {
			typical: 2,
			show: (count) => (
				<Desk
					requests={requests("Ship it", count)}
					onAnswer={never}
					onReadList={async () => ""}
					onOpenConversation={noop}
				/>
			),
		},
	},
	timeline: {
		text: (text) => (
			<TeamTimeline days={days(text)} owner={account(text)} onOpen={noop} onMessageDitto={noop} />
		),
		count: {
			typical: 4,
			show: (count) => (
				<TeamTimeline
					days={days("Ship it", count)}
					owner={account("Ada")}
					onOpen={noop}
					onMessageDitto={noop}
				/>
			),
		},
	},
	apps: {
		page: true,
		text: (text) => <AppsPart text={text} count={4} />,
		count: { typical: 40, show: (count) => <AppsPart text="App" count={count} /> },
	},
	settings: {
		page: true,
		text: (text) => (
			<SettingsView
				account={account(text)}
				section="account"
				onLink={noop}
				onSignOut={noop}
				onOpen={noop}
			/>
		),
	},
	sidebar: {
		page: true,
		text: (text) => <Crowded text={text} count={7} />,
		count: { typical: 7, show: (count) => <Crowded text="Writer" count={count} /> },
		states: {
			"Huge counts": <Crowded text="Writer" count={7} pending={123_456} />,
			"Every bot waiting": <Crowded text="Writer" count={7} states={["waiting"]} />,
			"No reply yet": <Crowded text="Writer" count={7} isLoading />,
		},
	},
	workspace: {
		page: true,
		text: (text) => <Bots text={text} count={3} />,
		count: { typical: 5, show: (count) => <Bots text="Writer" count={count} /> },
		states: {
			Loading: <WorkspacePending />,
			Error: <WorkspaceFailed retrying={false} onRetry={noop} />,
			Retrying: <WorkspaceFailed retrying onRetry={noop} />,
			"Not found": <NotFound />,
		},
	},
};

const BOT_STATES: readonly BotState[] = ["waiting", "working", "failed", "paused"];

function Crowded({
	text,
	count,
	pending = count,
	states = BOT_STATES,
	isLoading,
}: {
	text: string;
	count: number;
	pending?: number;
	states?: readonly BotState[];
	isLoading?: boolean;
}) {
	const [open, setOpen] = useState("");
	const place = (id: string) => ({ open: open === id, onOpen: () => setOpen(id) });
	const bots = names(count).map((id) => teamBot(text, text, id));
	const shown = [...bots.map(({ id }) => id), "bot-break"].map((id, at) => [
		id,
		{ state: states[at % states.length] ?? "working", about: text },
	]);
	return (
		<WorkspaceView
			account={account(text)}
			workspace={{
				workspaceId: "ws-break",
				chiefOfStaff: { id: "bot-break", name: "Ditto" },
				computer: "stopped",
			}}
			sidebarPinned
			panelOpen={false}
			onPanelOpenChange={noop}
			onSignOut={noop}
			bots={isLoading ? undefined : bots}
			activity={isLoading ? undefined : Object.fromEntries(shown)}
			unread={isLoading ? undefined : bots.map(({ id }) => id)}
			activeBot={open}
			onSelectBot={(id) => setOpen(id ?? "")}
			threads={{
				list: names(count, "Thread").map((id) => ({
					id,
					name: text,
					members: bots.slice(0, 3),
					last: { from: teamBot(text), text },
				})),
				active: open,
				onSelect: setOpen,
				onNew: noop,
			}}
			desk={{ pending, ...place("desk") }}
			timeline={place("timeline")}
			apps={{ trouble: text || undefined, ...place("apps") }}
		/>
	);
}

function Facts({ text, count }: { text: string; count: number }) {
	return (
		<MemoryFacts
			name={text}
			memory={{
				facts: facts(text, count),
				edit: noop,
				restore: noop,
				confirm: noop,
				forget: noop,
				undo: noop,
			}}
			onShowSource={noop}
		/>
	);
}

function BotAppsPart({ text, count }: { text: string; count: number }) {
	return (
		<BotApps
			bot={text}
			apps={botApps(text, count)}
			initialOpen
			onSwitch={never}
			onRepository={never}
			onReloadRepositories={noop}
			onOpenApps={noop}
		/>
	);
}

function AppsPart({ text, count }: { text: string; count: number }) {
	return (
		<div className="h-dvh">
			<AppsPage
				team={names(count).map((id) => teamBot(text, text, id))}
				repositoriesOf={() => ({ chosen: [], available: [`acme/${text}`] })}
				catalogue={{
					state: "ready",
					apps: names(count, text).map((name, at) => ({
						...(APPS[at % APPS.length] ?? appNamed("github")),
						id: name,
						name,
						what: text,
						kind: at % 2 ? text || "Other" : "Tasks",
					})),
				}}
				connections={count === 0 ? [] : [connection(text), connection(text, "one-1")]}
				unrevoked={[]}
				onConnect={never}
				onReconnect={never}
				onDisconnect={async () => ({ revoked: true })}
				onName={never}
				onSwitch={never}
				onRepository={never}
				onReadRepositories={async () => {}}
				onSeenUnrevoked={never}
				onRemoveRule={never}
				onReload={noop}
			/>
		</div>
	);
}

interface Scenario {
	label: string;
	width: string;
	content: ReactNode;
}

function scenariosOf({ text, count, states }: Part): Scenario[] {
	const column = "w-full max-w-2xl";
	const typical = (value: TextScenario) => text?.(TEXTS[value]);
	const inside = typical("Typical") ?? count?.show(count.typical) ?? Object.values(states ?? {})[0];
	return [
		...(Object.keys(TEXTS) as TextScenario[]).flatMap((label) =>
			text ? [{ label, width: column, content: typical(label) }] : [],
		),
		...(count
			? [0, 1, count.typical, count.typical * 10].map((many) => ({
					label: `${many} items`,
					width: column,
					content: count.show(many),
				}))
			: []),
		...Object.entries(states ?? {}).map(([label, content]) => ({ label, width: column, content })),
		{ label: "320px container", width: "w-80", content: inside },
		...(text
			? [
					{
						label: "320px container, several sentences",
						width: "w-80",
						content: typical("Several sentences"),
					},
					{
						label: "320px container, unbreakable string",
						width: "w-80",
						content: typical("One unbreakable string"),
					},
				]
			: []),
		{ label: "Squeezed by a sibling", width: "squeezed", content: inside },
		{ label: "Very wide container", width: "w-[1800px]", content: inside },
	];
}

const PART_NAMES = Object.keys(PARTS);
const DEFAULT_PART = "button";

export const Route = createFileRoute("/design_/break")({
	head: () => ({ meta: [{ title: "Break harness · Ditto" }] }),
	validateSearch: (search): { part: string; at?: number } => ({
		part: typeof search.part === "string" ? search.part : DEFAULT_PART,
		...(Number.isInteger(search.at) && { at: Number(search.at) }),
	}),
	component: BreakHarness,
});

function BreakHarness() {
	const { part: askedPart, at } = Route.useSearch();
	const part = PART_NAMES.find((name) => name === askedPart) ?? DEFAULT_PART;
	const shownPart = PARTS[part];
	if (!shownPart) return null;
	const scenarios = scenariosOf(shownPart);
	const one = at === undefined ? undefined : scenarios[at];
	if (shownPart.page && one) return <div key={`${part}-${at}`}>{one.content}</div>;
	return (
		<main className="flex flex-col gap-8 px-4 py-8">
			<nav aria-label="Components" className="flex flex-wrap gap-2">
				{PART_NAMES.map((name) => (
					<Link
						key={name}
						to="/design/break"
						search={{ part: name }}
						aria-current={name === part ? "page" : undefined}
						className="text-ink/70 aria-[current=page]:text-ink"
					>
						{name}
					</Link>
				))}
			</nav>
			<PageHeader title={part}>
				{scenarios.length} scenarios. Toggle dark mode, zoom and reduced motion yourself.
			</PageHeader>
			{shownPart.page ? (
				<ul className="flex flex-col gap-2">
					{scenarios.map(({ label }, index) => (
						<li key={label}>
							<Link to="/design/break" search={{ part, at: index }} className="text-accent">
								{label}
							</Link>
						</li>
					))}
				</ul>
			) : (
				scenarios.map(({ label, width, content }) => (
					<section
						key={`${part}-${label}`}
						aria-label={label}
						className="relative flex min-w-0 flex-col gap-2 overflow-x-auto"
					>
						<p className="text-caption text-ink/70">{label}</p>
						{width === "squeezed" ? (
							<div className="flex w-full max-w-2xl gap-4">
								<div className="w-2/5 shrink-0 rounded-lg bg-ink/6" />
								<div data-scenario={label} className="min-w-0 flex-1">
									{content}
								</div>
							</div>
						) : (
							<div data-scenario={label} className={width}>
								{content}
							</div>
						)}
					</section>
				))
			)}
		</main>
	);
}
