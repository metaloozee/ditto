// The live Desk for the home page: every bot's approval requests, site requests and uncertain
// actions from the Workspace's feed, kept in the page's one record of each, so the Desk and each
// conversation's card settle together.
import { type ReactNode, useEffect, useRef, useState } from "react";

import { sentAt } from "#/components/conversation-history.tsx";
import { type DeskDecision, type DeskRequest, Desk } from "#/components/desk.tsx";
import type { DeskLink } from "#/components/workspace.tsx";
import { answerApproval, type Decision } from "#/lib/approvals.ts";
import { followDesk } from "#/lib/desk.ts";
import { changeSiteRequest, readPastedList, requestKey } from "#/lib/site-requests.ts";
import { answerUncertain, type UncertainAction, uncertainOf } from "#/lib/tasks.ts";
import type {
	ActionApproval,
	AnsweredVia,
	BlockedSite,
	Member,
	SiteAnswer,
	TaskAction,
	TaskView,
	UncertainAnswer,
} from "#/workspace-rpc.ts";

/** How often the Desk's waiting times move on. */
const TICK_MS = 30_000;

const DECIDED: Record<Decision, string> = {
	approve: "Allowed once",
	always: "Always allowed",
	decline: "Denied",
};

const TRIED: Record<UncertainAnswer, string> = {
	once: "One more try",
	declined: "Not tried again",
};

/** What was decided, as the request's card says it. */
function labelOf({ status, always }: ActionApproval) {
	if (status === "declined") return "Denied";
	if (status === "expired") return "Expired";
	if (status === "withdrawn") return "Withdrawn";
	return always ? "Always allowed" : "Allowed once";
}

/** What an answer to the request for `host` decides, as the Desk says it. */
function siteLabel(host: string, answer: SiteAnswer | undefined) {
	if (answer?.kind === "not-now") return "Not now";
	if (answer?.kind === "all") return "All sites allowed";
	return `${host} allowed`;
}

const uncertainLabel = ({ status }: UncertainAction) =>
	status === "once" || status === "declined" ? TRIED[status] : "Expired";

const minutes = (from: string, to: number) =>
	Math.max(0, Math.floor((to - Date.parse(from)) / 60_000));

/** `view` with `action` as it now stands. */
const withAction = (view: TaskView, action: TaskAction): TaskView => ({
	...view,
	actions: view.actions.map((each) => (each.id === action.id ? action : each)),
});

