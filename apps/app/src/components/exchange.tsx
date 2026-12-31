import {
	type ComponentProps,
	Fragment,
	type ReactNode,
	useCallback,
	useState,
	useSyncExternalStore,
} from "react";

import type { Followed, TurnAppUse, TurnApproval, TurnSiteRequest, TurnSteer } from "#/bot-rpc.ts";
import { MissingApp } from "#/components/app-requests.tsx";
import { AppUseChip } from "#/components/app-use.tsx";
import { ReplyConnection, type ReplyLink, sentAt } from "#/components/conversation-history.tsx";
import { IncludedInterruption, includedStop } from "#/components/included-models.tsx";
import { LinkedText } from "#/components/linked-text.tsx";
import { MemoryReceipt, ProfileCaption } from "#/components/memory-share.tsx";
import { InterruptionCard, SteeredBubble } from "#/components/model-access.tsx";
import { PublishedFiles } from "#/components/published-files.tsx";
import { PullRequestLinks, WorkflowPushRefused } from "#/components/push-requests.tsx";
import { ScheduledRunCard } from "#/components/scheduled-run.tsx";
import { ConversationBubble, ConversationContent } from "#/components/ui/conversation.tsx";
import { ReplyBubble, ReplyEnded } from "#/components/work-status.tsx";
import type { AppUse } from "#/lib/apps.ts";
import { type Exchange, isWorking } from "#/lib/exchanges.ts";
import {
	type Interruption,
	type ModelAccess,
	offersPair,
	ownPair,
	type Pair,
	pairLabel,
	pairModel,
	samePair,
} from "#/lib/model-access.ts";
import type { FaultState } from "#/lib/model-connections.ts";
import type { StreamedReplies } from "#/lib/streamed-replies.ts";

const ENDED: Partial<Record<Exchange["status"], string>> = {
	stopped: "Stopped",
	failed: "The model stopped answering",
	refused: "Not sent",
};

function usedAt({ phase, at }: TurnAppUse): string {
	const { day, time } = sentAt(at);
	if (phase !== "earlier" || day === "Today") return time;
	return `${day === "Yesterday" ? "yesterday" : day}, ${time}`;
}

const appUseOf = (use: TurnAppUse, isRunning: boolean): AppUse => ({
	...use,
	kind: use.kind ?? "read",
	at: usedAt(use),
	...(use.phase === "working" &&
		!isRunning && {
			phase: "failed",
			problem:
				use.kind === "change"
					? `${use.app.name} never said whether this went through`
					: `${use.app.name} wasn’t read to the end`,
		}),
});

const noStream = () => undefined;

export const AddedToBrief = ({ children }: { children: string }) => (
	<>
		<p className="self-center py-2 text-caption text-ink/70">Added to the brief</p>
		<ConversationBubble>
			<ConversationContent className="whitespace-pre-line">{children}</ConversationContent>
		</ConversationBubble>
	</>
);

