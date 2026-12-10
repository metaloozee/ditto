import { createFileRoute } from "@tanstack/react-router";
import * as React from "react";

import { previewAccount } from "#/components/account.tsx";
import {
	ComputerScreen,
	type Control,
	Deliverable,
	FilesNotBack,
	HOST,
	ownerHas,
	type RequestStatus,
	type ScreenActions,
	ScreenBadge,
	type ScreenModel,
	SignInRequest,
} from "#/components/take-over.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { MessageScrollerItem } from "#/components/ui/message-scroller.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { DOCKED, WorkspaceView } from "#/components/workspace.tsx";
import type { Workspace } from "#/lib/workspace.ts";

const STARTS = [
	"watching",
	"asking",
	"control",
	"held",
	"elsewhere",
	"lost",
	"published",
	"files-lost",
] as const;
type Start = (typeof STARTS)[number];

export const Route = createFileRoute("/design_/computer")({
	head: () => ({ meta: [{ title: "Shared computer controls prototype · Ditto" }] }),
	validateSearch: (search): { at: Start } => ({
		at: STARTS.find((start) => start === search.at) ?? "watching",
	}),
	component: ComputerDesigns,
});

const workspace: Workspace = {
	workspaceId: "ws-preview",
	chiefOfStaff: { id: "bot-preview", name: "Ditto" },
	computer: "running",
};
const noop = () => {};

const FILE = { name: "Acme Q3 open deals.pdf" };

interface Scene {
	screen: ScreenModel;
	request: RequestStatus | "none";
	published: boolean;
}

const WATCHING: ScreenModel = {
	control: "watching",
	held: "disconnected",
	page: "work",
	ownerHolds: false,
};

function startAt(at: Start): Scene {
	const asked = { ...WATCHING, page: "login" as const };
	switch (at) {
		case "watching":
		case "files-lost":
			return { screen: WATCHING, request: "none", published: false };
		case "asking":
			return { screen: { ...asked, control: "asking" }, request: "pending", published: false };
		case "control":
		case "elsewhere":
		case "lost":
			return {
				screen: { ...asked, control: at, ownerHolds: true },
				request: "pending",
				published: false,
			};
		case "held":
			return { screen: { ...asked, control: "held" }, request: "pending", published: false };
		case "published":
			return { screen: { ...WATCHING, control: "off" }, request: "done", published: true };
	}
}

/** How long each passing state lasts in the prototype; the real ones wait on the Workspace. */
const PASSING: Partial<Record<Control, number>> = { waiting: 1400, checking: 1800, lost: 2600 };

