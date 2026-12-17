// Group threads on live data: the sidebar's Threads, the open thread's messages, its Members
// sheet and New thread, read through the Worker and read again every few seconds while open.
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";

import type { Account } from "#/components/account.tsx";
import {
	GroupThreadMessages,
	MembersButton,
	NewThread,
	ThreadMembersSheet,
} from "#/components/team.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { type GroupThread, type TeamBot, teamBotOf } from "#/components/workspace.tsx";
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
import { type GroupThreadRecord, THREAD_MESSAGE_LENGTH, type ThreadView } from "#/workspace-rpc.ts";

/** How often the thread list, and the open thread, are read again. */
const FOLLOW_MS = 2000;

/**
 * The operation for `input`: the one its last unanswered try used, so trying the same thing again
 * after an answer was lost doesn't do it twice, or a new one.
 */
function operationFor(tried: { current?: { input: string; operation: string } }, input: string) {
	if (tried.current?.input !== input) tried.current = { input, operation: crypto.randomUUID() };
	return tried.current.operation;
}

/**
 * The workspace's group threads, each bot as `team` shows it, Ditto first. `onOpen` runs when the
 * owner opens a thread, so the page can leave whatever it showed.
 */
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
	// Text that didn't send, by thread, until the owner sends again.
	const [drafts, setDrafts] = useState<Record<string, string>>({});
	const said = useRef<{ input: string; operation: string }>(undefined);
	const started = useRef<{ input: string; operation: string }>(undefined);

	// Reads are numbered as they start. One applies only if nothing later has: a later read, or a
	// change the owner made, which `outdate` marks so reads already on their way don't undo it.
	const reads = useRef(0);
	const applied = useRef(0);
	const outdate = () => {
		applied.current = ++reads.current;
	};
	const refresh = useCallback(async () => {
		const at = ++reads.current;
		const [list, open] = await Promise.all([
			listThreads(workspaceId),
			active ? readThread(workspaceId, active) : undefined,
		]);
		if (at < applied.current || (!list && !open)) return;
		applied.current = at;
		if (list) setRecords(list);
		if (open) setView(open);
	}, [workspaceId, active]);

	useEffect(() => {
		let live = true;
		const read = () => void (live && refresh());
		read();
		const timer = window.setInterval(read, FOLLOW_MS);
		return () => {
			live = false;
			window.clearInterval(timer);
		};
	}, [refresh]);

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
	const open = view && view.id === active ? view : undefined;
	const thread = open ? shown(open) : list.find(({ id }) => id === active);

	const select = (id: string | undefined) => {
		outdate();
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
			outdate();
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

	const send = async (text: string) => {
		const id = active;
		if (!id) return;
		// The composer fills its field only when the draft changes, so it has to see the draft gone
		// before the same text comes back.
		flushSync(() => draft(id, undefined));
		if (text.length > THREAD_MESSAGE_LENGTH) {
			draft(id, text);
			toast({
				state: "error",
				message: "Your message is too long",
				description: `Use ${THREAD_MESSAGE_LENGTH.toLocaleString()} characters or fewer.`,
			});
			return;
		}
		const operation = operationFor(said, `${id}\n${text}`);
		const answer = await sayInThread(workspaceId, id, { operation, text });
		if (answer) said.current = undefined;
		if (answer && "refused" in answer) toast({ state: "error", message: answer.refused });
		else if (!answer)
			toast({ state: "error", message: "Your message didn’t send", description: UNREACHABLE });
		if (!answer || "refused" in answer) draft(id, text);
		else outdate();
		await refresh();
	};

	let messages: ReactNode;
	if (thread) {
		messages = (
			<MessageScrollerItem messageId={thread.id}>
				<GroupThreadMessages
					items={open ? threadItems(open.entries, botOf) : []}
					{...(open?.stop ? { stop: threadStop(open.stop, botOf) } : {})}
				/>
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
					onAdd={(bot) => void addToThread(workspaceId, thread.id, bot.id).then(changed)}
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
					outdate();
					setRecords((was) => [made, ...was.filter(({ id }) => id !== made.id)]);
					select(made.id);
					return undefined;
				}}
			/>
		</>
	);

	return {
		/** The open thread, if one is. */
		thread,
		links: { list, active: thread?.id, onSelect: select, onNew: () => setCreating(true) },
		close: () => select(undefined),
		messages,
		panelActions: thread && <MembersButton thread={thread} onClick={() => setMembersOpen(true)} />,
		send,
		/** What the open thread's composer should hold: text of its that didn't send. */
		draft: thread ? drafts[thread.id] : undefined,
		sheets,
	};
}
