import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { previewAccount } from "#/components/account.tsx";
import { type BotWork, DeleteBot } from "#/components/delete-bot.tsx";
import { BotSettings } from "#/components/model-access.tsx";
import {
	GroupThreadMessages,
	type ThreadItem,
	ThreadMembersSheet,
	ThreadWithoutBots,
} from "#/components/team.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { toast } from "#/components/ui/toast.tsx";
import type { GroupThread, TeamBot } from "#/components/workspace.tsx";
import type { ModelAccess, Pair } from "#/lib/model-access.ts";

import { botAt, DITTO, FULL_TEAM, Home, StateNav, TEAM, useHome, WRITER } from "./-sample.tsx";

const STATES = [
	"settings",
	"tasks",
	"idle",
	"refused",
	"busy",
	"fails",
	"thread",
	"full-team",
] as const;
type State = (typeof STATES)[number];

export const Route = createFileRoute("/design_/deletion")({
	head: () => ({ meta: [{ title: "Deleting a specialist prototype · Ditto" }] }),
	validateSearch: (search): { state: State } => ({
		state: STATES.find((state) => state === search.state) ?? "settings",
	}),
	component: DeletionDesigns,
});

/** Deleting Writer, and the thread it leaves without bots, on sample data (#128). */
function DeletionDesigns() {
	const { state } = Route.useSearch();
	return (
		<>
			<StateNav label="Deletion states" to="/design/deletion" states={STATES} state={state} />
			<Preview key={state} state={state} />
		</>
	);
}

const ACCESS: ModelAccess = {
	connections: [
		{ id: "oc", provider: "opencode", state: "Connected", models: ["GLM-5.2", "Kimi K3"] },
	],
};
const PAIR: Pair = { connectionId: "oc", model: "GLM-5.2" };

const WORK: readonly BotWork[] = [
	{
		id: "launch",
		title: "Ship the launch post",
		others: [{ bot: "Researcher", title: "Check every price" }],
	},
	{
		id: "vendors",
		title: "Compare vendor pricing",
		others: [{ bot: "Analyst", title: "Work out 40 seats" }],
	},
];

const SAID: readonly ThreadItem[] = [
	{
		id: "a1",
		kind: "message",
		from: "owner",
		at: "10:02 AM",
		text: "Writer, draft the launch post and keep it under 300 words.",
	},
	{
		id: "a2",
		kind: "message",
		from: WRITER,
		at: "10:06 AM",
		text: "Draft’s in posts/launch.md. It’s 280 words, with the pricing table at the end.",
	},
	{ id: "a3", kind: "message", from: "owner", at: "10:14 AM", text: "Good. Hold it until Monday." },
];
const LEFT: ThreadItem = {
	id: "a4",
	kind: "note",
	at: "2:31 PM",
	text: "You deleted Writer, so it left this thread. What it said stays.",
};

function Preview({ state }: { state: State }) {
	const alone = state === "thread" || state === "full-team";
	const home = useHome(alone ? "launch" : "writer", false);
	const [settings, setSettings] = useState(!alone);
	const [asking, setAsking] = useState(false);
	// After the settings are open, as the owner gets there.
	useEffect(() => setAsking(!alone && state !== "settings"), [alone, state]);
	const [gone, setGone] = useState(alone);
	const [override, setOverride] = useState<Pair>();
	const [members, setMembers] = useState<readonly TeamBot[]>(alone ? [] : [WRITER]);
	const [items, setItems] = useState(alone ? [...SAID, LEFT] : SAID);
	const [sheet, setSheet] = useState(false);
	const fails = useRef(state === "fails");

	const team = state === "full-team" ? FULL_TEAM : TEAM;
	const bots = gone ? team.filter((bot) => bot !== WRITER) : team;
	const here = botAt(home.place);
	const thread: GroupThread = {
		id: "launch",
		name: "Launch post",
		members,
		last: { from: "owner", text: "Good. Hold it until Monday." },
	};
	const note = (text: string) =>
		setItems((was) => [...was, { id: `n${was.length}`, kind: "note", at: "2:40 PM", text }]);
	const add = (bot: TeamBot) => {
		setMembers((was) => [...was, bot]);
		note(`You added ${bot.name}. ${bot.name} can read the whole thread.`);
	};
	const toDitto = () => {
		setAsking(false);
		setSettings(false);
		home.setPlace("ditto");
	};

	return (
		<>
			<Home
				home={home}
				bots={bots}
				threads={[thread]}
				onOpenSettings={() => setSettings(true)}
				onMembers={() => setSheet(true)}
				composer={home.place === "launch" && members.length === 0 ? "no-bots" : "ready"}
				messages={
					home.place === "launch" ? (
						<MessageScrollerItem messageId="launch">
							<GroupThreadMessages items={items} />
							{members.length === 0 && <ThreadWithoutBots bots={[DITTO, ...bots]} onAdd={add} />}
						</MessageScrollerItem>
					) : undefined
				}
			/>
			<BotSettings
				name={here.name}
				role={here.role}
				face={here.face}
				access={ACCESS}
				defaultPair={PAIR}
				override={override}
				onOverrideChange={setOverride}
				open={settings}
				onOpenChange={setSettings}
				onDelete={here === WRITER ? () => setAsking(true) : undefined}
			/>
			<DeleteBot
				name="Writer"
				files={4}
				work={state === "idle" ? [] : WORK}
				refused={
					state === "refused"
						? { why: WORK.map(({ title }) => title), in: "Ditto" }
						: state === "busy"
							? { why: ["Replying to you", "Running a command"], in: "Writer" }
							: undefined
				}
				open={asking}
				onOpenChange={setAsking}
				onOpenWork={() => {
					setAsking(false);
					setSettings(false);
					if (state === "refused") home.setPlace("ditto");
				}}
				onDelete={async () => {
					await new Promise((done) => setTimeout(done, 1_200));
					if (fails.current) {
						fails.current = false;
						return false;
					}
					setGone(true);
					setMembers([]);
					setItems((was) => [...was, LEFT]);
					toDitto();
					toast({
						id: "bot-deleted",
						state: "success",
						message: "Writer is deleted",
						description: "Its 4 published files are still in Files.",
					});
					return true;
				}}
			/>
			<ThreadMembersSheet
				thread={thread}
				bots={[DITTO, ...bots]}
				owner={previewAccount}
				open={sheet}
				onOpenChange={setSheet}
				onAdd={add}
				onRemove={(bot) => {
					setMembers((was) => was.filter((one) => one !== bot));
					note(`You removed ${bot.name}. ${bot.name} won’t see new messages here.`);
				}}
			/>
		</>
	);
}
