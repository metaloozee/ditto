import { ArrowRight01Icon, Cancel01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useEffect, useRef } from "react";

import {
	AppApprovalRequest,
	type ReconnectAnswer,
	ReconnectRequest,
	UncertainAppRequest,
} from "#/components/app-requests.tsx";
import { ApprovalRequest, type ApprovalState } from "#/components/approval-request.tsx";
import { EmptyPane, GhostLines } from "#/components/empty-pane.tsx";
import { Hoodie, useFace } from "#/components/hoodie.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { PushApprovalRequest, UncertainPushRequest } from "#/components/push-requests.tsx";
import {
	PausedScheduleCard,
	type ScheduleDoors,
	type TeamSchedule,
} from "#/components/schedules.tsx";
import {
	type PrivateCodeAtRisk,
	type SiteRequestState,
	SITE_SET_CHOICES,
	SiteRequest,
} from "#/components/site-request.tsx";
import { UncertainCard } from "#/components/tasks.tsx";
import { Button } from "#/components/ui/button.tsx";
import { toast } from "#/components/ui/toast.tsx";
import type { Decision } from "#/lib/approvals.ts";
import type {
	AppApproval,
	ReconnectRequestState,
	ShownApp,
	UncertainAppChange,
} from "#/lib/apps.ts";
import { cn } from "#/lib/cn.ts";
import type { PushApproval, UncertainPush } from "#/lib/pushes.ts";
import { FAILURES_SPELLED } from "#/lib/schedule-words.ts";
import type { UncertainAction, UncertainAnswer } from "#/lib/tasks.ts";
import { minutesInWords } from "#/lib/work-threads.ts";
import type { ReadSiteList, SiteAnswer, SiteAnsweredVia } from "#/workspace-rpc.ts";

export interface DeskAnswer {
	label: string;
	where: SiteAnsweredVia;
	bot?: string;
	at: string;
	lost?: string;
}

interface Conversation {
	id: string;
	name: string;
}

interface Base {
	id: string;
	bot: { id: string; name: string; face: React.ReactNode };
	conversation?: Conversation;
	workThread?: string;
	task: string;
	waited: number;
	answered?: DeskAnswer;
}

interface PausedOnDesk {
	kind: "schedule";
	schedule: TeamSchedule;
	since: string;
	now: number;
	doors: ScheduleDoors<TeamSchedule>;
}

export type DeskRequest = Base &
	(
		| { kind: "approval"; approval: ApprovalState }
		| { kind: "site"; site: SiteRequestState }
		| { kind: "uncertain"; uncertain: UncertainAction }
		| { kind: "app-change"; approval: AppApproval }
		| { kind: "app-uncertain"; uncertain: UncertainAppChange }
		| { kind: "push"; approval: PushApproval; app: ShownApp }
		| { kind: "push-uncertain"; uncertain: UncertainPush; app: ShownApp }
		| { kind: "reconnect"; reconnect: ReconnectRequestState }
		| PausedOnDesk
	);

export type DeskDecision =
	| { kind: "approval"; decision: Decision }
	| { kind: "site"; answer: SiteAnswer }
	| { kind: "undo-site" }
	| { kind: "uncertain"; decision: UncertainAnswer }
	| { kind: "reconnect"; answer: ReconnectAnswer };

export interface DeskHandlers {
	onAnswer: (id: string, decision: DeskDecision) => Promise<string | undefined>;
	onReadList: (text: string, id: string) => Promise<ReadSiteList | string>;
	onReadPrivateCode?: (askedBy: string) => Promise<PrivateCodeAtRisk | null>;
	onOpenConversation: (bot: string) => void;
	onOpenWorkThread?: (id: string) => void;
	onOpenApps?: (bot: string) => void;
}

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

const conversationOf = (bot: string) => `${bot}’s conversation`;

const cardIn = (request: DeskRequest): Conversation => request.conversation ?? request.bot;

function whereOf(request: DeskRequest) {
	const { where, bot } = request.answered ?? {};
	if (where === "settings") return "in Settings";
	if (where === "desk") return "on the Desk";
	if (request.workThread && !bot) return "in the thread";
	return `in ${conversationOf(bot ?? cardIn(request).name)}`;
}

function allowed(request: DeskRequest) {
	switch (request.kind) {
		case "approval":
			return request.approval.status === "used" || request.approval.status === "approved";
		case "app-change":
			return ["used", "approved"].includes(request.approval.status) && !request.approval.tooLate;
		case "push":
			return request.approval.status === "used" || request.approval.status === "approved";
		case "site":
			return request.site.status === "allowed";
		case "schedule":
			return true;
		case "reconnect":
			return request.reconnect.status === "reconnected";
		case "uncertain":
		case "app-uncertain":
		case "push-uncertain":
			return request.uncertain.status === "once";
	}
}

function standing(request: DeskRequest) {
	const { answered, waited } = request;
	if (request.kind === "schedule") {
		return answered ? `Settled ${whereOf(request)} · ${answered.at}` : `Paused ${request.since}`;
	}
	return answered
		? `Answered ${whereOf(request)} · ${answered.at}`
		: `Waiting ${minutesInWords(waited)}`;
}

