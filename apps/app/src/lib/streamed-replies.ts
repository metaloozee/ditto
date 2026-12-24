import type { ConversationEvent } from "#/bot-rpc.ts";

export type StreamedReplies = ReturnType<typeof streamedReplies>;

export function streamedReplies() {
	const replies = new Map<string, string>();
	const listeners = new Map<string, Set<() => void>>();
	const write = (turn: string, reply: string) => {
		if (replies.get(turn) === reply) return;
		replies.set(turn, reply);
		for (const tell of listeners.get(turn) ?? []) tell();
	};
	return {
		read: (turn: string | undefined) => (turn === undefined ? undefined : replies.get(turn)),
		listen: (turn: string | undefined, tell: () => void) => {
			if (turn === undefined) return () => {};
			const those = listeners.get(turn) ?? new Set();
			listeners.set(turn, those.add(tell));
			return () => {
				those.delete(tell);
				if (!those.size) listeners.delete(turn);
			};
		},
		take: (event: ConversationEvent, shownReply: (turn: string) => string | undefined) => {
			if (event.type === "delta") {
				const { turnId, at, text } = event;
				const reply = replies.get(turnId) ?? shownReply(turnId);
				if (reply === undefined || at > reply.length || at + text.length <= reply.length) return;
				write(turnId, reply.slice(0, at) + text);
				return;
			}
			const turns = event.type === "turn" ? [event.turn] : event.type === "sync" ? event.turns : [];
			for (const { id, reply, status } of turns) {
				if (status === "running" || replies.has(id)) write(id, reply);
			}
		},
	};
}