/** Each uncertain action of `tasks`, with the task it was sent for. */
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
	tasks,
	keepTasks,
	ditto,
	bot,
	onOpenConversation,
}: {
	workspaceId: string;
	dropBots: (...deleted: Member[]) => void;
	/** The page's approvals by ID, which the conversations' cards show too. */
	approvals: Record<string, ActionApproval>;
	keepApprovals: (...kept: ActionApproval[]) => void;
	/** The page's site requests by key, which the conversations' cards show too. */
	siteRequests: Record<string, BlockedSite>;
	keepSiteRequests: (...kept: BlockedSite[]) => void;
	/** The page's tasks, whose uncertain actions Ditto's conversation shows too. */
	tasks: readonly TaskView[];
	keepTasks: (kept: TaskView[]) => void;
	/** Ditto's ID: every uncertain action's card sits in its conversation, in the task pill. */
	ditto: string;
	/** A bot's name and face, by its ID. */
	bot: (id: string) => { name: string; face: ReactNode };
	/** Opens the conversation of the bot with this ID. */
	onOpenConversation: (id: string) => void;
}): { link: DeskLink; main: ReactNode; close: () => void } {
	const [open, setOpen] = useState(false);
	// The approvals and site requests the feed lists, in its order, with what each is for.
	const [listed, setListed] = useState<readonly { id: string; title: string }[]>([]);
	const [sites, setSites] = useState<readonly { id: string; title: string }[]>([]);
	// The tasks the feed lists for an uncertain action: one that recovered leaves the feed, and the
	// page's record of it may only hear so from Ditto's socket.
	const [uncertainTasks, setUncertainTasks] = useState<readonly string[]>([]);
	// What the owner pressed on the Desk, by request, when another answer came first.
	const [lost, setLost] = useState<Record<string, string>>({});
	const [now, setNow] = useState(() => Date.now());
	// Frames seen so far. An answer's response that crossed one is older than the feed, which
	// always follows the answer with a frame of its own, so only the feed's state is kept.
	const frames = useRef(0);
	// The page's tasks as last rendered, so an answer's response lands on the task as it is now.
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
				if (frame.tasks.length) keepTasks(frame.tasks);
				setListed(frame.requests.map(({ approval, title }) => ({ id: approval.id, title })));
				setSites(frame.sites.map(({ site, title }) => ({ id: requestKey(site), title })));
				setUncertainTasks(frame.tasks.map(({ id }) => id));
			}),
		[workspaceId, dropBots, keepApprovals, keepSiteRequests, keepTasks],
	);
	useEffect(() => {
		if (!open) return;
		setNow(Date.now());
		const timer = setInterval(() => setNow(Date.now()), TICK_MS);
		return () => clearInterval(timer);
	}, [open]);

	/** How a request was settled, unless it waits: `at` is when, `via` where. */
	const answeredOf = (
		id: string,
		label: string,
		at: string,
		via?: AnsweredVia,
		settledBy?: BlockedSite["settledBy"],
	) => ({
		answered: {
			label,
			where: via ?? "conversation",
			...(settledBy ? { bot: bot(settledBy.bot).name } : {}),
			at: sentAt(at).time,
			...(lost[id] ? { lost: lost[id] } : {}),
		},
	});

	const approvalRequests = listed.flatMap(({ id, title }): DeskRequest[] => {
		const approval = approvals[id];
		if (!approval) return [];
		const pending = approval.status === "pending";
		const at = approval.answeredAt ?? approval.usedAt ?? approval.askedAt;
		return [
			{
				id,
				bot: { id: approval.bot, ...bot(approval.bot) },
				task: title,
				waited: minutes(approval.askedAt, pending ? now : Date.parse(at)),
				kind: "approval",
				approval,
				...(pending ? {} : answeredOf(id, labelOf(approval), at, approval.answeredVia)),
			},
		];
	});
	const siteEntries = sites.flatMap(({ id, title }): DeskRequest[] => {
		const site = siteRequests[id];
		if (!site) return [];
		const pending = site.status === "pending";
		const at = site.answeredAt ?? site.lastAt;
		return [
			{
				id,
				bot: { id: site.bot, ...bot(site.bot) },
				task: title,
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
	const uncertainEntries = uncertainIn(tasks.filter(({ id }) => uncertainTasks.includes(id))).map(
		({ view, action, task }): DeskRequest => {
			const uncertain = uncertainOf(view, action);
			const waiting = uncertain.status === "waiting";
			const asked = action.lostAt ?? action.sentAt;
			const at = action.answeredAt ?? asked;
			return {
				id: action.id,
				bot: { id: task.bot.id, ...bot(task.bot.id) },
				...(task.bot.id === ditto ? {} : { conversation: { id: ditto, name: bot(ditto).name } }),
				task: task.title,
				waited: minutes(asked, waiting ? now : Date.parse(at)),
				kind: "uncertain",
				uncertain,
				...(waiting
					? {}
					: answeredOf(action.id, uncertainLabel(uncertain), at, action.answeredVia)),
			};
		},
	);
	const requests = [...approvalRequests, ...siteEntries, ...uncertainEntries];

	const answer = async (id: string, decision: DeskDecision) => {
		if (decision.kind === "approval") {
			const approval = approvals[id];
			if (!approval) return "This request can’t be answered here";
			const seen = frames.current;
			const answered = await answerApproval(workspaceId, approval, decision.decision, "desk");
			if (answered.approval && frames.current === seen) keepApprovals(answered.approval);
			if (!("refused" in answered)) return undefined;
			// Another answer came first: the card settles on it, and the Desk says so.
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
		const found = uncertainIn(tasks).find(({ action }) => action.id === id);
		if (!found) return "This was already settled";
		const seen = frames.current;
		const settled = await answerUncertain(workspaceId, found.action, decision.decision, "desk");
		const view = latestTasks.current.find(({ id }) => id === found.view.id);
		if (settled.action && view && frames.current === seen) {
			keepTasks([withAction(view, settled.action)]);
		}
		if (settled.ok) return undefined;
		if (settled.action?.answer) {
			setLost((all) => ({ ...all, [id]: TRIED[decision.decision] }));
			return undefined;
		}
		return settled.refused;
	};

	return {
		link: {
			pending: requests.filter((request) => !request.answered).length,
			open,
			onOpen: () => setOpen(true),
		},
		main: open ? (
			<Desk
				requests={requests}
				onAnswer={answer}
				onReadList={async (text, id) => {
					const site = siteRequests[id];
					return site ? readPastedList(workspaceId, site, text) : "This request is gone";
				}}
				onOpenConversation={(id) => {
					setOpen(false);
					onOpenConversation(id);
				}}
			/>
		) : undefined,
		close: () => setOpen(false),
	};
}
