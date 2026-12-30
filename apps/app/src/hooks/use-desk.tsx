import { type ReactNode, useEffect, useRef, useState } from "react";

import { UncertainAppRequest } from "#/components/app-requests.tsx";
import { sentAt } from "#/components/conversation-history.tsx";
import { type DeskDecision, type DeskRequest, Desk } from "#/components/desk.tsx";
import { UncertainPushRequest } from "#/components/push-requests.tsx";
import type { TeamSchedule } from "#/components/schedules.tsx";
import { UncertainCard } from "#/components/tasks.tsx";
import type { DeskLink } from "#/components/workspace.tsx";
import { useNow } from "#/hooks/use-now.ts";
import { useDeskSchedules } from "#/hooks/use-schedules.tsx";
import { approvalOf } from "#/lib/app-changes.ts";
import { answerApproval, type Decision } from "#/lib/approvals.ts";
import { followDesk } from "#/lib/desk.ts";
import { pushApprovalOf } from "#/lib/pushes.ts";
import { declineReconnect, leaveToReconnect } from "#/lib/reconnects.ts";
import { momentInWords } from "#/lib/schedule-words.ts";
import {
	changeSiteRequest,
	readPastedList,
	readPrivateCodeAtRisk,
	requestKey,
} from "#/lib/site-requests.ts";
import {
	answerUncertain,
	type UncertainAction,
	uncertainChangeOf,
	uncertainPushOf,
	uncertainOf,
	uncertainOutsideTask,
} from "#/lib/tasks.ts";
import type {
	ActionApproval,
	AnsweredVia,
	BlockedSite,
	BotActivity,
	DeskAction,
	DeskSchedule,
	Member,
	ReconnectRequest,
	SiteAnswer,
	SiteAnsweredVia,
	TaskAction,
	TaskView,
	UncertainAnswer,
} from "#/workspace-rpc.ts";

const TICK_MS = 30_000;

interface Listed {
	id: string;
	title: string;
	workThread?: string;
}

const DECIDED: Record<Decision, string> = {
	approve: "Allowed once",
	always: "Always allowed",
	decline: "Denied",
};

const TRIED: Record<UncertainAnswer, string> = {
	once: "One more try",
	declined: "Not tried again",
};

function labelOf({ status, always, tooLate, replaced }: ActionApproval) {
	if (tooLate) return "Not sent";
	if (status === "declined") return "Denied";
	if (status === "expired") return "Expired";
	if (status === "withdrawn") return replaced ? "Replaced" : "Withdrawn";
	return always ? "Always allowed" : "Allowed once";
}

function siteLabel(host: string, answer: SiteAnswer | undefined) {
	if (answer?.kind === "not-now") return "Not now";
	if (answer?.kind === "all") return "All sites allowed";
	return `${host} allowed`;
}

const RECONNECTED: Record<ReconnectRequest["status"], string> = {
	waiting: "Waiting",
	reconnected: "Reconnected",
	different: "Signed in with a different account",
	declined: "Not now",
};

function uncertainLabel({ status }: UncertainAction) {
	if (status === "turn-over" || status === "access-ended") return "Not tried again";
	return status === "once" || status === "declined" ? TRIED[status] : "Expired";
}

const pausedAt = ({ paused, createdAt }: TeamSchedule) => paused?.at ?? createdAt;

const minutes = (from: string, to: number) =>
	Math.max(0, Math.floor((to - Date.parse(from)) / 60_000));

const withAction = (view: TaskView, action: TaskAction): TaskView => ({
	...view,
	actions: view.actions.map((each) => (each.id === action.id ? action : each)),
});

const needsAnAnswer = (request: DeskRequest) =>
	!(request.kind === "push-uncertain" && request.uncertain.status === "checking");

const uncertainIn = (tasks: readonly TaskView[]) =>
	tasks.flatMap((view) =>
		view.actions.flatMap((action) => {
			const task = [view, ...view.subtasks].find(({ id }) => id === action.task);
			return action.outcome === "unknown" && task ? [{ view, action, task }] : [];
		}),
	);

