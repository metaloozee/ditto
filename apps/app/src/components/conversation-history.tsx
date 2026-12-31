import { useMessageScrollerScrollable } from "@shadcn/react/message-scroller";
import { LinearDots } from "loading-dev";
import * as React from "react";

import { LinkedText } from "#/components/linked-text.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { GREETINGS } from "#/components/workspace.tsx";
import { cn } from "#/lib/cn.ts";

export interface HistoryExchange {
	id: string;
	message?: string;
	caption?: string;
	replies: readonly string[];
	day: string;
	time: string;
	after?: React.ReactNode;
	following?: React.ReactNode;
}

const WEEKDAY = new Intl.DateTimeFormat(undefined, { weekday: "long" });
const DATE = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const DATE_AND_YEAR = new Intl.DateTimeFormat(undefined, {
	month: "short",
	day: "numeric",
	year: "numeric",
});
const TIME = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export function sentAt(at: string, now = new Date()): Pick<HistoryExchange, "day" | "time"> {
	const date = new Date(at);
	const midnight = (each: Date) =>
		new Date(each.getFullYear(), each.getMonth(), each.getDate()).getTime();
	const days = Math.round((midnight(now) - midnight(date)) / 86_400_000);
	const day =
		days === 0
			? "Today"
			: days === 1
				? "Yesterday"
				: days > 1 && days < 7
					? WEEKDAY.format(date)
					: (date.getFullYear() === now.getFullYear() ? DATE : DATE_AND_YEAR).format(date);
	return { day, time: TIME.format(date) };
}

const MOUNTED = 20;

function oldestToMount(ids: readonly string[], reading?: string) {
	const latest = ids.length - MOUNTED;
	const place = reading ? ids.indexOf(reading) : -1;
	const first = place === -1 ? latest : Math.min(latest, place - MOUNTED / 2);
	return first > 0 ? ids[first] : undefined;
}

export function ConversationHistory({
	ids,
	rowOf,
	hasEarlier,
	loadingEarlier,
	onLoadEarlier,
	earlierFailed = false,
	onRetryEarlier,
	highlight,
	greeting = true,
	opensAt,
	finding = false,
	children,
}: {
	ids: readonly string[];
	rowOf: (id: string, index: number) => HistoryExchange;
	greeting?: boolean;
	hasEarlier: boolean;
	loadingEarlier: boolean;
	onLoadEarlier: () => void;
	earlierFailed?: boolean;
	onRetryEarlier?: () => void;
	highlight?: string;
	opensAt?: () => string | undefined;
	finding?: boolean;
	children?: React.ReactNode;
}) {
	const { start, end } = useMessageScrollerScrollable();
	const scrolled = useOwnerScrolled();
	const [{ oldest, followsLatest }, setMounted] = React.useState(() => {
		const reading = opensAt?.();
		return { oldest: oldestToMount(ids, reading), followsLatest: !reading };
	});
	const [keepsAll, setKeepsAll] = React.useState(false);
	const isAtLatest = scrolled ? start && !end : followsLatest;
	if (finding ? !keepsAll : keepsAll && !isAtLatest) setKeepsAll(finding);
	const from = oldest ? Math.max(0, ids.indexOf(oldest)) : 0;
	const sought = highlight ? ids.indexOf(highlight) : -1;
	if (sought !== -1 && (sought < from || followsLatest)) {
		setMounted({
			oldest: sought < from ? oldestToMount(ids, highlight) : oldest,
			followsLatest: false,
		});
	} else if (isAtLatest && !finding && !keepsAll && ids.length - from > MOUNTED * 2) {
		if (sought === -1) setMounted({ oldest: oldestToMount(ids), followsLatest: true });
	}
	const reached = scrolled && !start && (hasEarlier || from > 0);
	const asked = React.useRef(false);
	React.useEffect(() => {
		if (!reached) {
			asked.current = false;
			return;
		}
		if (asked.current) return;
		asked.current = true;
		if (from > 0) {
			setMounted({ oldest: ids[Math.max(0, from - MOUNTED)], followsLatest: false });
		} else onLoadEarlier();
	}, [reached, onLoadEarlier, from, ids]);
	const mounted = ids.slice(from).map((id, index) => rowOf(id, from + index));

	return (
		<>
			{!hasEarlier && from === 0 && greeting && <Greeting />}
			{mounted.map((exchange, index) => {
				const before = mounted[index - 1];
				return (
					<React.Fragment key={exchange.id}>
						<ExchangeItem
							exchange={exchange}
							highlighted={exchange.id === highlight}
							lead={
								index === 0 &&
								(loadingEarlier ? (
									<LoadingEarlier />
								) : (
									earlierFailed && <EarlierFailed onRetry={onRetryEarlier} />
								))
							}
							marker={
								(!before || before.day !== exchange.day) && `${exchange.day}, ${exchange.time}`
							}
						>
							{exchange.after}
						</ExchangeItem>
						{exchange.following}
					</React.Fragment>
				);
			})}
			{children}
		</>
	);
}

