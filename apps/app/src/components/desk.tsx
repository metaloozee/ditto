import { ArrowRight01Icon, Cancel01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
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
import {
	type SiteRequestState,
	SITE_SET_CHOICES,
	SiteRequest,
} from "#/components/site-request.tsx";
import { UncertainCard } from "#/components/tasks.tsx";
import { Button } from "#/components/ui/button.tsx";
import { toast } from "#/components/ui/toast.tsx";
import type { Decision } from "#/lib/approvals.ts";
import type { AppApproval, ReconnectRequestState, UncertainAppChange } from "#/lib/apps.ts";
import type { UncertainAction, UncertainAnswer } from "#/lib/tasks.ts";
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
	task: string;
	waited: number;
	answered?: DeskAnswer;
}

export type DeskRequest = Base &
	(
		| { kind: "approval"; approval: ApprovalState }
		| { kind: "site"; site: SiteRequestState }
		| { kind: "uncertain"; uncertain: UncertainAction }
		| { kind: "app-change"; approval: AppApproval }
		| { kind: "app-uncertain"; uncertain: UncertainAppChange }
		| { kind: "reconnect"; reconnect: ReconnectRequestState }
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
	onOpenConversation: (bot: string) => void;
	onOpenApps?: (bot: string) => void;
}

const waitedFor = (minutes: number) =>
	minutes < 60
		? `${minutes} min`
		: `${Math.floor(minutes / 60)} hr${minutes % 60 ? ` ${minutes % 60} min` : ""}`;

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

const conversationOf = (bot: string) => `${bot}’s conversation`;

const cardIn = (request: DeskRequest): Conversation => request.conversation ?? request.bot;

function whereOf(request: DeskRequest) {
	const { where, bot } = request.answered ?? {};
	if (where === "settings") return "in Settings";
	if (where === "desk") return "on the Desk";
	return `in ${conversationOf(bot ?? cardIn(request).name)}`;
}

function allowed(request: DeskRequest) {
	switch (request.kind) {
		case "approval":
			return request.approval.status === "used" || request.approval.status === "approved";
		case "app-change":
			return ["used", "approved"].includes(request.approval.status) && !request.approval.tooLate;
		case "site":
			return request.site.status === "allowed";
		case "reconnect":
			return request.reconnect.status === "reconnected";
		case "uncertain":
		case "app-uncertain":
			return request.uncertain.status === "once";
	}
}

function OpenConversation({ bot, onOpen }: { bot: Conversation; onOpen: (bot: string) => void }) {
	return (
		<Button
			variant="link"
			size="xs"
			onClick={() => onOpen(bot.id)}
			className="h-auto w-fit shrink-0 touch-manipulation px-0 has-data-[icon=inline-end]:pr-0"
		>
			Open {conversationOf(bot.name)}
			<HugeiconsIcon icon={ArrowRight01Icon} aria-hidden data-icon="inline-end" />
		</Button>
	);
}

function RequestCard({ request, handlers }: { request: DeskRequest; handlers: DeskHandlers }) {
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
	return (
		<UncertainCard
			action={request.uncertain}
			onAnswer={(decision) => answer({ kind: "uncertain", decision })}
		/>
	);
}

function Entry({ request, handlers }: { request: DeskRequest; handlers: DeskHandlers }) {
	const { answered } = request;
	return (
		<li className="flex flex-col gap-2" aria-label={`${request.bot.name}, for “${request.task}”`}>
			<p className="flex flex-wrap items-baseline justify-between gap-x-3 text-caption text-muted-foreground">
				<span className="text-pretty">For “{request.task}”</span>
				<span className="tabular-nums">
					{answered
						? `Answered ${whereOf(request)} · ${answered.at}`
						: `Waiting ${waitedFor(request.waited)}`}
				</span>
			</p>
			<RequestCard request={request} handlers={handlers} />
			{request.conversation && (
				<OpenConversation bot={request.conversation} onOpen={handlers.onOpenConversation} />
			)}
		</li>
	);
}

