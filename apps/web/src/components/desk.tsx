// The Desk: every request from every bot that waits for the owner, grouped by bot. Each entry is
// the same card its conversation shows, so answering in either place answers both.
import { ArrowRight01Icon, Cancel01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import { useEffect, useRef, useState } from "react";

import { ApprovalRequest, type ApprovalState } from "#/components/approval-request.tsx";
import {
	type SiteRequestState,
	SITE_SET_CHOICES,
	SiteRequest,
} from "#/components/site-request.tsx";
import { Uncertain } from "#/components/tasks.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";
import type { Decision } from "#/lib/approvals.ts";
import type { UncertainAction, UncertainAnswer } from "#/lib/tasks.ts";
import type { AnsweredVia, ReadSiteList, SiteAnswer } from "#/workspace-rpc.ts";

/** How a request was settled, and where the answer that counted came from. */
export interface DeskAnswer {
	/** What was decided, as its card says it: "Allowed once", "docs.stripe.com allowed". */
	label: string;
	where: AnsweredVia;
	/** The bot in whose conversation it was answered, when the request's card is in another's. */
	bot?: string;
	at: string;
	/** What the owner pressed on the Desk, when another answer reached the Workspace first. */
	lost?: string;
}

/** A bot's conversation, by the bot's ID and name. */
interface Conversation {
	id: string;
	name: string;
}

interface Base {
	id: string;
	bot: { id: string; name: string; face: React.ReactNode };
	/**
	 * The bot whose conversation shows the request's card, when that isn't its own bot's: a
	 * specialist's uncertain action is answered in Ditto's task pill.
	 */
	conversation?: Conversation;
	/** What the owner asked for, which the request is needed to finish. */
	task: string;
	/** Minutes it has waited, or waited before it was answered. */
	waited: number;
	answered?: DeskAnswer;
}

export type DeskRequest = Base &
	(
		| { kind: "approval"; approval: ApprovalState }
		| { kind: "site"; site: SiteRequestState }
		| { kind: "uncertain"; uncertain: UncertainAction }
	);

export type DeskDecision =
	| { kind: "approval"; decision: Decision }
	| { kind: "site"; answer: SiteAnswer }
	| { kind: "undo-site" }
	| { kind: "uncertain"; decision: UncertainAnswer };

export interface DeskHandlers {
	/** Answers a request; resolves to why it wasn't, or undefined. */
	onAnswer: (id: string, decision: DeskDecision) => Promise<string | undefined>;
	/** Has the bot of site request `id` read the owner's pasted list. */
	onReadList: (text: string, id: string) => Promise<ReadSiteList | string>;
	/** Opens the conversation of the bot with this ID, where the request also sits. */
	onOpenConversation: (bot: string) => void;
}

const waitedFor = (minutes: number) =>
	minutes < 60
		? `${minutes} min`
		: `${Math.floor(minutes / 60)} hr${minutes % 60 ? ` ${minutes % 60} min` : ""}`;

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

const conversationOf = (bot: string) => `${bot}’s conversation`;

/** The conversation that shows `request`'s card. */
const cardIn = (request: DeskRequest): Conversation => request.conversation ?? request.bot;

const whereOf = (request: DeskRequest) =>
	request.answered?.where === "desk"
		? "on the Desk"
		: `in ${conversationOf(request.answered?.bot ?? cardIn(request).name)}`;

/** Whether the answer let the action go ahead. */
const allowed = (request: DeskRequest) =>
	request.kind === "approval"
		? request.approval.status === "used" || request.approval.status === "approved"
		: request.kind === "site"
			? request.site.status === "allowed"
			: request.uncertain.status === "once";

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

/** The request's own card, as its conversation shows it, without the bot's line above it. */
function RequestCard({ request, handlers }: { request: DeskRequest; handlers: DeskHandlers }) {
	const phone = useIsMobile() ?? false;
	const [sending, setSending] = useState<UncertainAnswer>();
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
	return (
		<Card className="w-full" role="region" aria-label="Uncertain action">
			<CardPanel className="px-4">
				<Uncertain
					action={request.uncertain}
					answerable
					phone={phone}
					sending={sending}
					onAnswer={(decision) => {
						setSending(decision);
						void answer({ kind: "uncertain", decision }).then((refused) => {
							setSending(undefined);
							if (refused) {
								toast({
									id: "notice-uncertain",
									state: "error",
									message: "Nothing changed",
									description: refused,
								});
							}
						});
					}}
				/>
			</CardPanel>
		</Card>
	);
}

/** Under its bot's heading, a request needs only its task and how long it has waited. */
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

/** One answered request as a line in the Answered list. */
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

/** A section heading with its count beside it. */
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

/** The ids of every request seen waiting since this page opened, answered since or not. */
function useSeenWaiting(requests: readonly DeskRequest[]) {
	const seen = useRef(new Set<string>());
	for (const request of requests) if (!request.answered) seen.current.add(request.id);
	return seen.current;
}

/** Says so when another answer reached the Workspace before the owner's press on the Desk. */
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

export function Desk({
	requests,
	...handlers
}: { requests: readonly DeskRequest[] } & DeskHandlers) {
	const seen = useSeenWaiting(requests);
	useLostRaceToasts(requests);
	// A request answered while the page is open keeps its place, so nothing moves under the pointer.
	const shown = requests.filter((request) => seen.has(request.id));
	const answered = requests.filter((request) => !seen.has(request.id) && request.answered);
	const waiting = shown.filter((request) => !request.answered).length;
	// Bots in the order of their longest wait, and each bot's requests oldest first.
	const oldest = [...shown].sort((a, b) => b.waited - a.waited);
	const bots = [...new Set(oldest.map((request) => request.bot.id))];
	return (
		<div className="h-full overflow-y-auto overscroll-contain">
			<div className="mx-auto flex w-full max-w-2xl flex-col gap-10 px-4 pt-14 pb-[calc(4rem+env(safe-area-inset-bottom))] sm:px-8 md:pt-10">
				<header className="flex flex-col gap-1">
					<h2 className="text-title">Desk</h2>
					<p className="text-pretty text-muted-foreground" role="status">
						{waiting === 0
							? "Nothing is waiting for you."
							: `${plural(waiting, "request")} from your bots ${waiting === 1 ? "is" : "are"} waiting for you. Nothing runs until you answer.`}
					</p>
				</header>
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
