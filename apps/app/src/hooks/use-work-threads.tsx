import { type ReactNode, useEffect, useRef, useState } from "react";

import type { TurnPublication } from "#/bot-rpc.ts";
import { sentAt } from "#/components/conversation-history.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { toast } from "#/components/ui/toast.tsx";
import {
	EarlierWorkThreads,
	focusAfterThread,
	type LeftFor,
	useStopWorkThread,
	WorkThreadCards,
} from "#/components/work-threads.tsx";
import { useNow } from "#/hooks/use-now.ts";
import type { Exchange } from "#/lib/exchanges.ts";
import { placed, stopWorkThread, type WorkThread } from "#/lib/work-threads.ts";
import type { WorkThreadView } from "#/workspace-rpc.ts";

const TICK_MS = 30_000;

function dayAndTime(at: string): string {
	const { day, time } = sentAt(at);
	return day === "Today" ? time : `${day}, ${time}`;
}

function failureOf({ state, missing }: WorkThreadView): string | undefined {
	if (state !== "failed") return undefined;
	return missing
		? `The result still lacks something. ${missing.join(" ")}`
		: "It stopped without a result each time it tried.";
}

export function useThreadFocus(openedId: string | undefined) {
	const [openedByOwner, setOpenedByOwner] = useState<string>();
	const leftFor = useRef<LeftFor>("card");
	const shownId = useRef(openedId);
	useEffect(() => {
		const left = shownId.current;
		shownId.current = openedId;
		if (left === undefined || openedId !== undefined) return;
		focusAfterThread(left, leftFor.current);
		leftFor.current = "card";
	}, [openedId]);
	return {
		takesFocus: openedId !== undefined && openedByOwner === openedId,
		opensByOwner: setOpenedByOwner,
		leavesFor: (to: LeftFor) => {
			leftFor.current = to;
		},
	};
}

export function useWorkThreads({
	workspaceId,
	views,
	keep,
	openedId,
	isDeleted,
	marked,
	onOpen,
	onClose,
}: {
	workspaceId: string;
	views: readonly WorkThreadView[];
	keep: (...kept: WorkThreadView[]) => void;
	openedId: string | undefined;
	isDeleted: (bot: string) => boolean;
	marked: (files: TurnPublication[]) => (TurnPublication & { deleted?: boolean })[];
	onOpen: (id: string, bot: string) => void;
	onClose: () => void;
}) {
	const now = useNow(
		TICK_MS,
		views.some(({ endedAt }) => endedAt === undefined),
	);
	const stopping = useStopWorkThread((id) => {
		void stopWorkThread(workspaceId, id).then((answer) => {
			if ("stopped" in answer) return keep(answer.stopped);
			toast({
				id: "notice-stop-thread",
				state: "error",
				message: "The thread didn’t stop",
				description: answer.refused,
			});
		});
	});
	const focus = useThreadFocus(openedId);

	const shown = (view: WorkThreadView): WorkThread => {
		const { createdAt, endedAt, filesUnsaved, result, missing: _, ...rest } = view;
		const until = endedAt ? Date.parse(endedAt) : now;
		return {
			...rest,
			minutes: Math.max(0, Math.floor((until - Date.parse(createdAt)) / 60_000)),
			failure: failureOf(view),
			...(filesUnsaved && {
				filesUnsaved: filesUnsaved.savedAt ? { savedAt: dayAndTime(filesUnsaved.savedAt) } : {},
			}),
			...(result && { result: { ...result, files: marked(result.files) } }),
		};
	};
	const doors = {
		onOpen: (id: string) => {
			const view = views.find((each) => each.id === id);
			if (!view) return;
			focus.opensByOwner(id);
			onOpen(id, view.bot);
		},
		onStop: stopping.ask,
	};
	const view = views.find(({ id }) => id === openedId);
	const opened = view && !isDeleted(view.bot) ? view : undefined;
	return {
		opened: opened && {
			bot: opened.bot,
			brief: opened.brief,
			thread: shown(opened),
			takesFocus: focus.takesFocus,
			onStop: stopping.ask,
			onLeave: (to: LeftFor = "card") => {
				focus.leavesFor(to);
				onClose();
			},
		},
		sheet: stopping.sheet,
		cardsIn: (bot: string, exchanges: readonly Exchange[]) => {
			const { earlier, above, after } = placed(
				views.filter((each) => each.bot === bot),
				exchanges,
			);
			const isAnyAbove = earlier.length > 0 || above.length > 0;
			return {
				above: isAnyAbove && (
					<MessageScrollerItem messageId="earlier-threads" className="flex flex-col gap-2">
						<EarlierWorkThreads threads={earlier.map(shown)} {...doors} />
						<WorkThreadCards threads={above.map(shown)} {...doors} />
					</MessageScrollerItem>
				),
				after: (exchange: string): ReactNode => {
					const threads = after.get(exchange);
					return (
						threads && (
							<MessageScrollerItem key={`threads:${exchange}`} messageId={`threads:${exchange}`}>
								<WorkThreadCards threads={threads.map(shown)} {...doors} />
							</MessageScrollerItem>
						)
					);
				},
			};
		},
	};
}