/** The owner's screen controls inside the real workspace, driven by a scripted scenario. */
function ComputerDesigns() {
	const search = Route.useSearch();
	const [scene, setScene] = React.useState(() => startAt(search.at));
	const [panelOpen, setPanelOpen] = React.useState(true);
	// Wide, the panel starts open beside the chat; on a phone it waits for Take over.
	React.useEffect(() => {
		if (!matchMedia(DOCKED).matches) setPanelOpen(false);
	}, []);
	const { screen, request } = scene;
	const set = (screen: Partial<ScreenModel>) =>
		setScene((scene) => ({ ...scene, screen: { ...scene.screen, ...screen } }));

	// The states the owner waits through end on their own, as the Workspace would end them.
	React.useEffect(() => {
		const after = PASSING[screen.control];
		if (after === undefined) return;
		const timer = window.setTimeout(() => {
			setScene((scene) => {
				const { control, ownerHolds } = scene.screen;
				if (control === "waiting") {
					return { ...scene, screen: { ...scene.screen, control: "control", ownerHolds: true } };
				}
				if (control === "checking") {
					// Handed back still on the sign-in page: the owner didn't sign in, so the bot asks again.
					if (scene.request === "pending" && scene.screen.page === "login") {
						return { ...scene, screen: { ...scene.screen, control: "asking" } };
					}
					return {
						...scene,
						request: scene.request === "pending" ? "done" : scene.request,
						screen: { ...scene.screen, control: "watching", page: "work" },
					};
				}
				return {
					...scene,
					screen: ownerHolds
						? { ...scene.screen, control: "held", held: "restarted" }
						: {
								...scene.screen,
								control: scene.request === "pending" ? "asking" : "watching",
							},
				};
			});
		}, after);
		return () => window.clearTimeout(timer);
	}, [screen.control]);

	const actions: ScreenActions = {
		onTakeOver: () => {
			setPanelOpen(true);
			set({ control: "waiting" });
		},
		onCancel: () =>
			set({ control: request === "pending" ? "asking" : "watching", ownerHolds: false }),
		onHandBack: () => set({ control: "checking", ownerHolds: false }),
		onReclaim: () => set({ control: "waiting" }),
		onSignIn: () => set({ page: "work" }),
	};

	const events: { label: string; when: boolean; run: () => void }[] = [
		{
			label: `${HOST} asks to sign in`,
			when: screen.control === "watching" && request !== "pending",
			run: () =>
				setScene((scene) => ({
					...scene,
					request: "pending",
					screen: { ...scene.screen, control: "asking", page: "login" },
				})),
		},
		{
			label: "This page loses its connection",
			when: screen.control === "control",
			run: () => set({ control: "held", held: "disconnected" }),
		},
		{
			label: "Take control on another device",
			when: ownerHas(screen) && screen.control !== "lost" && screen.control !== "elsewhere",
			run: () => set({ control: "elsewhere", ownerHolds: true }),
		},
		{
			label: "The computer stops",
			when: screen.control !== "off" && screen.control !== "lost",
			run: () => set({ control: "lost", ownerHolds: ownerHas(screen) }),
		},
		{
			label: "Publish the file and stop",
			when: screen.control === "watching" && !scene.published,
			run: () =>
				setScene((scene) => ({
					...scene,
					published: true,
					screen: { ...scene.screen, control: "off" },
				})),
		},
		{ label: "Start over", when: true, run: () => setScene(startAt("watching")) },
	];

	return (
		<>
			<ScenarioPanel events={events} />
			<WorkspaceView
				account={previewAccount}
				workspace={{ ...workspace, computer: screen.control === "off" ? "stopped" : "running" }}
				sidebarPinned
				panelOpen={panelOpen}
				onPanelOpenChange={setPanelOpen}
				onSignOut={noop}
				composer="ready"
				computerStatus={<ScreenBadge screen={screen} />}
				screen={
					<>
						{search.at === "files-lost" && <FilesNotBackPreview />}
						<ComputerScreen screen={screen} {...actions} />
					</>
				}
				messages={
					<MessageScrollerItem messageId="take-over">
						<Conversation>
							<ConversationBubble>
								<ConversationContent>
									Morning. Anything you want me to look at first?
								</ConversationContent>
							</ConversationBubble>
							<ConversationBubble variant="sent">
								<ConversationContent>
									Pull this quarter’s open deals from Acme into a report.
								</ConversationContent>
							</ConversationBubble>
							<ConversationBubble>
								<ConversationContent>On it. Opening Acme on our computer.</ConversationContent>
							</ConversationBubble>
							{request !== "none" && (
								<SignInRequest
									host={HOST}
									status={request}
									screen={screen}
									actions={actions}
									onNotNow={() =>
										setScene((scene) => ({
											...scene,
											request: "declined",
											screen: { ...scene.screen, control: "watching" },
										}))
									}
								/>
							)}
							{request === "done" && (
								<ConversationBubble>
									<ConversationContent>
										Thanks, I’m signed in. Back to the pipeline.
									</ConversationContent>
								</ConversationBubble>
							)}
							{scene.published && (
								<>
									<ConversationBubble>
										<ConversationContent>
											Done. 12 open deals, $418k in all, sorted by close date.
										</ConversationContent>
									</ConversationBubble>
									<Deliverable
										file={FILE}
										onOpen={() => toast({ message: `Opening ${FILE.name}` })}
									/>
								</>
							)}
						</Conversation>
					</MessageScrollerItem>
				}
			/>
		</>
	);
}

/**
 * The prototype's own controls, deliberately outside the design system: the events a page can't
 * cause itself, such as a dropped connection. H hides it.
 */
