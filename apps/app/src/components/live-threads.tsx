import { type ReactNode, useRef, useState } from "react";
import { flushSync } from "react-dom";

import type { Account } from "#/components/account.tsx";
import {
	GroupThreadMessages,
	MembersButton,
	NewThread,
	ThreadMembersSheet,
	ThreadWithoutBots,
} from "#/components/team.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { type GroupThread, type TeamBot, teamBotOf } from "#/components/workspace.tsx";
import { usePolling } from "#/hooks/use-polling.ts";
import { followed, keptIfSame } from "#/lib/follow-thread.ts";
import { UNREACHABLE } from "#/lib/model-access-api.ts";
import {
	addToThread,
	listThreads,
	readThread,
	removeFromThread,
	sayInThread,
	startThread,
	threadItems,
	threadStop,
} from "#/lib/threads.ts";
import { browserTimeZone } from "#/lib/turn.ts";
import type { GroupThreadRecord, ThreadView } from "#/workspace-rpc.ts";

const FOLLOW_MS = 2000;

const dateToday = () => new Date().toDateString();

function operationFor(tried: { current?: { input: string; operation: string } }, input: string) {
	if (tried.current?.input !== input) tried.current = { input, operation: crypto.randomUUID() };
	return tried.current.operation;
}

export function useGroupThreads({
	workspaceId,
	owner,
	team,
	onOpen,
}: {
	workspaceId: string;
	owner: Account;
	team: readonly TeamBot[];
	onOpen: () => void;
}) {
	const [records, setRecords] = useState<GroupThreadRecord[]>([]);
	const [active, setActive] = useState<string>();
	const [view, setView] = useState<ThreadView>();
	const [creating, setCreating] = useState(false);
	const [membersOpen, setMembersOpen] = useState(false);
	const [drafts, setDrafts] = useState<Record<string, string>>({});
	const said = useRef<{ input: string; operation: string }>(undefined);
	const started = useRef<{ input: string; operation: string }>(undefined);

	const [, redrawDayLabelsOnceTheDateChanges] = useState(dateToday);
	const open = view && view.id === active ? view : undefined;

	const { readNow, dropReadsUnderWay } = usePolling({
		read: async () => {
			const [list, read] = await Promise.all([
				listThreads(workspaceId),
				active ? readThread(workspaceId, active, open?.entries.at(-1)?.seq) : undefined,
			]);
			return list || read ? { list, read } : null;
		},
		onAnswer: ({ list, read }) => {
			redrawDayLabelsOnceTheDateChanges(dateToday());
			if (list) setRecords((held) => keptIfSame(held, list));
			if (read) setView((held) => followed(held, read));
		},
		everyMs: FOLLOW_MS,
		subject: `${workspaceId} ${active ?? ""}`,
	});

	const botOf = teamBotOf(team);
	const shown = (record: GroupThreadRecord): GroupThread => ({
		id: record.id,
		...(record.name ? { name: record.name } : {}),
		members: record.members.map(botOf),
		...(record.last
			? {
					last: {
						from: record.last.from === "owner" ? "owner" : botOf(record.last.from),
						text: record.last.text,
					},
				}
			: {}),
	});
	const list = records.map(shown);
	const thread = open ? shown(open) : list.find(({ id }) => id === active);

	const select = (id: string | undefined) => {
		dropReadsUnderWay();
		setActive(id);
		setView(undefined);
		setMembersOpen(false);
		if (id) onOpen();
	};

	const changed = (made: ThreadView | { refused: string } | null) => {
		if (made && "refused" in made) toast({ state: "error", message: made.refused });
		else if (!made)
			toast({ state: "error", message: "Members didn’t change", description: UNREACHABLE });
		else {
			dropReadsUnderWay();
			setView(made);
		}
	};

	const draft = (id: string, text: string | undefined) =>
		setDrafts((was) => {
			const next = { ...was };
			if (text === undefined) delete next[id];
			else next[id] = text;
			return next;
		});

	const showDraftGone = (id: string) => flushSync(() => draft(id, undefined));

	const send = async (text: string) => {
		const id = active;
		if (!id) return;
		showDraftGone(id);
		const operation = operationFor(said, `${id}\n${text}`);
		const answer = await sayInThread(workspaceId, id, {
			operation,
			text,
			zone: browserTimeZone(),
		});
		if (answer) said.current = undefined;
		if (answer && "refused" in answer) toast({ state: "error", message: answer.refused });
		else if (!answer)
			toast({ state: "error", message: "Your message didn’t send", description: UNREACHABLE });
		if (!answer || "refused" in answer) draft(id, text);
		else dropReadsUnderWay();
		await readNow();
	};

	const add = (bot: TeamBot) => {
		if (active) void addToThread(workspaceId, active, bot.id).then(changed);
	};

	let messages: ReactNode;
	if (thread) {
		messages = (
			<MessageScrollerItem messageId={thread.id}>
				<GroupThreadMessages
					items={open ? threadItems(open.entries, botOf) : []}
					answering={open?.members.filter(({ id }) => open.answering?.includes(id)).map(botOf)}
					{...(open?.stop ? { stop: threadStop(open.stop, botOf) } : {})}
				/>
				{open?.members.length === 0 && <ThreadWithoutBots bots={team} onAdd={add} />}
			</MessageScrollerItem>
		);
	}

	const sheets = (
		<>
			{thread && (
				<ThreadMembersSheet
					thread={thread}
					bots={team}
					owner={owner}
					open={membersOpen}
					onOpenChange={setMembersOpen}
					onAdd={add}
					onRemove={(bot) => void removeFromThread(workspaceId, thread.id, bot.id).then(changed)}
				/>
			)}
			<NewThread
				open={creating}
				onOpenChange={setCreating}
				bots={team}
				onCreate={async ({ members, name }) => {
					const order = { members: members.map(({ id }) => id), ...(name ? { name } : {}) };
					const operation = operationFor(started, JSON.stringify(order));
					const made = await startThread(workspaceId, { operation, ...order });
					if (!made) return UNREACHABLE;
					started.current = undefined;
					if ("refused" in made) return made.refused;
					dropReadsUnderWay();
					setRecords((was) => [made, ...was.filter(({ id }) => id !== made.id)]);
					select(made.id);
					return undefined;
				}}
			/>
		</>
	);

	return {
		thread,
		links: { list, active: thread?.id, onSelect: select, onNew: () => setCreating(true) },
		close: () => select(undefined),
		messages,
		panelActions: thread && <MembersButton thread={thread} onClick={() => setMembersOpen(true)} />,
		send,
		draft: thread ? drafts[thread.id] : undefined,
		sheets,
	};
}