function waitingInWords(waiting: readonly DeskRequest[]) {
	const paused = waiting.filter(({ kind }) => kind === "schedule").length;
	const asked = waiting.length - paused;
	const pausedThemselves = `${plural(paused, "schedule")} paused ${paused === 1 ? "itself" : "themselves"}`;
	if (asked === 0) return `${pausedThemselves} after ${FAILURES_SPELLED} failed runs.`;
	const waits = `${plural(asked, "request")} from your bots ${asked === 1 ? "is" : "are"} waiting for you`;
	return paused === 0
		? `${waits}. Nothing runs until you answer.`
		: `${waits}, and ${pausedThemselves}.`;
}

function OpenWhereAsked({ request, handlers }: { request: DeskRequest; handlers: DeskHandlers }) {
	const { workThread, conversation, bot } = request;
	const { onOpenWorkThread, onOpenConversation } = handlers;
	const opensThread = workThread !== undefined && onOpenWorkThread !== undefined;
	return (
		<Button
			variant="link"
			size="xs"
			onClick={() =>
				opensThread ? onOpenWorkThread(workThread) : onOpenConversation(cardIn(request).id)
			}
			className="h-auto min-h-6 w-fit max-w-full touch-manipulation px-0 has-data-[icon=inline-end]:pr-0 max-md:min-h-11"
		>
			<span className="truncate">
				Open{" "}
				{opensThread ? (
					<>
						thread<span className="sr-only"> “{request.task}”</span>
					</>
				) : conversation && conversation.id !== bot.id ? (
					conversationOf(conversation.name)
				) : (
					<>
						<span className="sr-only">{bot.name}’s </span>conversation
					</>
				)}
			</span>
			<HugeiconsIcon icon={ArrowRight01Icon} aria-hidden data-icon="inline-end" />
		</Button>
	);
}

function RequestCard({ request, handlers }: { request: DeskRequest; handlers: DeskHandlers }) {
	const { onReadPrivateCode } = handlers;
	const answer = (decision: DeskDecision) => handlers.onAnswer(request.id, decision);
	if (request.kind === "approval") {
		return (
			<ApprovalRequest
				bare
				approval={request.approval}
				task={request.task}
				onAnswer={(decision) => answer({ kind: "approval", decision })}
			/>
		);
	}
	if (request.kind === "site") {
		return (
			<SiteRequest
				bare
				request={request.site}
				task={request.task}
				sets={SITE_SET_CHOICES}
				onAnswer={(given) => answer({ kind: "site", answer: given })}
				onUndo={() => answer({ kind: "undo-site" })}
				onReadList={(text) => handlers.onReadList(text, request.id)}
				onReadPrivateCode={onReadPrivateCode && (() => onReadPrivateCode(request.bot.name))}
			/>
		);
	}
	if (request.kind === "app-change") {
		return (
			<AppApprovalRequest
				bare
				approval={request.approval}
				bot={request.bot.name}
				onAnswer={(decision) => answer({ kind: "approval", decision })}
			/>
		);
	}
	if (request.kind === "app-uncertain") {
		return (
			<UncertainAppRequest
				bare
				uncertain={request.uncertain}
				onAnswer={(decision) => answer({ kind: "uncertain", decision })}
			/>
		);
	}
	if (request.kind === "push") {
		return (
			<PushApprovalRequest
				bare
				approval={request.approval}
				app={request.app}
				bot={request.bot.name}
				onAnswer={(decision) => answer({ kind: "approval", decision })}
			/>
		);
	}
	if (request.kind === "push-uncertain") {
		return (
			<UncertainPushRequest
				bare
				uncertain={request.uncertain}
				app={request.app}
				onAnswer={(decision) => answer({ kind: "uncertain", decision })}
			/>
		);
	}
	if (request.kind === "reconnect") {
		return (
			<ReconnectRequest
				bare
				request={request.reconnect}
				bot={request.bot.name}
				onAnswer={(given) => answer({ kind: "reconnect", answer: given })}
				onOpenApps={handlers.onOpenApps && (() => handlers.onOpenApps?.(request.bot.id))}
			/>
		);
	}
	if (request.kind === "schedule") {
		return (
			<PausedScheduleCard
				schedule={request.schedule}
				settled={request.answered?.label}
				now={request.now}
				doors={request.doors}
			/>
		);
	}
	return (
		<UncertainCard
			action={request.uncertain}
			onAnswer={(decision) => answer({ kind: "uncertain", decision })}
		/>
	);
}

function Entry({ request, handlers }: { request: DeskRequest; handlers: DeskHandlers }) {
	const { bot, task } = request;
	return (
		<li className="flex flex-col gap-3" aria-label={`${bot.name}, for “${task}”`}>
			<div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 sm:grid-cols-[auto_minmax(0,1fr)_auto]">
				<span className="size-10 *:size-full!">{bot.face}</span>
				<div className="flex flex-col">
					<h3 dir="auto" className="text-heading text-pretty wrap-anywhere">
						{task}
					</h3>
					<p className="flex flex-wrap gap-x-3 text-caption text-ink/70">
						<span className="min-w-0 wrap-anywhere">{bot.name}</span>
						<span className="tabular-nums">{standing(request)}</span>
					</p>
				</div>
				<span className="min-w-0 max-sm:col-start-2">
					<OpenWhereAsked request={request} handlers={handlers} />
				</span>
			</div>
			<RequestCard request={request} handlers={handlers} />
		</li>
	);
}