function ScenarioPanel({
	events,
}: {
	events: { label: string; when: boolean; run: () => void }[];
}) {
	const [hidden, setHidden] = React.useState(false);
	const [open, setOpen] = React.useState(false);

	React.useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
			const target = event.target;
			if (
				target instanceof HTMLElement &&
				(target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))
			) {
				return;
			}
			if (event.key === "h" || event.key === "H") setHidden((hidden) => !hidden);
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, []);

	return (
		<div className="variant-harness" hidden={hidden}>
			<style>{PICKER_CSS}</style>
			<button
				type="button"
				className="variant-toggle"
				aria-expanded={open}
				aria-controls="scenario-panel"
				onClick={() => setOpen((open) => !open)}
			>
				Scenario
			</button>
			<nav id="scenario-panel" className="variant-picker" data-open={open} aria-label="Scenario">
				<div className="variant-picker-group" role="group" aria-labelledby="scenario-heading">
					<span className="variant-picker-heading" id="scenario-heading">
						<Arrow />
						Scenario
					</span>
					{events.map((event) => (
						<button
							key={event.label}
							type="button"
							className="variant-event"
							disabled={!event.when}
							onClick={event.run}
						>
							{event.label}
						</button>
					))}
				</div>
			</nav>
		</div>
	);
}

function Arrow() {
	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 16 16"
			width="12"
			height="12"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.5"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<path d="M3 3v4a3 3 0 0 0 3 3h7" />
			<path d="m10 7 3 3-3 3" />
		</svg>
	);
}

/** The picker's spec styling, floated over the full-screen workspace instead of beside a piece. */
const PICKER_CSS = `
.variant-harness[hidden] { display: none; }
.variant-toggle {
  all: unset; position: fixed; top: 12px; inset-inline-end: 12px; z-index: 70;
  padding: 10px 16px; border-radius: 999px; background: rgb(20 20 20);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.1); color: #fff; cursor: pointer;
  font: 500 13px/1 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
}
.variant-toggle:focus-visible, .variant-picker button:focus-visible {
  outline: 2px solid rgb(255 255 255 / 0.7); outline-offset: 2px;
}
.variant-picker {
  all: unset; position: fixed; z-index: 70; display: none; flex-direction: column; gap: 16px;
  top: 56px; inset-inline-end: 12px; width: 232px; max-height: calc(100dvh - 68px);
  overflow-y: auto; scrollbar-width: none; padding: 6px; border-radius: 14px; box-sizing: border-box;
  background: rgb(20 20 20); box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.1);
  font: 13px/1 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; user-select: none;
}
.variant-picker[data-open="true"] { display: flex; }
.variant-picker-group { display: flex; flex-direction: column; gap: 2px; }
.variant-picker-heading {
  display: flex; align-items: center; gap: 6px; padding: 4px 10px 6px;
  font-size: 11px; font-weight: 500; color: rgb(255 255 255 / 0.45);
}
.variant-picker button {
  all: unset; flex: none; padding: 8px 10px; border-radius: 8px; font: inherit;
  color: rgb(255 255 255 / 0.6); cursor: pointer; overflow: hidden; text-overflow: ellipsis;
  white-space: nowrap; transition: color 200ms ease-out, font-weight 200ms ease-out;
}
.variant-picker button.variant-event { white-space: normal; line-height: 1.3; }
.variant-picker button:disabled { color: rgb(255 255 255 / 0.25); cursor: default; }
@media (hover: hover) and (pointer: fine) {
  .variant-picker button:not(:disabled):hover { color: rgb(255 255 255 / 0.85); }
}
.variant-picker button[aria-pressed="true"] {
  background: rgb(255 255 255 / 0.14); color: #fff; font-weight: 500;
}
@media (min-width: 1280px) {
  .variant-toggle { display: none; }
  .variant-picker { display: flex; top: auto; bottom: 12px; inset-inline-end: auto; inset-inline-start: 12px; width: 208px; max-height: calc(100dvh - 88px); }
}
`;

/** The working files' restore failed (#90); Restart spins for a moment, as the real one waits. */
function FilesNotBackPreview() {
	const [restarting, setRestarting] = React.useState(false);
	return (
		<FilesNotBack
			restarting={restarting}
			onRestart={() => {
				setRestarting(true);
				window.setTimeout(() => setRestarting(false), 1500);
			}}
		/>
	);
}
