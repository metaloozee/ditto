import type { ComponentProps, ReactNode } from "react";

import type { ConversationEvent } from "#/bot-rpc.ts";
import {
	ConversationHistory,
	type HistoryExchange,
	sentAt,
} from "#/components/conversation-history.tsx";
import { AddedToBrief, ExchangeAfter } from "#/components/exchange.tsx";
import { Conversation } from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { ReplyEnded } from "#/components/work-status.tsx";
import {
	WorkThreadBrief,
	WorkThreadNotice,
	WorkThreadPane,
	WorkThreadReply,
} from "#/components/work-threads.tsx";
import { MessagesSkeleton } from "#/components/workspace-pending.tsx";
import { useWorkThreadTalk } from "#/hooks/use-work-thread-talk.ts";
import type { Exchange } from "#/lib/exchanges.ts";
import { type WorkThread, workThreadNote } from "#/lib/work-threads.ts";

type Passed = Pick<
	ComponentProps<typeof ExchangeAfter>,
	"access" | "botPair" | "onCheck" | "onGetApp"
>;

const noProfile = () => undefined;

function sentWith({ message, assignment }: Exchange, first: Exchange | undefined) {
	if (!assignment) return { message };
	if (!first || first.message === message) return { message, caption: "Brief" };
	const added = message.startsWith(first.message)
		? message.slice(first.message.length).trim()
		: message;
	return added ? { message: added, caption: "Sent back" } : {};
}

export function LiveWorkThread({
	workspaceId,
	thread,
	brief,
	onEvent,
	marked,
	siteRequest,
	approval,
	reconnect,
	onResume,
	...pane
}: {
	workspaceId: string;
	brief?: string;
	onEvent: (event: ConversationEvent) => void;
	marked: (
		files: NonNullable<Exchange["publications"]>,
	) => ComponentProps<typeof ExchangeAfter>["publications"];
	siteRequest: (exchange: Exchange, host: string) => ReactNode;
	approval: (id: string) => ReactNode;
	reconnect: (id: string) => ReactNode;
	onResume: (turn: string, pair: NonNullable<Exchange["pair"]>) => void;
	thread: WorkThread;
} & Passed &
	Omit<ComponentProps<typeof WorkThreadPane>, "messages" | "thread">) {
	const { access, botPair, onCheck, onGetApp, ...doors } = pane;
	const talk = useWorkThreadTalk(workspaceId, thread.id, onEvent);
	const { exchanges, replies } = talk;
	const last = exchanges.at(-1);
	const rowOf = (exchange: Exchange, index: number): HistoryExchange => ({
		id: exchange.key,
		...sentWith(exchange, index === 0 ? undefined : exchanges[0]),
		replies: [],
		...sentAt(exchange.at),
		after: (
			<>
				{index === 0 &&
					exchange.assignment?.instructions?.map(({ id, text }) => (
						<AddedToBrief key={id}>{text}</AddedToBrief>
					))}
				<ExchangeAfter
					exchange={exchange}
					replies={replies}
					publications={marked(exchange.publications ?? [])}
					siteRequest={({ host }) => siteRequest(exchange, host)}
					approval={({ id }) => approval(id)}
					uncertain={() => null}
					reconnect={reconnect}
					onGetApp={onGetApp}
					name="the thread"
					onViewProfile={noProfile}
					access={access}
					botPair={botPair}
					link={talk.link}
					onRetry={talk.retry}
					onResume={(pair) => exchange.id && onResume(exchange.id, pair)}
					onCheck={onCheck}
				/>
			</>
		),
	});
	const { result } = thread;
	const isResultSaid = !result || exchanges.some(({ reply }) => reply.includes(result.text));
	const isStopSaid = thread.state !== "cancelled" || last?.status === "stopped";
	const messages =
		talk.isOpening && brief === undefined && !talk.earlierFailed ? (
			<MessageScrollerItem messageId="opening" className="mt-auto">
				<div aria-busy>
					<span className="sr-only" role="status">
						Opening the thread
					</span>
					<MessagesSkeleton />
				</div>
			</MessageScrollerItem>
		) : (
			<ConversationHistory
				greeting={false}
				ids={exchanges.map(({ key }) => key)}
				rowOf={(_, index) => rowOf(exchanges[index] as Exchange, index)}
				hasEarlier={talk.hasEarlier}
				loadingEarlier={talk.loadingEarlier}
				onLoadEarlier={talk.loadEarlier}
				earlierFailed={talk.earlierFailed}
				onRetryEarlier={talk.retryEarlier}
			>
				{exchanges.length === 0 && brief !== undefined && (
					<MessageScrollerItem messageId="brief">
						<Conversation>
							<WorkThreadBrief>{brief}</WorkThreadBrief>
						</Conversation>
					</MessageScrollerItem>
				)}
				{(workThreadNote(thread) || !isStopSaid || !isResultSaid) && (
					<MessageScrollerItem messageId="standing">
						<Conversation>
							{!isStopSaid && <ReplyEnded>Stopped</ReplyEnded>}
							{!isResultSaid && result && <WorkThreadReply result={result} />}
							<WorkThreadNotice thread={thread} />
						</Conversation>
					</MessageScrollerItem>
				)}
			</ConversationHistory>
		);
	return <WorkThreadPane {...doors} thread={thread} messages={messages} />;
}
