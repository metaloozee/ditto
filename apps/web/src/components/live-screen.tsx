/** The owner can watch a running desktop without sending input or extending its lifetime. */
import { Alert02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import * as React from "react";

import { ScreenCaption, ScreenFrame } from "#/components/bot-screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { toast } from "#/components/ui/toast.tsx";
import type { HeldScreen } from "#/workspace-rpc.ts";

const RECONNECT_MS = 3_000;

/** The screen one of `bots` holds, or else the shared browser, where agent-browser works. */
export function LiveScreen({
	workspaceId,
	screens,
	bots,
	filesLost,
	restarting,
	onRestart,
}: {
	workspaceId: string;
	screens: readonly HeldScreen[];
	/** The conversation's bot, or the open group thread's members. */
	bots: readonly string[];
	filesLost: boolean;
} & React.ComponentProps<typeof FilesNotBack>) {
	const [viewing, setViewing] = React.useState(false);
	const held = screens.find(({ bot }) => bots.includes(bot.id));
	return (
		<>
			{filesLost && <FilesNotBack restarting={restarting} onRestart={onRestart} />}
			<ScreenFrame
				role="img"
				aria-label={held ? `${held.bot.name}’s screen, live` : "The shared browser, live"}
			>
				<LiveView workspaceId={workspaceId} screen={held?.screen ?? 0} onViewing={setViewing} />
				<ScreenCaption busy={!viewing}>{viewing ? "Watching only" : "Connecting…"}</ScreenCaption>
			</ScreenFrame>
		</>
	);
}

function LiveView({
	workspaceId,
	screen,
	onViewing,
}: {
	workspaceId: string;
	screen: number;
	onViewing: (viewing: boolean) => void;
}) {
	const target = React.useRef<HTMLDivElement>(null);
	const [attempt, setAttempt] = React.useState(0);
	React.useEffect(() => {
		const element = target.current;
		if (!element) return;
		let rfb: { disconnect(): void } | undefined;
		let retry: number | undefined;
		let ended = false;
		// Loaded on the client only: noVNC needs the DOM.
		void import("@novnc/novnc").then(({ default: RFB }) => {
			if (ended) return;
			const url = new URL(`/api/workspaces/${workspaceId}/computer/screen`, location.href);
			url.searchParams.set("screen", String(screen));
			url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
			const client = new RFB(element, url.href);
			client.viewOnly = true;
			client.scaleViewport = true;
			client.focusOnClick = false;
			client.background = "transparent";
			client.addEventListener("connect", () => onViewing(true));
			client.addEventListener("disconnect", () => {
				onViewing(false);
				if (ended) return;
				retry = window.setTimeout(() => setAttempt((n) => n + 1), RECONNECT_MS);
			});
			rfb = client;
		});
		return () => {
			ended = true;
			window.clearTimeout(retry);
			rfb?.disconnect();
			onViewing(false);
		};
	}, [workspaceId, screen, attempt, onViewing]);
	return <div ref={target} className="size-full" />;
}

const STATUS_POLL_MS = 5_000;

function readStatus(answer: unknown) {
	if (typeof answer !== "object" || answer === null || !("computer" in answer)) return null;
	// The start didn't get the working files back, so this computer keeps nothing new (#90).
	const filesLost = "filesRestore" in answer && answer.filesRestore === "failed";
	const screens = "screens" in answer ? (answer.screens as HeldScreen[]) : [];
	return { running: answer.computer === "running", filesLost, screens };
}

/** Status reads only while the panel is open. A closed panel never starts a computer. */
export function useLiveScreen(workspaceId: string, initial: boolean, watching: boolean) {
	const [running, setRunning] = React.useState(initial);
	const [filesLost, setFilesLost] = React.useState(false);
	const [screens, setScreens] = React.useState<readonly HeldScreen[]>([]);
	const [restarting, setRestarting] = React.useState(false);
	const [polls, setPolls] = React.useState(0);
	const at = (path: string) => `/api/workspaces/${workspaceId}${path}`;

	const read = React.useCallback(() => setPolls((n) => n + 1), []);
	React.useEffect(() => {
		if (!watching) return;
		let ended = false;
		const poll = async () => {
			try {
				const response = await fetch(`/api/workspaces/${workspaceId}/computer`);
				if (!response.ok || ended) return;
				const status = readStatus(await response.json());
				if (!status || ended) return;
				setRunning(status.running);
				setFilesLost(status.filesLost);
				setScreens(status.screens);
			} catch {
				// Kept as it was; the next read tries again.
			}
		};
		void poll();
		const timer = window.setInterval(() => void poll(), STATUS_POLL_MS);
		return () => {
			ended = true;
			window.clearInterval(timer);
		};
	}, [workspaceId, watching, polls]);

	/** A fresh computer, whose start tries the working files' backup again. */
	const restart = async () => {
		setRestarting(true);
		try {
			for (const step of ["stop", "start"]) {
				const response = await fetch(at(`/computer/${step}`), { method: "POST" });
				if (!response.ok) throw new Error(step);
			}
		} catch {
			toast({
				id: "restart",
				state: "error",
				message: "Couldn’t restart the computer",
				action: { label: "Try again", run: () => void restart() },
			});
		} finally {
			setRestarting(false);
			read();
		}
	};
	return { running, filesLost, screens, restarting, onRestart: () => void restart() };
}

function FilesNotBack({ restarting, onRestart }: { restarting: boolean; onRestart: () => void }) {
	return (
		<div role="status" className="flex min-h-7 items-center gap-2.5 px-1 pb-3">
			<span
				aria-hidden
				className="grid size-6 shrink-0 place-items-center rounded-full bg-destructive/15 text-destructive"
			>
				<HugeiconsIcon icon={Alert02Icon} className="size-3.5" />
			</span>
			<p className="min-w-0 flex-1 font-medium text-pretty">
				Your files didn’t come back, and new ones won’t be kept
			</p>
			<Button variant="outline" size="sm" loading={restarting} onClick={onRestart}>
				Restart
			</Button>
		</div>
	);
}
