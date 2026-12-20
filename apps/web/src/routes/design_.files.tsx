import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { ScreenCaption, ScreenFrame } from "#/components/bot-screen.tsx";
import { FilesPanel, type WorkspaceFile } from "#/components/files-panel.tsx";
import { PublishedFiles } from "#/components/published-files.tsx";
import { TaskNotice } from "#/components/tasks.tsx";
import { toast } from "#/components/ui/toast.tsx";

import { Home, Messages, MockScreen, Said, StateNav, useHome } from "./-sample.tsx";

const STATES = ["many", "few", "empty", "fails", "named", "task"] as const;
type State = (typeof STATES)[number];

export const Route = createFileRoute("/design_/files")({
	head: () => ({ meta: [{ title: "Published files prototype · Ditto" }] }),
	validateSearch: (search): { state: State } => ({
		state: STATES.find((state) => state === search.state) ?? "many",
	}),
	component: FileDesigns,
});

/** The published files in the bot panel, and a deleted one where it was named (#128). */
function FileDesigns() {
	const { state } = Route.useSearch();
	return (
		<>
			<StateNav label="File states" to="/design/files" states={STATES} state={state} />
			<Preview key={state} state={state} />
		</>
	);
}

const SCOUT = { name: "Scout", deleted: true };
const file = (
	name: string,
	bytes: number,
	day: string,
	time: string,
	bot: WorkspaceFile["bot"],
): WorkspaceFile => ({ link: `/design/files?file=${name}`, name, bytes, day, time, bot });

const RECENT = [
	file("launch.md", 4_300, "Today", "2:14 PM", { name: "Writer" }),
	file("pricing-table.html", 11_264, "Today", "1:50 PM", { name: "Writer" }),
	file("vendor-prices.csv", 2_867, "Today", "10:31 AM", { name: "Researcher" }),
	file("seats-40-comparison.xlsx", 38_912, "Today", "10:12 AM", { name: "Analyst" }),
	file("launch-hero.png", 1_468_006, "Yesterday", "4:20 PM", { name: "Writer" }),
	file("dpa-summary.pdf", 217_088, "Yesterday", "11:24 AM", { name: "Researcher" }),
	file("q4-usage-export-all-workspaces-2026-12-01.csv", 6_396_313, "Monday", "9:40 AM", {
		name: "Analyst",
	}),
	file("competitor-notes.md", 18_432, "December 9", "3:05 PM", SCOUT),
];
/** Enough weekly reports to need the search and the scrolling. */
const OLDER = Array.from({ length: 20 }, (_, week) => {
	const day = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric" }).format(
		new Date(2026, 11, 4 - week * 7),
	);
	const of = 49 - week;
	return [
		file(`weekly-update-${of}.md`, 1_946, day, "5:00 PM", { name: "Writer" }),
		file(`churn-week-${of}.csv`, 24_576, day, "9:00 AM", { name: "Analyst" }),
		file(`interviews-week-${of}.zip`, 25_165_824, day, "8:30 AM", SCOUT),
	];
}).flat();

/** What a reply or a task published; the owner deleted the draft since. */
const NAMED = [
	{ name: "launch.md", bytes: 4_300, link: "#launch", deleted: true },
	{ name: "pricing-table.html", bytes: 11_264, link: "#pricing" },
];

function Preview({ state }: { state: State }) {
	const named = state === "named" || state === "task";
	const home = useHome(state === "task" ? "ditto" : "writer", !named);
	const [open, setOpen] = useState(!named);
	const [files, setFiles] = useState<readonly WorkspaceFile[]>(
		state === "empty" ? [] : state === "few" ? RECENT.slice(0, 5) : [...RECENT, ...OLDER],
	);
	const fails = useRef(state === "fails");
	return (
		<Home
			home={home}
			screen={
				<ScreenFrame role="img" aria-label="Writer’s screen, live">
					<MockScreen page="writer" />
					<ScreenCaption>Watching only</ScreenCaption>
				</ScreenFrame>
			}
			onOpenFiles={() => setOpen(true)}
			panelView={
				open ? (
					<FilesPanel
						files={files}
						onBack={() => setOpen(false)}
						onDelete={async (gone) => {
							await new Promise((done) => setTimeout(done, 500));
							if (fails.current) {
								fails.current = false;
								return false;
							}
							setFiles((was) => was.filter((one) => one !== gone));
							toast({ id: "file-deleted", state: "success", message: `${gone.name} is deleted` });
							return true;
						}}
					/>
				) : undefined
			}
			messages={
				state === "named" && home.place === "writer" ? (
					<Messages>
						<Said you>Publish the draft and the pricing table.</Said>
						<div className="flex flex-col gap-2">
							<Said>Both are published. The table matches what’s in the CMS.</Said>
							<PublishedFiles files={NAMED} />
						</div>
						<Said you>Thanks. I’ve deleted the draft, the CMS has it.</Said>
					</Messages>
				) : state === "task" && home.place === "ditto" ? (
					<Messages>
						<Said you>Ship the launch post today.</Said>
						<TaskNotice
							time="2:20 PM"
							task={{
								id: "launch",
								title: "Ship the launch post",
								bot: "Writer",
								phase: "verified",
								files: NAMED,
							}}
						/>
					</Messages>
				) : undefined
			}
		/>
	);
}
