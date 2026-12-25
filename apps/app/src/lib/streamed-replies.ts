import type { ConversationEvent } from "#/bot-rpc.ts";

export type StreamedReplies = ReturnType<typeof streamedReplies>;

export function streamedReplies() {
	const replies = new Map<string, { bot: string; text: string }>();
	const listeners = new Map<string, Set<() => void>>();
	const write = (bot: string, turn: string, text: string) => {
		if (replies.get(turn)?.text === text) return;
		replies.set(turn, { bot, text });
		for (const tell of listeners.get(turn) ?? []) tell();
	};
	return {
		read: (turn: string | undefined) => (turn === undefined ? undefined : replies.get(turn)?.text),
		listen: (turn: string | undefined, tell: () => void) => {
			if (turn === undefined) return () => {};
			const those = listeners.get(turn) ?? new Set();
			listeners.set(turn, those.add(tell));
			return () => {
				those.delete(tell);
				if (!those.size) listeners.delete(turn);
			};
		},
		held: () => replies.size > 0,
		settle: (turns: readonly (string | undefined)[]) => {
			for (const turn of turns) if (turn !== undefined) replies.delete(turn);
		},
		forget: (bot: string) => {
			for (const [turn, reply] of replies) if (reply.bot === bot) replies.delete(turn);
		},
		take: (
			bot: string,
			event: ConversationEvent,
			shownReply: (turn: string) => string | undefined,
		) => {
			if (event.type === "delta") {
				const { turnId, at, text } = event;
				const reply = replies.get(turnId)?.text ?? shownReply(turnId);
				if (reply === undefined || at > reply.length || at + text.length <= reply.length) return;
				write(bot, turnId, reply.slice(0, at) + text);
				return;
			}
			const turns = event.type === "turn" ? [event.turn] : event.type === "sync" ? event.turns : [];
			for (const { id, reply, status } of turns) {
				if (status === "running" || replies.has(id)) write(bot, id, reply);
			}
		},
	};
}