function AnsweredLine({ request, handlers }: { request: DeskRequest; handlers: DeskHandlers }) {
	const { answered } = request;
	if (!answered) return null;
	const good = allowed(request);
	return (
		<li className="flex items-start gap-3 py-2">
			<span
				aria-hidden
				className={cn(
					"grid size-6 shrink-0 place-items-center rounded-full",
					good ? "bg-ink/6 text-ink" : "bg-ink/6 text-ink/70",
				)}
			>
				<HugeiconsIcon icon={good ? Tick02Icon : Cancel01Icon} className="size-3.5" />
			</span>
			<div className="flex min-w-0 flex-1 flex-col gap-0">
				<p className="text-pretty">
					<span className="font-medium">{request.bot.name} · </span>
					{answered.label}
					<span className="text-ink/70"> for “{request.task}”</span>
				</p>
				<p className="text-caption text-ink/70 tabular-nums">{standing(request)}</p>
				<span className="pt-1">
					<OpenWhereAsked request={request} handlers={handlers} />
				</span>
			</div>
		</li>
	);
}

function useSeenWaiting(requests: readonly DeskRequest[]) {
	const seen = useRef(new Set<string>());
	for (const request of requests) if (!request.answered) seen.current.add(request.id);
	return seen.current;
}

function useLostRaceToasts(requests: readonly DeskRequest[]) {
	const told = useRef(new Set<string>());
	useEffect(() => {
		for (const request of requests) {
			const { answered } = request;
			if (!answered?.lost || told.current.has(request.id)) continue;
			told.current.add(request.id);
			toast({
				id: `desk-race-${request.id}`,
				message: "Already answered",
				description: `${answered.label} ${whereOf(request)} came first, so your “${answered.lost}” didn’t count.`,
			});
		}
	}, [requests]);
}

const HAPPY = 1;

function ClearedCards() {
	const { look } = useFace("Ditto");
	return (
		<div className="relative h-38 w-64">
			<span className="absolute start-1/2 top-0 size-12 -translate-x-1/2 rtl:translate-x-1/2">
				<Hoodie look={look} expression={HAPPY} />
			</span>
			<span className="absolute inset-x-8 top-11 h-16 rounded-xl border bg-ground" />
			<span className="absolute inset-x-4 top-14 h-16 rounded-xl border bg-ground" />
			<span className="absolute inset-x-0 top-17 flex h-20 items-center gap-3 rounded-xl border bg-surface px-4">
				<span className="grid size-10 shrink-0 place-items-center rounded-lg bg-ink/6 text-ink">
					<HugeiconsIcon icon={Tick02Icon} className="size-5" />
				</span>
				<GhostLines widths={["80%", "50%"]} />
			</span>
		</div>
	);
}

export function Desk({
	requests,
	...handlers
}: { requests: readonly DeskRequest[] } & DeskHandlers) {
	const seen = useSeenWaiting(requests);
	useLostRaceToasts(requests);
	const shown = requests.filter((request) => seen.has(request.id));
	const answered = requests.filter((request) => !seen.has(request.id) && request.answered);
	const waiting = shown.filter((request) => !request.answered);
	const oldest = [...shown].sort((a, b) => b.waited - a.waited);
	return (
		<div className="h-full overflow-y-auto overscroll-contain">
			<div className="mx-auto flex min-h-full w-full max-w-2xl flex-col gap-8 px-4 pb-[calc(3rem+env(safe-area-inset-bottom))] sm:px-8 md:pt-8">
				<PageHeader title="Desk" live>
					{waiting.length === 0
						? requests.length > 0 && "Nothing is waiting for you."
						: waitingInWords(waiting)}
				</PageHeader>
				{requests.length === 0 && (
					<EmptyPane art={<ClearedCards />} title="You’re all caught up">
						When a bot needs your OK, to open a site, run a command or change something in an app,
						it asks here and waits.
					</EmptyPane>
				)}
				{oldest.length > 0 && (
					<ul
						aria-label={
							oldest.some(({ kind }) => kind === "schedule")
								? "Requests and paused schedules"
								: "Requests"
						}
						className="flex flex-col gap-8"
					>
						{oldest.map((request) => (
							<Entry key={request.id} request={request} handlers={handlers} />
						))}
					</ul>
				)}
				{answered.length > 0 && (
					<section aria-labelledby="desk-answered" className="flex flex-col gap-2">
						<h3 id="desk-answered" className="flex items-baseline gap-2 text-heading">
							Answered
							<span className="text-caption font-normal text-ink/70 tabular-nums">
								{answered.length}
							</span>
						</h3>
						<ul className="flex flex-col">
							{answered.map((request) => (
								<AnsweredLine key={request.id} request={request} handlers={handlers} />
							))}
						</ul>
					</section>
				)}
			</div>
		</div>
	);
}