export function useDesk({
	workspaceId,
	dropBots,
	approvals,
	keepApprovals,
	siteRequests,
	keepSiteRequests,
	reconnects,
	keepReconnects,
	tasks,
	keepTasks,
	ditto,
	bot,
	opened,
	onOpenConversation,
	onOpenWorkThread,
	onOpenApps,
}: {
	workspaceId: string;
	dropBots: (...deleted: Member[]) => void;
	approvals: Record<string, ActionApproval>;
	keepApprovals: (...kept: ActionApproval[]) => void;
	siteRequests: Record<string, BlockedSite>;
	keepSiteRequests: (...kept: BlockedSite[]) => void;
	reconnects: Record<string, ReconnectRequest>;
	keepReconnects: (...kept: ReconnectRequest[]) => void;
	tasks: readonly TaskView[];
	keepTasks: (kept: TaskView[]) => void;
	ditto: string;
	bot: (id: string) => { name: string; face: ReactNode };
	opened: boolean;
	onOpenConversation: (id: string) => void;
	onOpenWorkThread: (id: string, bot: string) => void;
	onOpenApps: (bot: string) => void;
}): {
	link: DeskLink;
	activity: Readonly<Record<string, BotActivity>>;
	unread: readonly string[];
	pausedSchedules: readonly DeskSchedule[];
	waiting: string[];
	main: ReactNode;
	close: () => void;
	uncertainCard: (id: string) => ReactNode;
} {
	const [open, setOpen] = useState(opened);
	const [listed, setListed] = useState<readonly Listed[]>([]);
	const [sites, setSites] = useState<readonly Listed[]>([]);
	const [reconnecting, setReconnecting] = useState<readonly Listed[]>([]);
	const [uncertainTasks, setUncertainTasks] = useState<readonly string[]>([]);
	const [outsideTasks, setOutsideTasks] = useState<readonly DeskAction[]>([]);
	const [activity, setActivity] = useState<Readonly<Record<string, BotActivity>>>({});
	const [unread, setUnread] = useState<readonly string[]>([]);
	const [pausedSchedules, setPausedSchedules] = useState<readonly DeskSchedule[]>([]);
	const [lost, setLost] = useState<Record<string, string>>({});
	const now = useNow(TICK_MS, open);
	const frames = useRef(0);
	const latestTasks = useRef(tasks);
	useEffect(() => {
		latestTasks.current = tasks;
	}, [tasks]);

	useEffect(
		() =>
			followDesk(workspaceId, (frame) => {
				frames.current += 1;
				if (frame.deleted) dropBots(...frame.deleted);
				keepApprovals(...frame.requests.map(({ approval }) => approval));
				keepSiteRequests(...frame.sites.map(({ site }) => site));
				keepReconnects(...frame.reconnects.map(({ request }) => request));
				if (frame.tasks.length) keepTasks(frame.tasks);
				setListed(frame.requests.map(({ approval, ...asked }) => ({ id: approval.id, ...asked })));
				setSites(frame.sites.map(({ site, ...asked }) => ({ id: requestKey(site), ...asked })));
				setReconnecting(
					frame.reconnects.map(({ request, ...asked }) => ({ id: request.id, ...asked })),
				);
				setUncertainTasks(frame.tasks.map(({ id }) => id));
				setOutsideTasks(frame.actions);
				if (frame.activity) setActivity(frame.activity);
				if (frame.unread) setUnread(frame.unread);
				if (frame.schedules) setPausedSchedules(frame.schedules);
			}),
		[workspaceId, dropBots, keepApprovals, keepSiteRequests, keepReconnects, keepTasks],
	);

	const answeredOf = (
		id: string,
		label: string,
		at: string,
		via?: SiteAnsweredVia,
		settledBy?: { bot: string },
	) => ({
		answered: {
			label,
			where: via ?? "conversation",
			...(settledBy ? { bot: bot(settledBy.bot).name } : {}),
			at: sentAt(at).time,
			...(lost[id] ? { lost: lost[id] } : {}),
		},
	});

	const approvalRequests = listed.flatMap(({ id, title, workThread }): DeskRequest[] => {
		const approval = approvals[id];
		if (!approval) return [];
		const pending = approval.status === "pending";
		const at = approval.answeredAt ?? approval.usedAt ?? approval.askedAt;
		const { action, ...asked } = approval;
		return [
			{
				id,
				bot: { id: approval.bot, ...bot(approval.bot) },
				task: title,
				workThread,
				waited: minutes(approval.askedAt, pending ? now : Date.parse(at)),
				...(action.kind === "app"
					? { kind: "app-change" as const, approval: approvalOf(approval, action) }
					: action.kind === "push"
						? {
								kind: "push" as const,
								approval: pushApprovalOf(approval, action),
								app: action.app,
							}
						: { kind: "approval" as const, approval: { ...asked, action } }),
				...(pending ? {} : answeredOf(id, labelOf(approval), at, approval.answeredVia)),
			},
		];
	});
	const siteEntries = sites.flatMap(({ id, title, workThread }): DeskRequest[] => {
		const site = siteRequests[id];
		if (!site) return [];
		const pending = site.status === "pending";
		const at = site.answeredAt ?? site.lastAt;
		return [
			{
				id,
				bot: { id: site.bot, ...bot(site.bot) },
				task: title,
				workThread,
				waited: minutes(site.firstAt, pending ? now : Date.parse(at)),
				kind: "site",
				site,
				...(pending
					? {}
					: answeredOf(
							id,
							siteLabel(site.host, site.answer),
							at,
							site.answeredVia,
							site.settledBy,
						)),
			},
		];
	});
	const reconnectEntries = reconnecting.flatMap(({ id, title, workThread }): DeskRequest[] => {
		const reconnect = reconnects[id];
		if (!reconnect) return [];
		const { status, bot: by, askedAt, answeredAt, answeredVia, answeredFrom } = reconnect;
		const at = answeredAt ?? askedAt;
		const from = answeredFrom ? { bot: answeredFrom } : undefined;
		return [
			{
				id,
				bot: { id: by, ...bot(by) },
				task: title,
				workThread,
				waited: minutes(askedAt, status === "waiting" ? now : Date.parse(at)),
				kind: "reconnect",
				reconnect,
				...(status !== "waiting" && answeredOf(id, RECONNECTED[status], at, answeredVia, from)),
			},
		];
	});
	const uncertainEntry = (
		{ action, bot: by, title, workThread }: DeskAction,
		uncertain: UncertainAction,
	): DeskRequest => {
		const waiting = uncertain.status === "waiting";
		const asked = action.lostAt ?? action.sentAt;
		const at = action.answeredAt ?? asked;
		const change = uncertainChangeOf(uncertain, action);
		const push = uncertainPushOf(uncertain, action);
		return {
			id: action.id,
			bot: { id: by, ...bot(by) },
			task: title,
			workThread,
			waited: minutes(asked, waiting ? now : Date.parse(at)),
			...(change
				? { kind: "app-uncertain" as const, uncertain: change }
				: push && action.kind === "push"
					? { kind: "push-uncertain" as const, uncertain: push, app: action.app }
					: { kind: "uncertain" as const, uncertain }),
			...(waiting ? {} : answeredOf(action.id, uncertainLabel(uncertain), at, action.answeredVia)),
		};
	};
	const taskEntries = uncertainIn(tasks.filter(({ id }) => uncertainTasks.includes(id))).map(
		({ view, action, task }): DeskRequest => ({
			...uncertainEntry({ action, bot: task.bot.id, title: task.title }, uncertainOf(view, action)),
			...(task.bot.id === ditto ? {} : { conversation: { id: ditto, name: bot(ditto).name } }),
		}),
	);
	const schedules = useDeskSchedules({
		workspaceId,
		open,
		paused: pausedSchedules,
		nameOf: (id) => bot(id).name,
	});
	const scheduleEntry = (schedule: TeamSchedule) => ({
		id: schedule.id,
		bot: { id: schedule.bot.id, ...bot(schedule.bot.id) },
		task: schedule.what,
		waited: minutes(pausedAt(schedule), now),
		kind: "schedule" as const,
		schedule,
		since: momentInWords(pausedAt(schedule), schedule.zone, schedules.now),
		now: schedules.now,
		doors: schedules.doors,
	});
	const scheduleEntries = [
		...schedules.waiting.map((schedule) => scheduleEntry(schedule)),
		...schedules.settledHere.map(({ schedule, settled, at }) => ({
			...scheduleEntry(schedule),
			answered: {
				label:
					settled !== "deleted" && settled.next
						? `Resumed. The next run is ${momentInWords(settled.next, settled.zone, schedules.now)}.`
						: "Deleted",
				where: "desk",
				at: sentAt(at).time,
			},
		})),
	].sort((a, b) => pausedAt(a.schedule).localeCompare(pausedAt(b.schedule)));
	const requests: DeskRequest[] = [
		...approvalRequests,
		...siteEntries,
		...reconnectEntries,
		...taskEntries,
		...outsideTasks
			.filter(({ isOver }) => !isOver)
			.map((each) => uncertainEntry(each, uncertainOutsideTask(each)))
			.filter(needsAnAnswer),
		...scheduleEntries,
	];

	const settleOutsideTask = async (
		{ action }: DeskAction,
		answer: UncertainAnswer,
		via: AnsweredVia,
	) => {
		const seen = frames.current;
		const settled = await answerUncertain(workspaceId, action, answer, via);
		const { action: now } = settled;
		if (now && frames.current === seen) {
			setOutsideTasks((all) =>
				all.map((each) => (each.action.id === now.id ? { ...each, action: now } : each)),
			);
		}
		return settled;
	};

	const answer = async (id: string, decision: DeskDecision) => {
		if (decision.kind === "reconnect") {
			if (decision.answer === "reconnect") return leaveToReconnect(id, "desk");
			const seen = frames.current;
			const { request, refused } = await declineReconnect(workspaceId, id, "desk");
			if (request && frames.current === seen) keepReconnects(request);
			if (!refused) return undefined;
			if (!request || request.status === "waiting") return refused;
			setLost((all) => ({ ...all, [id]: RECONNECTED.declined }));
			return undefined;
		}
		if (decision.kind === "approval") {
			const approval = approvals[id];
			if (!approval) return "This request can’t be answered here";
			const seen = frames.current;
			const answered = await answerApproval(workspaceId, approval, decision.decision, "desk");
			if (answered.approval && frames.current === seen) keepApprovals(answered.approval);
			if (!("refused" in answered)) return undefined;
			if (answered.approval && answered.approval.status !== "pending") {
				setLost((all) => ({ ...all, [id]: DECIDED[decision.decision] }));
				return undefined;
			}
			return answered.refused;
		}
		if (decision.kind === "site" || decision.kind === "undo-site") {
			const site = siteRequests[id];
			if (!site) return "This request can’t be answered here";
			const given = decision.kind === "site" ? decision.answer : "undo";
			const seen = frames.current;
			const changed = await changeSiteRequest(workspaceId, site, given, "desk");
			if (changed.request && frames.current === seen) keepSiteRequests(changed.request);
			if (!("refused" in changed)) return undefined;
			if (given !== "undo" && changed.request && changed.request.status !== "pending") {
				setLost((all) => ({ ...all, [id]: siteLabel(site.host, given) }));
				return undefined;
			}
			return changed.refused;
		}
		const settle = async () => {
			const outside = outsideTasks.find(({ action }) => action.id === id);
			if (outside) return settleOutsideTask(outside, decision.decision, "desk");
			const found = uncertainIn(tasks).find(({ action }) => action.id === id);
			if (!found) return undefined;
			const seen = frames.current;
			const settled = await answerUncertain(workspaceId, found.action, decision.decision, "desk");
			const view = latestTasks.current.find(({ id }) => id === found.view.id);
			if (settled.action && view && frames.current === seen) {
				keepTasks([withAction(view, settled.action)]);
			}
			return settled;
		};
		const settled = await settle();
		if (!settled) return "This was already settled";
		if (settled.ok) return undefined;
		if (settled.action?.answer) {
			setLost((all) => ({ ...all, [id]: TRIED[decision.decision] }));
			return undefined;
		}
		return settled.refused;
	};

	const unanswered = requests.filter((request) => !request.answered && request.kind !== "schedule");
	return {
		activity,
		unread,
		pausedSchedules,
		waiting: unanswered.flatMap(({ bot, conversation }) => [bot.id, conversation?.id ?? bot.id]),
		link: {
			pending: unanswered.length,
			paused: schedules.waiting.length,
			open,
			onOpen: () => {
				if (!open) schedules.forgetSettled();
				setOpen(true);
			},
		},
		main: open ? (
			<>
				<Desk
					requests={requests}
					onAnswer={answer}
					onReadList={async (text, id) => {
						const site = siteRequests[id];
						return site ? readPastedList(workspaceId, site, text) : "This request is gone";
					}}
					onReadPrivateCode={(askedBy) => readPrivateCodeAtRisk(workspaceId, askedBy)}
					onOpenConversation={(id) => {
						setOpen(false);
						onOpenConversation(id);
					}}
					onOpenWorkThread={(id) => {
						const asked = requests.find(({ workThread }) => workThread === id);
						if (asked) onOpenWorkThread(id, asked.bot.id);
					}}
					onOpenApps={(id) => {
						setOpen(false);
						onOpenConversation(id);
						onOpenApps(id);
					}}
				/>
				{schedules.sheets}
			</>
		) : undefined,
		close: () => setOpen(false),
		uncertainCard: (id) => {
			const outside = outsideTasks.find(({ action }) => action.id === id);
			if (!outside) return null;
			const uncertain = uncertainOutsideTask(outside);
			const change = uncertainChangeOf(uncertain, outside.action);
			const onAnswer = async (given: UncertainAnswer) => {
				const settled = await settleOutsideTask(outside, given, "conversation");
				return settled.ok ? undefined : settled.refused;
			};
			const push = uncertainPushOf(uncertain, outside.action);
			if (push && outside.action.kind === "push") {
				return (
					<UncertainPushRequest uncertain={push} app={outside.action.app} onAnswer={onAnswer} />
				);
			}
			return change ? (
				<UncertainAppRequest uncertain={change} onAnswer={onAnswer} />
			) : (
				<UncertainCard action={uncertain} onAnswer={onAnswer} />
			);
		},
	};
}