export function ExchangeAfter({
	exchange,
	replies,
	publications,
	siteRequest,
	approval,
	uncertain,
	reconnect,
	onGetApp,
	name,
	onViewMemory,
	share,
	onViewProfile,
	access,
	botPair,
	schedule,
	link,
	onRetry,
	onResume,
	onCheck,
}: {
	exchange: Exchange;
	replies: StreamedReplies;
	publications: ComponentProps<typeof PublishedFiles>["files"];
	siteRequest: (asked: TurnSiteRequest) => ReactNode;
	approval: (asked: TurnApproval) => ReactNode;
	uncertain: (id: string) => ReactNode;
	reconnect: (id: string) => ReactNode;
	onGetApp: (accounts: number) => void;
	name: string;
	onViewMemory?: () => void;
	share?: ReactNode;
	onViewProfile: (followed: Followed) => void;
	access: ModelAccess;
	botPair: Pair | undefined;
	schedule?: Pick<
		ComponentProps<typeof ScheduledRunCard>,
		"stillThere" | "isNewestPaused" | "doors" | "now"
	>;
	link: ReplyLink;
	onRetry: () => void;
	onResume: (pair: Pair) => void;
	onCheck: (connectionId: string) => Promise<void>;
}) {
	const { id } = exchange;
	const listen = useCallback((tell: () => void) => replies.listen(id, tell), [replies, id]);
	const reply = useSyncExternalStore(listen, () => replies.read(id), noStream) ?? exchange.reply;
	const ended = (exchange.status === "failed" && exchange.problem) || ENDED[exchange.status];
	const cut = isWorking(exchange) && link !== "live";
	const done = exchange.status !== "running";
	const asked = [
		...(exchange.siteRequests ?? []).map((each) => ({
			at: each.at,
			key: `site:${each.host}`,
			card: () => siteRequest(each),
		})),
		...(exchange.refusedPushes ?? []).map((each) => ({
			at: each.at,
			key: `refused:${each.patch.link}`,
			card: () => <WorkflowPushRefused refused={each} bot={name} />,
		})),
		...(exchange.approvals ?? []).map((each) => ({
			at: each.at,
			key: `approval:${each.id}`,
			card: () => approval(each),
		})),
		...(exchange.uncertain ?? []).map((each) => ({
			at: each.at,
			key: `uncertain:${each.id}`,
			card: () => uncertain(each.id),
		})),
		...(exchange.reconnects ?? []).map((each) => ({
			at: each.at,
			key: `reconnect:${each.id}`,
			card: () => reconnect(each.id),
		})),
		...(exchange.steered ?? []).map((each: TurnSteer) => ({
			at: each.at,
			key: `steer:${each.id}`,
			card: () => <SteeredBubble name={name}>{each.message}</SteeredBubble>,
			isFromOwner: true,
		})),
		...(exchange.instructed ?? []).map((each) => ({
			at: each.at,
			key: `instruction:${each.id}`,
			card: () => <AddedToBrief>{each.message}</AddedToBrief>,
			isFromOwner: true,
		})),
	].sort((a, b) => a.at - b.at);
	const running = exchange.status === "running";
	const said = running ? reply.slice(0, exchange.aside) : reply;
	const run = schedule && (exchange.schedule ?? exchange.reportsOnSchedule);
	const ownerAt = asked.findIndex((each) => "isFromOwner" in each);
	const inCard = !run ? 0 : ownerAt === -1 ? asked.length : ownerAt + 1;
	const isAllInCard = run !== undefined && ownerAt === -1;
	const pieces = asked.map((each, index) => ({
		asked: each,
		text:
			index < inCard
				? ""
				: ("isFromOwner" in each ? said : reply).slice(asked[index - 1]?.at ?? 0, each.at),
	}));
	const rest = said.slice(asked.at(-1)?.at ?? 0);
	const inUse = running && exchange.apps?.filter(({ phase }) => phase === "working").at(-1);
	const used = exchange.apps?.filter(({ phase }) => !running || phase !== "working");
	const files = <PublishedFiles files={publications} />;
	const connection = cut && <ReplyConnection link={link} name={name} onRetry={onRetry} />;
	const status = {
		running: isWorking(exchange),
		work: cut ? false : exchange.isAwaitingCommand ? "computer" : exchange.work,
		use: inUse ? appUseOf(inUse, running) : undefined,
	} as const;
	const hasFailed = exchange.status === "failed";
	return (
		<>
			{run && (
				<ScheduledRunCard
					run={run}
					isReport={!exchange.schedule}
					reply={isAllInCard ? said : said.slice(0, asked[ownerAt]?.at)}
					{...status}
					running={isAllInCard && status.running}
					failure={isAllInCard && hasFailed ? ended : undefined}
					{...schedule}
				>
					{isAllInCard && ended && !hasFailed && <ReplyEnded>{ended}</ReplyEnded>}
					{isAllInCard && connection}
					{files}
				</ScheduledRunCard>
			)}
			{used?.map((use) => (
				<AppUseChip
					key={use.phase === "earlier" ? `${use.connection} ${use.at}` : use.connection}
					use={appUseOf(use, running)}
				/>
			))}
			{pieces.map((piece) => (
				<Fragment key={piece.asked.key}>
					{piece.text && (
						<ConversationBubble>
							<ConversationContent className="whitespace-pre-line">
								<LinkedText>{piece.text}</LinkedText>
							</ConversationContent>
						</ConversationBubble>
					)}
					{piece.asked.card()}
				</Fragment>
			))}
			{!isAllInCard && (rest || ended || status.running) && (
				<ReplyBubble text={rest} {...status}>
					{ended && <ReplyEnded>{ended}</ReplyEnded>}
					{connection}
				</ReplyBubble>
			)}
			{exchange.missingApp && done && (
				<MissingApp
					app={exchange.missingApp.app}
					bot={name}
					accounts={exchange.missingApp.accounts}
					onOpen={() => onGetApp(exchange.missingApp?.accounts ?? 0)}
				/>
			)}
			<PullRequestLinks pulls={exchange.pullRequests} />
			{!run && files}
			{onViewMemory && done && <MemoryReceipt name={name} onView={onViewMemory} />}
			{done &&
				exchange.followed?.map((followed) => (
					<ProfileCaption
						key={followed.text}
						how={followed.how}
						onView={() => onViewProfile(followed)}
					/>
				))}
			{share}
			{exchange.interruption && exchange.pair && (
				<Interrupted
					access={access}
					interruption={
						exchange.status === "interrupted"
							? waitingOn(access, exchange.pair, exchange.interruption)
							: "Settled"
					}
					turnPair={exchange.pair}
					botPair={botPair}
					onResume={onResume}
					onCheck={onCheck}
				/>
			)}
		</>
	);
}

function Interrupted({
	access,
	interruption,
	turnPair,
	botPair,
	onResume,
	onCheck,
}: {
	access: ModelAccess;
	interruption: Interruption;
	turnPair: Pair;
	botPair: Pair | undefined;
	onResume: (pair: Pair) => void;
	onCheck: (connectionId: string) => Promise<void>;
}) {
	const settled = interruption === "Settled";
	const stop = settled ? undefined : includedStop(access, turnPair, interruption);
	const [stopped, setStopped] = useState(stop && { stop, model: pairModel(access, turnPair) });
	if (stop && stop.cause !== stopped?.stop.cause) {
		setStopped({ stop, model: pairModel(access, turnPair) });
	}
	const check = () => onCheck(turnPair.connectionId);
	if (stopped && (stop || settled)) {
		const isAtLimit = stop?.cause === "account" || stop?.cause === "deployment";
		const other = isAtLimit
			? ownPair(access, botPair)
			: botPair && offersPair(access, botPair) && !samePair(botPair, turnPair)
				? botPair
				: undefined;
		return (
			<IncludedInterruption
				model={stopped.model}
				stop={stopped.stop}
				resumePair={other && pairLabel(access, other)}
				carriedOnWith={settled ? pairLabel(access, turnPair) : undefined}
				onResume={() => other && onResume(other)}
				onCheck={check}
			/>
		);
	}
	return (
		<InterruptionCard
			access={access}
			interruption={interruption}
			turnPair={turnPair}
			defaultPair={botPair}
			onResume={onResume}
			onCheck={check}
		/>
	);
}

function waitingOn(access: ModelAccess, pair: Pair, stoppedBy: FaultState): FaultState {
	return access.connections.find((each) => each.id === pair.connectionId)?.fault ?? stoppedBy;
}