function useOwnerScrolled() {
	const [scrolled, setScrolled] = React.useState(false);
	React.useEffect(() => {
		if (scrolled) return;
		const mark = () => setScrolled(true);
		const keys = (event: KeyboardEvent) => {
			if (/^(ArrowUp|PageUp|Home)$/.test(event.key)) mark();
		};
		let pressed = false;
		const press = () => {
			pressed = true;
		};
		const release = () => {
			pressed = false;
		};
		const scroll = () => {
			if (pressed) mark();
		};
		window.addEventListener("wheel", mark, { passive: true });
		window.addEventListener("touchmove", mark, { passive: true });
		window.addEventListener("keydown", keys);
		window.addEventListener("pointerdown", press, { capture: true, passive: true });
		window.addEventListener("pointerup", release, { passive: true });
		window.addEventListener("pointercancel", release, { passive: true });
		document.addEventListener("scroll", scroll, { capture: true, passive: true });
		return () => {
			window.removeEventListener("wheel", mark);
			window.removeEventListener("touchmove", mark);
			window.removeEventListener("keydown", keys);
			window.removeEventListener("pointerdown", press, { capture: true });
			window.removeEventListener("pointerup", release);
			window.removeEventListener("pointercancel", release);
			document.removeEventListener("scroll", scroll, { capture: true });
		};
	}, [scrolled]);
	return scrolled;
}

export function ExchangeItem({
	exchange,
	marker,
	lead,
	highlighted = false,
	children,
}: {
	exchange: Pick<HistoryExchange, "id" | "message" | "caption" | "replies">;
	highlighted?: boolean;
	marker?: React.ReactNode;
	lead?: React.ReactNode;
	children?: React.ReactNode;
}) {
	return (
		<MessageScrollerItem messageId={exchange.id}>
			{lead}
			{marker && (
				<p className="pt-2 pb-4 text-center text-caption text-ink/70 tabular-nums">{marker}</p>
			)}
			{exchange.message !== undefined && exchange.caption && (
				<p className={cn("pb-4 text-center text-caption text-ink/70", !marker && "pt-4")}>
					{exchange.caption}
				</p>
			)}
			<Conversation
				data-highlighted={highlighted || undefined}
				tabIndex={highlighted ? -1 : undefined}
				className="-m-2 rounded-3xl p-2 outline-2 -outline-offset-2 outline-transparent transition-[outline-color] duration-1000 ease-out data-highlighted:outline-accent/50 data-highlighted:duration-150"
			>
				{exchange.message === undefined ? null : exchange.caption ? (
					<ConversationBubble>
						<ConversationContent className="whitespace-pre-line">
							{exchange.message}
						</ConversationContent>
					</ConversationBubble>
				) : (
					<ConversationBubble variant="sent">
						<ConversationContent>{exchange.message}</ConversationContent>
					</ConversationBubble>
				)}
				{exchange.replies.map((text, index) => (
					<ConversationBubble key={`${index} ${text}`}>
						<ConversationContent className="whitespace-pre-line">
							<LinkedText>{text}</LinkedText>
						</ConversationContent>
					</ConversationBubble>
				))}
				{children}
			</Conversation>
		</MessageScrollerItem>
	);
}

function Greeting() {
	return (
		<MessageScrollerItem messageId="greeting">
			<Conversation>
				{GREETINGS.map((text) => (
					<ConversationBubble key={text}>
						<ConversationContent>{text}</ConversationContent>
					</ConversationBubble>
				))}
			</Conversation>
		</MessageScrollerItem>
	);
}

function LoadingEarlier() {
	return (
		<div aria-busy className="flex flex-col gap-1 pb-4">
			<span className="sr-only" role="status">
				Loading earlier messages
			</span>
			<Skeleton className="h-10 w-2/5 self-end rounded-2xl" />
			<Skeleton className="h-16 w-3/5 rounded-2xl" />
		</div>
	);
}

function EarlierFailed({ onRetry }: { onRetry?: () => void }) {
	return (
		<p role="alert" className="pb-4 text-center text-caption text-pretty text-ink/70">
			Earlier messages didn’t load.{" "}
			<Button variant="link" size="xs" className="h-auto px-0 align-baseline" onClick={onRetry}>
				Try again
			</Button>
		</p>
	);
}

export type ReplyLink = "live" | "reconnecting" | "offline";

export function ReplyConnection({
	link,
	name,
	onRetry,
}: {
	link: ReplyLink;
	name: string;
	onRetry: () => void;
}) {
	return (
		<span
			role="status"
			className="block min-h-5 ps-1 text-caption text-pretty wrap-break-word text-ink/70"
		>
			{link === "reconnecting" ? (
				<>
					<span className="me-2 inline-block align-middle">
						<LinearDots size={14} color="currentColor" />
					</span>
					Reconnecting. {name} is still writing.
				</>
			) : link === "offline" ? (
				<>
					You’re offline. {name} keeps writing, and the rest appears when you’re back.{" "}
					<Button
						variant="link"
						size="xs"
						className="ms-1 h-auto px-0 align-baseline"
						onClick={onRetry}
					>
						Try now
					</Button>
				</>
			) : null}
		</span>
	);
}
