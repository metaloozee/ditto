import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import type { ConversationEvent } from "#/bot-rpc.ts";
import type { ReplyLink } from "#/components/conversation-history.tsx";
import { toast } from "#/components/ui/toast.tsx";
import type { Draft } from "#/components/workspace.tsx";
import { followConversation } from "#/lib/conversation-socket.ts";
import { apply, type Exchange, fromTurn, prepend, unsettled } from "#/lib/exchanges.ts";
import { streamedReplies } from "#/lib/streamed-replies.ts";
import { discardUnsent, historyTurns, startTurn } from "#/lib/turn.ts";

export function useWorkThreadTalk(
	workspaceId: string,
	id: string,
	onEvent: (event: ConversationEvent) => void,
) {
	const [exchanges, setExchanges] = useState<Exchange[]>([]);
	const [synced, setSynced] = useState(false);
	const [earlier, setEarlier] = useState<number | null>();
	const [reading, setReading] = useState<"loading" | "failed">();
	const [link, setLink] = useState<ReplyLink>("live");
	const [replies] = useState(streamedReplies);
	const [refused, setRefused] = useState<Draft[]>([]);
	const socket = useRef<ReturnType<typeof followConversation> | null>(null);
	const latest = useRef({ exchanges, onEvent });
	useLayoutEffect(() => {
		latest.current = { exchanges, onEvent };
		if (!replies.held()) return;
		replies.settle(exchanges.flatMap((each) => (each.status === "running" ? [] : (each.id ?? []))));
	});

	const read = useCallback(
		async (before?: number) => {
			setReading("loading");
			const page = await historyTurns(workspaceId, { workThread: id }, before);
			setReading(page ? undefined : "failed");
			if (!page) return;
			setExchanges((all) => prepend(page.turns.map(fromTurn), all));
			setEarlier(page.earlier);
		},
		[workspaceId, id],
	);

	useEffect(() => {
		void read();
		const followed = followConversation(
			workspaceId,
			{ workThread: id },
			{
				following: () =>
					latest.current.exchanges.filter(unsettled).flatMap((exchange) => exchange.id ?? []),
				after: () => latest.current.exchanges.flatMap((exchange) => exchange.id ?? []).at(-1),
				onEvent: (event) => {
					replies.take(
						id,
						event,
						(turn) => latest.current.exchanges.find((each) => each.id === turn)?.reply,
					);
					if (event.type === "delta") return;
					latest.current.onEvent(event);
					setExchanges((all) => apply(all, event));
					if (event.type === "sync") setSynced(true);
				},
				onLink: setLink,
			},
		);
		socket.current = followed;
		return () => followed.close();
	}, [workspaceId, id, read, replies]);

	const queued = exchanges.filter(({ status }) => status === "queued");

	const send = async (message: string) => {
		const key = crypto.randomUUID();
		const at = new Date().toISOString();
		setRefused([]);
		setExchanges((all) => [...all, { key, message, reply: "", status: "queued", at, shares: [] }]);
		const taken = await startTurn(workspaceId, { workThread: id }, message, key);
		setExchanges((all) => {
			const sent = all.find((each) => each.key === key);
			if (!sent || sent.id) return all;
			const isRead = all.some(({ steered }) => steered?.some((each) => each.id === taken?.id));
			if (!taken || isRead) return all.filter((each) => each !== sent);
			return all.map((each) => (each === sent ? { ...sent, id: taken.id } : each));
		});
		if (taken) return;
		setRefused((all) => [...all, { id: key, message }]);
		toast({
			id: "notice-thread-message",
			state: "error",
			message: "Your message wasn’t sent",
			description: "It’s back in the message box.",
		});
	};

	const discard = async (keys: readonly string[]) => {
		setRefused((all) => all.filter((each) => !keys.includes(each.id)));
		const ids = queued.flatMap((each) => (each.id && keys.includes(each.key) ? [each.id] : []));
		if (ids.length === 0 || !(await discardUnsent(workspaceId, { workThread: id }, ids))) return;
		setExchanges((all) => apply(all, { type: "unsentTaken", ids }));
	};

	return {
		exchanges: exchanges.filter(({ status }) => status !== "queued"),
		queued,
		refused,
		send,
		discard,
		isOpening: !synced && exchanges.length === 0,
		hasEarlier: typeof earlier === "number",
		loadingEarlier: reading === "loading" && typeof earlier === "number",
		earlierFailed: reading === "failed",
		loadEarlier: () => {
			if (typeof earlier === "number" && !reading) void read(earlier);
		},
		retryEarlier: () => void read(earlier ?? undefined),
		link,
		retry: () => socket.current?.retry(),
		replies,
	};
}
