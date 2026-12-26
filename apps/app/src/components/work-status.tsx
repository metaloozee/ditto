import { StopCircleIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Beacon, Cipher, Knot, Pinwheel, Tide } from "loading-dev";
import { useState } from "react";
import { TextMorph } from "torph/react";

import type { TurnWork } from "#/bot-rpc.ts";
import { ConversationBubble, ConversationContent } from "#/components/ui/conversation.tsx";
import type { AppUse } from "#/lib/apps.ts";

const WORK = {
	thinking: { Loader: Tide, says: "Thinking" },
	apps: { Loader: Beacon, says: "Looking in your apps" },
	web: { Loader: Pinwheel, says: "Using the browser" },
	computer: { Loader: Cipher, says: "Using the computer" },
	memory: { Loader: Knot, says: "Updating memory" },
} as const;

type UsedApp = Pick<AppUse, "kind"> & { app: Pick<AppUse["app"], "name"> };

const appWords = ({ kind, app }: UsedApp) =>
	`${kind === "change" ? "Changing" : "Reading"} ${app.name}`;

export function WorkStatus({ work = "thinking", use }: { work?: TurnWork; use?: UsedApp }) {
	const { Loader, says } = WORK[work];
	const words = work === "apps" && use ? appWords(use) : says;
	return (
		<div
			role="status"
			className="flex min-h-10 items-center gap-2 ps-1 text-heading font-normal text-ink/70"
		>
			<span aria-hidden className="grid size-5 shrink-0 place-items-center text-accent">
				<span
					key={work}
					className="transition-[opacity,filter,scale] duration-300 ease-out-strong starting:scale-[0.25] starting:opacity-0 starting:blur-[4px] motion-reduce:scale-100 motion-reduce:blur-none"
				>
					<Loader size={20} color="currentColor" />
				</span>
			</span>
			<span className="sr-only">{words}</span>
			<span aria-hidden>
				<TextMorph duration={300} ease="cubic-bezier(0.23, 1, 0.32, 1)">
					{words}
				</TextMorph>
			</span>
		</div>
	);
}

export function ReplyEnded({ children }: { children: string }) {
	return (
		<span className="flex min-h-9 items-center gap-2 ps-1 text-body text-ink/70">
			<HugeiconsIcon icon={StopCircleIcon} aria-hidden className="size-5 shrink-0" />
			{children}
		</span>
	);
}

export function ReplyBubble({
	text,
	running,
	work,
	use,
	children,
}: {
	text: string;
	running: boolean;
	work?: TurnWork | false;
	use?: UsedApp;
	children?: React.ReactNode;
}) {
	const [isWatched] = useState(running);
	return (
		<ConversationBubble aria-busy={running}>
			{text && (
				<ConversationContent className="whitespace-pre-line">
					<span className={isWatched ? "answer-in" : undefined}>{text}</span>
				</ConversationContent>
			)}
			{work && <WorkStatus work={work} use={use} />}
			{children}
		</ConversationBubble>
	);
}