function AnsweredLine({
	request,
	onOpen,
}: {
	request: DeskRequest;
	onOpen: (bot: string) => void;
}) {
	const { answered } = request;
	if (!answered) return null;
	const good = allowed(request);
	return (
		<li className="flex items-start gap-3 py-2">
			<span
				aria-hidden
				className={cn(
					"grid size-6 shrink-0 place-items-center rounded-full",
					good ? "bg-success/15 text-success" : "bg-muted text-muted-foreground",
				)}
			>
				<HugeiconsIcon icon={good ? Tick02Icon : Cancel01Icon} className="size-3.5" />
			</span>
			<div className="flex min-w-0 flex-1 flex-col gap-0.5">
				<p className="text-pretty">
					<span className="font-medium">{request.bot.name} · </span>
					{answered.label}
					<span className="text-muted-foreground"> for “{request.task}”</span>
				</p>
				<p className="text-caption text-muted-foreground tabular-nums">
					Answered {whereOf(request)} · {answered.at}
				</p>
				<span className="pt-1">
					<OpenConversation bot={cardIn(request)} onOpen={onOpen} />
				</span>
			</div>
		</li>
	);
}

function Heading({
	id,
	count,
	children,
}: {
	id: string;
	count: number;
	children: React.ReactNode;
}) {
	return (
		<h3 id={id} className="flex items-baseline gap-2 text-heading">
			{children}
			<span className="text-caption font-normal text-muted-foreground tabular-nums">{count}</span>
		</h3>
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
			<span className="absolute inset-x-8 top-11 h-16 rounded-xl bg-background shadow-edge" />
			<span className="absolute inset-x-4 top-14 h-16 rounded-xl bg-card shadow-edge" />
			<span className="layer-lifted absolute inset-x-0 top-17 flex h-20 items-center gap-3 rounded-xl px-4">
				<span className="grid size-10 shrink-0 place-items-center rounded-lg bg-success/15 text-success">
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
	const waiting = shown.filter((request) => !request.answered).length;
	const oldest = [...shown].sort((a, b) => b.waited - a.waited);
	const bots = [...new Set(oldest.map((request) => request.bot.id))];
	return (
		<div className="h-full overflow-y-auto overscroll-contain">
			<div className="mx-auto flex min-h-full w-full max-w-2xl flex-col gap-10 px-4 pt-14 pb-[calc(4rem+env(safe-area-inset-bottom))] sm:px-8 md:pt-10">
				<header className="flex flex-col gap-1">
					<h2 className="text-title">Desk</h2>
					<p className="text-pretty text-muted-foreground" role="status">
						{waiting === 0
							? requests.length > 0 && "Nothing is waiting for you."
							: `${plural(waiting, "request")} from your bots ${waiting === 1 ? "is" : "are"} waiting for you. Nothing runs until you answer.`}
					</p>
				</header>
				{requests.length === 0 && (
					<EmptyPane art={<ClearedCards />} title="You’re all caught up">
						When a bot needs your OK, to open a site, run a command or change something in an app,
						it asks here and waits.
					</EmptyPane>
				)}
				{bots.map((botId) => {
					const own = oldest.filter((request) => request.bot.id === botId);
					const bot = own[0]?.bot;
					if (!bot) return null;
					const { name, face } = bot;
					const id = `desk-${botId}`;
					return (
						<section key={botId} aria-labelledby={id} className="flex flex-col gap-4">
							<div className="flex flex-wrap items-center gap-x-3 gap-y-1">
								<span className="size-8 shrink-0 *:size-full!">{face}</span>
								<span className="min-w-0 flex-1">
									<Heading id={id} count={own.filter((request) => !request.answered).length}>
										{name}
									</Heading>
								</span>
								<OpenConversation bot={bot} onOpen={handlers.onOpenConversation} />
							</div>
							<ul className="ms-4 flex flex-col gap-8 border-s border-border ps-4">
								{own.map((request) => (
									<Entry key={request.id} request={request} handlers={handlers} />
								))}
							</ul>
						</section>
					);
				})}
				{answered.length > 0 && (
					<section aria-labelledby="desk-answered" className="flex flex-col gap-2">
						<Heading id="desk-answered" count={answered.length}>
							Answered
						</Heading>
						<ul className="flex flex-col divide-y divide-border">
							{answered.map((request) => (
								<AnsweredLine
									key={request.id}
									request={request}
									onOpen={handlers.onOpenConversation}
								/>
							))}
						</ul>
					</section>
				)}
			</div>
		</div>
	);
}
