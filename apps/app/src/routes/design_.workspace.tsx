import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";

import { previewAccount } from "#/components/account.tsx";
import type { ComputerPower } from "#/components/computer-power.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import type { CreateBot } from "#/components/new-bot.tsx";
import {
	type TeamBot,
	WorkspaceFailed,
	WorkspacePending,
	WorkspaceView,
} from "#/components/workspace.tsx";
import type { Workspace } from "#/lib/workspace.ts";
import { MAX_SPECIALISTS } from "#/workspace-rpc.ts";

const STATES = [
	"opened",
	"panel",
	"unpinned",
	"starting",
	"running",
	"stopping",
	"restarting",
	"stop-asks",
	"opening",
	"failed",
	"bots",
	"full-team",
] as const;
type State = (typeof STATES)[number];

const workspace: Workspace = {
	workspaceId: "ws-preview",
	chiefOfStaff: { id: "bot-preview", name: "Ditto" },
	computer: "stopped",
};
const noop = () => {};
const ON: readonly State[] = ["running", "stopping", "restarting", "stop-asks"];
const MOVING: Partial<Record<State, ComputerPower["moving"]>> = {
	starting: "starting",
	stopping: "stopping",
	restarting: "restarting",
};

const teamBot = (name: string, role = "Specialist"): TeamBot => ({
	id: name,
	name,
	role,
	face: <DittoMark bot={name} still />,
});
const BUBBLE = teamBot("Bubble", "Reads vendor sites");
const TEAMS: Partial<Record<State, TeamBot[]>> = {
	bots: [BUBBLE],
	"full-team": [
		BUBBLE,
		...Array.from({ length: MAX_SPECIALISTS - 1 }, (_, index) => teamBot(`Helper ${index + 1}`)),
	],
};

export const Route = createFileRoute("/design_/workspace")({
	head: () => ({ meta: [{ title: "Workspace designs · Ditto" }] }),
	validateSearch: (search): { state: State } => ({
		state: STATES.find((state) => state === search.state) ?? "opened",
	}),
	component: WorkspaceDesigns,
});

function WorkspaceDesigns() {
	const { state } = Route.useSearch();
	return (
		<>
			<nav
				aria-label="Workspace states"
				className="fixed end-3 bottom-3 z-40 flex flex-wrap gap-1 rounded-xl bg-popover p-1 shadow-md ring-1 ring-foreground/10"
			>
				{STATES.map((name) => (
					<Link
						key={name}
						to="/design/workspace"
						search={{ state: name }}
						className="rounded-lg px-2.5 py-1 text-caption text-muted-foreground aria-[current=page]:bg-muted aria-[current=page]:text-foreground"
						aria-current={name === state ? "page" : undefined}
						activeOptions={{ includeSearch: true }}
					>
						{name}
					</Link>
				))}
			</nav>
			{state === "opening" ? (
				<WorkspacePending />
			) : state === "failed" ? (
				<WorkspaceFailed retrying={false} onRetry={noop} />
			) : (
				<Home key={state} state={state} />
			)}
		</>
	);
}

function Home({ state }: { state: State }) {
	const [bots, setBots] = useState(TEAMS[state] ?? []);
	const [activeBot, setActiveBot] = useState<string>();
	const [running, setRunning] = useState(ON.includes(state));
	const [confirming, setConfirming] = useState(state === "stop-asks");
	const stopped = () => {
		setConfirming(false);
		setRunning(false);
	};
	const create: CreateBot = async ({ name, role }) => {
		await new Promise((resolve) => setTimeout(resolve, 600));
		if (name === "Lost") return null;
		const taken = bots.find((bot) => bot.name.toLowerCase() === name.toLowerCase());
		if (taken) return { refused: `You already have a bot named ${taken.name}.` };
		const made = teamBot(name, role || undefined);
		setBots((all) => [...all, made]);
		return made;
	};
	return (
		<WorkspaceView
			account={previewAccount}
			workspace={running ? { ...workspace, computer: "running" } : workspace}
			power={{
				moving: MOVING[state],
				confirming,
				losing: ["work", "files"],
				onStart: () => setRunning(true),
				onStop: () => (state === "stop-asks" ? setConfirming(true) : stopped()),
				onStopAnyway: stopped,
				onKeepRunning: () => setConfirming(false),
			}}
			sidebarPinned={state !== "unpinned"}
			panelOpen={state === "panel" || state === "starting" || ON.includes(state)}
			onPanelOpenChange={noop}
			onSignOut={noop}
			bots={bots}
			activeBot={activeBot}
			messages={activeBot && <></>}
			onSelectBot={setActiveBot}
			onCreateBot={create}
		/>
	);
}
