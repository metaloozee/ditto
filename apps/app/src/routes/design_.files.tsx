import { createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { ScreenCaption, ScreenFrame } from "#/components/bot-screen.tsx";
import { FilesPanel, type WorkspaceFile } from "#/components/files-panel.tsx";
import { PublishedFiles } from "#/components/published-files.tsx";
import { TaskNotice } from "#/components/tasks.tsx";
import { toast } from "#/components/ui/toast.tsx";

import {
	filesTab,
	Home,
	Messages,
	MockScreen,
	RECENT_FILES,
	Said,
	sampleFile,
	SCOUT,
	StateNav,
	useHome,
} from "./-sample.tsx";

const STATES = ["many", "few", "empty", "fails", "named", "task"] as const;
type State = (typeof STATES)[number];

export const Route = createFileRoute("/design_/files")({
	head: () => ({ meta: [{ title: "Published files prototype · Ditto" }] }),
	validateSearch: (search): { state: State } => ({
		state: STATES.find((state) => state === search.state) ?? "many",
	}),
	component: FileDesigns,
});

function FileDesigns() {
	const { state } = Route.useSearch();
	return (
		<>
			<StateNav label="File states" to="/design/files" states={STATES} state={state} />
			<Preview key={state} state={state} />
		</>
	);
}

const OLDER = Array.from({ length: 20 }, (_, week) => {
	const day = new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric" }).format(
		new Date(2026, 11, 4 - week * 7),
	);
	const of = 49 - week;
	return [
		sampleFile(`weekly-update-${of}.md`, 1_946, day, "5:00 PM", { name: "Writer" }),
		sampleFile(`churn-week-${of}.csv`, 24_576, day, "9:00 AM", { name: "Analyst" }),
		sampleFile(`interviews-week-${of}.zip`, 25_165_824, day, "8:30 AM", SCOUT),
	];
}).flat();

const NAMED = [
	{ name: "launch.md", bytes: 4_300, link: "#launch", deleted: true },
	{ name: "pricing-table.html", bytes: 11_264, link: "#pricing" },
];

function Preview({ state }: { state: State }) {
	const named = state === "named" || state === "task";
	const home = useHome(state === "task" ? "ditto" : "writer", !named);
	const [files, setFiles] = useState<readonly WorkspaceFile[]>(
		state === "empty"
			? []
			: state === "few"
				? RECENT_FILES.slice(0, 5)
				: [...RECENT_FILES, ...OLDER],
	);
	const fails = useRef(state === "fails");
	return (
		<Home
			home={home}
			screen={
				<ScreenFrame
					role="img"
					aria-label="Writer’s screen, live"
					caption={<ScreenCaption>Writer’s screen · watching only</ScreenCaption>}
				>
					<MockScreen page="writer" />
				</ScreenFrame>
			}
			panelTabs={[
				filesTab(
					files.length,
					<FilesPanel
						files={files}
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
					/>,
				),
			]}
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
