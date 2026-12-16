// Group threads on live data: the sidebar's Threads, the open thread's messages, its Members
// sheet and New thread, read through the Worker and read again every few seconds while open.
import { type ReactNode, useCallback, useEffect, useState } from "react";

import type { Account } from "#/components/account.tsx";
import {
	GroupThreadMessages,
	MembersButton,
	NewThread,
	ThreadMembersSheet,
} from "#/components/team.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { type GroupThread, MonogramFace, type TeamBot } from "#/components/workspace.tsx";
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
import type { GroupThreadRecord, Member, ThreadView } from "#/workspace-rpc.ts";

/** How often the thread list, and the open thread, are read again. */
const FOLLOW_MS = 2000;

const NOT_REACHED = "Ditto couldn’t be reached. Check your connection and try again.";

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

	const refresh = useCallback(async () => {
		const [list, open] = await Promise.all([
			listThreads(workspaceId),
			active ? readThread(workspaceId, active) : undefined,
		]);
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

	const botOf = ({ id, name }: Member): TeamBot =>
		team.find((bot) => bot.id === id) ?? {
			id,
			name,
			role: "Specialist",
			face: <MonogramFace letter={Array.from(name)[0]?.toUpperCase() ?? "?"} />,
		};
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
		setActive(id);
		setView(undefined);
		setMembersOpen(false);
		if (id) onOpen();
	};

	const changed = (made: ThreadView | { refused: string } | null) => {
		if (made && "refused" in made) toast({ state: "error", message: made.refused });
		else if (!made)
			toast({ state: "error", message: "Members didn’t change", description: NOT_REACHED });
		else setView(made);
	};

	const send = async (text: string) => {
		if (!active) return;
		const said = await sayInThread(workspaceId, active, {
			operation: crypto.randomUUID(),
			text,
		});
		if (said && "refused" in said) toast({ state: "error", message: said.refused });
		else if (!said)
			toast({ state: "error", message: "Your message didn’t send", description: NOT_REACHED });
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
					const made = await startThread(workspaceId, {
						operation: crypto.randomUUID(),
						members: members.map(({ id }) => id),
						...(name ? { name } : {}),
					});
					if (!made) return NOT_REACHED;
					if ("refused" in made) return made.refused;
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
		sheets,
	};
}
