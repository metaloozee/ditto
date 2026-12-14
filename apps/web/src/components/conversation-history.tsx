import { useMessageScrollerScrollable } from "@shadcn/react/message-scroller";
import { LinearDots } from "loading-dev";
import * as React from "react";

import { Button } from "#/components/ui/button.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { GREETINGS } from "#/components/workspace.tsx";

/** One stored exchange: the owner's message, or another bot's words, and the bot's reply, as bubbles. */
export interface HistoryExchange {
	id: string;
	/** Left out when something else in the thread says it, as a task's notice does for its result. */
	message?: string;
	/** Whose words `message` is, when they aren't the owner's: "Task from Ditto". */
	caption?: string;
	replies: readonly string[];
	/** The day it was sent, as the reader says it: "Today", "Yesterday", "Friday". */
	day: string;
	/** The time it was sent, formatted for the reader. */
	time: string;
	/** After the replies: a reply still streaming, its caption, an interruption card. */
	after?: React.ReactNode;
	/** What arrived before the next exchange, as its own scroller items: updates on tasks. */
	following?: React.ReactNode;
}

/**
 * When something was sent, as the reader says it: the day ("Today", "Yesterday", a weekday
 * this past week, else the date) and the time, in the reader's own locale.
 */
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
					? date.toLocaleDateString(undefined, { weekday: "long" })
					: date.toLocaleDateString(undefined, {
							month: "short",
							day: "numeric",
							...(date.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
						});
	return { day, time: date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) };
}

/**
 * A bot's lifetime conversation as one unbroken thread. It opens on the newest exchanges;
 * scrolling to the top loads the page before, and the reader stays where they were. A day
 * label marks the first exchange of each day. The greeting sits at the very start, once
 * nothing earlier is left.
 */
export function ConversationHistory({
	exchanges,
	hasEarlier,
	loadingEarlier,
	onLoadEarlier,
	earlierFailed = false,
	onRetryEarlier,
	highlight,
	greeting = true,
	children,
}: {
	/** Oldest first. */
	exchanges: readonly HistoryExchange[];
	/** Ditto's greeting at the start; a specialist has none of its own yet. */
	greeting?: boolean;
	hasEarlier: boolean;
	/** An earlier page is on its way: placeholders sit above the oldest exchange. */
	loadingEarlier: boolean;
	/** Asked for once each time the owner reaches the top while earlier exchanges remain. */
	onLoadEarlier: () => void;
	/** The earlier page didn't load: a line above the oldest exchange says so, with Try again. */
	earlierFailed?: boolean;
	onRetryEarlier?: () => void;
	/** An exchange to ring for a moment, such as one opened from search. */
	highlight?: string;
	/** The newest end: a live exchange, an interruption, queued messages. */
	children?: React.ReactNode;
}) {
	const { start } = useMessageScrollerScrollable();
	const scrolled = useOwnerScrolled();
	const reached = scrolled && !start && hasEarlier;
	const asked = React.useRef(false);
	React.useEffect(() => {
		if (!reached) {
			asked.current = false;
			return;
		}
		if (asked.current) return;
		asked.current = true;
		onLoadEarlier();
	}, [reached, onLoadEarlier]);

	return (
		<>
			{!hasEarlier && greeting && <Greeting />}
			{exchanges.map((exchange, index) => {
				const before = exchanges[index - 1];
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

/**
 * Only the owner's own scrolling should reach the top: on mount the scroller sits at the top
 * for a moment before it settles on the newest end. A wheel, a touch, a key, or a scroll while
 * the pointer is pressed, as dragging or clicking a scrollbar does, is the owner's.
 */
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
		// Caught on the way down, before a scrollbar's own handler scrolls.
		window.addEventListener("pointerdown", press, { capture: true, passive: true });
		window.addEventListener("pointerup", release, { passive: true });
		window.addEventListener("pointercancel", release, { passive: true });
		// Scroll events don't bubble, so the scroller's are caught on their way down.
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

/**
 * One exchange as one scroller item. The day label and the earlier-messages placeholder ride
 * inside it, so a page loading above never removes the item the scroller holds the reader to.
 */
export function ExchangeItem({
	exchange,
	marker,
	lead,
	highlighted = false,
	children,
}: {
	exchange: Pick<HistoryExchange, "id" | "message" | "caption" | "replies">;
	/** Rings the exchange, then fades, so the eye lands on it after a jump. */
	highlighted?: boolean;
	marker?: React.ReactNode;
	lead?: React.ReactNode;
	/** After the replies, inside the same conversation: a caption, a card, queued messages. */
	children?: React.ReactNode;
}) {
	return (
		<MessageScrollerItem messageId={exchange.id} scrollAnchor>
			{lead}
			{marker && (
				<p className="pt-2 pb-4 text-center text-caption text-muted-foreground tabular-nums">
					{marker}
				</p>
			)}
			<Conversation
				data-highlighted={highlighted || undefined}
				// Focusable while ringed, so a jump from search can hand focus to it.
				tabIndex={highlighted ? -1 : undefined}
				className="-m-2 rounded-3xl p-2 outline-2 -outline-offset-2 outline-transparent transition-[outline-color] duration-1000 ease-out data-highlighted:outline-ring/60 data-highlighted:duration-150"
			>
				{exchange.message === undefined ? null : exchange.caption ? (
					<ConversationBubble>
						<span className="ps-1 text-caption text-muted-foreground">{exchange.caption}</span>
						<ConversationContent className="whitespace-pre-line">
							{exchange.message}
						</ConversationContent>
					</ConversationBubble>
				) : (
					<ConversationBubble variant="sent">
						<ConversationContent>{exchange.message}</ConversationContent>
					</ConversationBubble>
				)}
				{exchange.replies.map((text) => (
					<ConversationBubble key={text}>
						<ConversationContent className="whitespace-pre-line">{text}</ConversationContent>
					</ConversationBubble>
				))}
				{children}
			</Conversation>
		</MessageScrollerItem>
	);
}

/** Ditto's first words: the start of every lifetime conversation. */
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

/** Bubble-shaped placeholders in the final shape, while an earlier page loads. */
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

/** Where an earlier page that didn't load would be, and a way to ask for it again. */
function EarlierFailed({ onRetry }: { onRetry?: () => void }) {
	return (
		<p role="alert" className="pb-4 text-center text-caption text-pretty text-muted-foreground">
			Earlier messages didn’t load.{" "}
			<Button variant="link" size="xs" className="h-auto px-0 align-baseline" onClick={onRetry}>
				Try again
			</Button>
		</p>
	);
}

/**
 * Where this page's view of a streaming reply stands. The bot keeps writing either way; only
 * the page stops seeing it.
 */
export type ReplyLink = "live" | "reconnecting" | "offline";

/**
 * The caption under a reply whose browser connection dropped. A polite live region, so a
 * screen reader hears the change without losing its place. Reconnecting fills in everything
 * written meanwhile at once, then the reply streams on.
 */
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
		// Inline flow, not flex, so a wrapped line keeps the dots, the words and Try now together.
		<span
			role="status"
			className="block min-h-5 ps-1 text-caption text-pretty wrap-break-word text-muted-foreground"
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
