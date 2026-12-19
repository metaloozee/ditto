import { Collapsible } from "@base-ui/react/collapsible";
import {
	Add01Icon,
	Alert02Icon,
	ArrowDown01Icon,
	ComputerIcon,
	ComputerTerminal01Icon,
	Folder01Icon,
	GitCompareIcon,
	Logout01Icon,
	Settings01Icon,
	Settings02Icon,
	InboxIcon,
	WorkHistoryIcon,
	PinIcon,
	SidebarLeftIcon,
	UnfoldMoreIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import * as React from "react";

import type { Account } from "#/components/account.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import { shake } from "#/components/form.tsx";
import { FaceWorkspace, workspaceFaces } from "#/components/hoodie.tsx";
import {
	COMPOSER_PLACEHOLDERS,
	type ComposerMode,
	SendOrStop,
} from "#/components/model-access.tsx";
import { type CreateBot, useNewBot } from "#/components/new-bot.tsx";
import { Avatar, AvatarFallback } from "#/components/ui/avatar.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { Drawer, DrawerContent, DrawerTitle } from "#/components/ui/drawer.tsx";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuGroup,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Kbd } from "#/components/ui/kbd.tsx";
import {
	MessageScroller,
	MessageScrollerButton,
	MessageScrollerContent,
	MessageScrollerItem,
	MessageScrollerProvider,
	MessageScrollerViewport,
} from "#/components/ui/message-scroller.tsx";
import { ProgressiveBlur } from "#/components/ui/progressive-blur.tsx";
import {
	ResizableHandle,
	ResizablePanel,
	ResizablePanelGroup,
} from "#/components/ui/resizable.tsx";
import {
	Sidebar,
	SidebarContent,
	SidebarFooter,
	SidebarGroup,
	SidebarGroupAction,
	SidebarGroupLabel,
	SidebarHeader,
	SidebarInset,
	SidebarMenu,
	SidebarMenuAction,
	SidebarMenuBadge,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarProvider,
	SidebarTrigger,
	useSidebar,
} from "#/components/ui/sidebar.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip.tsx";
import { getSectionOpen, type Workspace } from "#/lib/workspace.ts";
import { MAX_SPECIALISTS, type Member } from "#/workspace-rpc.ts";

const PANEL_ID = "workspace-panel";

/** Collapsed, the sidebar is a rail of 40px faces; expanded, each face gets its name. */
const SIDEBAR_STYLE = {
	"--sidebar-width": "16rem",
	"--sidebar-width-icon": "3.5rem",
} as React.CSSProperties;

/**
 * A face-sized menu row that stays a 40px square on the collapsed rail. Its corners and the
 * active surface match the inset main panel beside it, so the bot you're in reads as part of
 * that page.
 */
const FACE_ROW =
	"h-14 gap-3 rounded-xl px-2 data-active:bg-background data-active:shadow-sm data-active:hover:bg-background group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:p-0!";

/** Ditto's first words: what a new conversation shows, and where a lifetime conversation starts. */
export const GREETINGS = [
	"Hi, I’m Ditto, your Chief of Staff.",
	"Ask me for something, and I’ll hand it to the right bot and check the work before it comes back to you.",
	"We share one computer. It starts when there’s work to do.",
];
/** Uneven, tightening gaps read as one arrival rather than a metronome. */
const GREETING_DELAYS_MS = [0, 70, 130];

/** The docked panel needs room beside the conversation; narrower screens get a drawer. */
function useDocked() {
	return React.useSyncExternalStore(
		(onChange) => {
			const query = matchMedia(DOCKED);
			query.addEventListener("change", onChange);
			return () => query.removeEventListener("change", onChange);
		},
		() => matchMedia(DOCKED).matches,
		() => true,
	);
}
export const DOCKED = "(min-width: 64rem)";

/** Up to two initials, from the first and last words, split by grapheme so emoji stay whole. */
function initials(name: string): string {
	const words = name
		.trim()
		.split(/\s+/)
		.filter((word) => word && !/^(jr|sr|ii|iii|iv)\.?$/i.test(word));
	const first = (word: string | undefined) =>
		word ? ([...new Intl.Segmenter().segment(word)][0]?.segment ?? "") : "";
	const picked = words.length > 1 ? [words[0], words.at(-1)] : [words[0]];
	return picked.map(first).join("").toUpperCase();
}

/** A message the composer's field takes back once, by its ID. */
export interface Draft {
	id: string;
	message: string;
	/** Goes ahead of what the owner typed, as a send that didn't go does. */
	ahead?: boolean;
}

/** A specialist on the team: its face, name and role, as the sidebar and its conversation show it. */
export interface TeamBot {
	id: string;
	name: string;
	role: string;
	face: React.ReactNode;
}

/** `member` as `team` shows it; a bot no longer on the team keeps its name, as a specialist. */
export const teamBotOf =
	(team: readonly TeamBot[]) =>
	({ id, name }: Member): TeamBot =>
		team.find((bot) => bot.id === id) ?? {
			id,
			name,
			role: "Specialist",
			face: <DittoMark bot={name} still />,
		};

/** The owner's face: their initials, as the account menu shows them. */
export function OwnerFace({ account, className }: { account: Account; className?: string }) {
	return (
		<Avatar className={className}>
			<AvatarFallback>{initials(account.displayName || account.email) || "?"}</AvatarFallback>
		</Avatar>
	);
}

const NAMES = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** Names as a sentence lists them: "Writer and Researcher", "Ditto, Analyst and Researcher". */
export const listNames = (names: readonly string[]) => NAMES.format(names);

/** A conversation between the owner and the bots they chose for it. */
export interface GroupThread {
	id: string;
	/** What the owner called it; an unnamed thread goes by its members. */
	name?: string;
	members: readonly TeamBot[];
	/** The latest message, for the sidebar: who sent it, by the Workspace's record, and what it said. */
	last?: { from: "owner" | TeamBot; text: string };
}

export const groupThreadName = (thread: Pick<GroupThread, "name" | "members">) =>
	thread.name ??
	(thread.members.length > 0
		? listNames(thread.members.map((bot) => bot.name))
		: "Thread with no bots");

/** Group threads as the sidebar lists them, above the bots. */
export interface ThreadLinks {
	list: readonly GroupThread[];
	/** The thread whose conversation is open. */
	active?: string;
	onSelect: (id: string) => void;
	/** Adds a New thread action to the Threads heading. */
	onNew?: () => void;
}

/** The team timeline as the sidebar links to it, under the Desk. */
export interface TimelineLink {
	/** Whether the timeline is the page in view. */
	open: boolean;
	onOpen: () => void;
}

/**
 * A group thread's tile, the size of one face: its first two members, the second over the first's
 * corner, or a count of the rest when there are more than two.
 */
export function ThreadTile({
	members,
	className = "size-10",
	cut = "bg-sidebar ring-sidebar",
}: {
	members: readonly TeamBot[];
	className?: string;
	/** The surface the tile sits on, so the overlap cuts out of it. */
	cut?: string;
}) {
	const [first, second] = members;
	return (
		<span
			aria-hidden
			className={cn("relative block shrink-0 [container-type:inline-size]", className)}
		>
			{!first && (
				<span className="absolute inset-0 rounded-[30%] border border-dashed border-input" />
			)}
			{first && (
				<span className="absolute start-0 top-0 size-[66cqi] *:size-full!">{first.face}</span>
			)}
			{second && (
				<span className={cn("absolute end-0 bottom-0 size-[66cqi] rounded-[30%] ring-2", cut)}>
					{members.length > 2 ? (
						<span className="grid size-full place-items-center rounded-[30%] bg-muted text-[30cqi] font-medium text-muted-foreground tabular-nums">
							+{members.length - 1}
						</span>
					) : (
						<span className="block size-full *:size-full!">{second.face}</span>
					)}
				</span>
			)}
		</span>
	);
}

export function WorkspaceView({
	account,
	workspace,
	sidebarPinned,
	panelOpen,
	onPanelOpenChange,
	onSignOut,
	messages,
	composer = "soon",
	onSend,
	onStop,
	onOpenBotSettings,
	botSettings,
	overlay,
	dock,
	panelActions,
	screen,
	onOpenFiles,
	panelView,
	bots,
	activeBot,
	onSelectBot,
	onCreateBot,
	main,
	desk,
	onSteer,
	draft,
	onDiscard,
	maxLength,
	threads,
	timeline,
}: {
	account: Account;
	workspace: Workspace;
	sidebarPinned: boolean;
	panelOpen: boolean;
	onPanelOpenChange: (open: boolean) => void;
	/** Replaces the fixed greetings once the owner has sent something. */
	messages?: React.ReactNode;
	onSignOut: () => void;
	composer?: ComposerMode;
	/**
	 * Called with the trimmed message when the owner sends one in `ready` mode. Text the bot
	 * refuses comes back through `draft`.
	 */
	onSend?: (message: string) => void;
	/** Called when the owner presses Stop in `running` mode. */
	onStop?: () => void;
	/** Shows the gear in the bot panel; the caller renders `botSettings` and opens it. */
	onOpenBotSettings?: () => void;
	botSettings?: React.ReactNode;
	/** Floats over the conversation, inside its scroller, so it can move the transcript. */
	overlay?: React.ReactNode;
	/** Sits just above the composer's field and rises with it, such as the task pill. */
	dock?: React.ReactNode;
	/** Extra controls in the bot panel's top row, before the gear, such as the memory button. */
	panelActions?: React.ReactNode;
	/** Replaces the placeholder while the shared computer runs. */
	screen?: React.ReactNode;
	/** Opens the workspace's published files from the bot panel's Files tile. */
	onOpenFiles?: () => void;
	/** Replaces everything in the bot panel and scrolls itself, such as the published files. */
	panelView?: React.ReactNode;
	/** Specialists, listed under Bots in the sidebar. */
	bots?: readonly TeamBot[];
	/** The specialist whose conversation is open; Ditto's when unset. */
	activeBot?: string;
	/** Opens a bot's conversation: a specialist's id, or undefined for Ditto. */
	onSelectBot?: (id: string | undefined) => void;
	/** Adds New bot to the sidebar. The bot it makes is in `bots` once this answers. */
	onCreateBot?: CreateBot;
	/** Replaces the conversation and its panel, such as the Desk. */
	main?: React.ReactNode;
	/** The Desk's row in the sidebar, with its pending count. */
	desk?: DeskLink;
	/**
	 * Lets the owner send while a turn runs: Send queues the message behind the turn, and
	 * ⌘/Ctrl+Enter steers it into the turn instead, with this.
	 */
	onSteer?: (message: string) => void;
	/**
	 * Text the composer's field takes back after what the owner typed, such as unsent messages:
	 * each message once, by its ID; plain text whenever it changes. A message that leaves the list
	 * leaves the field too, while the owner hasn't changed what the field took back.
	 */
	draft?: string | readonly Draft[];
	/**
	 * The owner emptied the field while it held messages `ids` from the draft list, which must leave
	 * the list now: one listed again goes back into the field.
	 */
	onDiscard?: (ids: string[]) => void;
	/** The most a message may hold, in characters. */
	maxLength?: number;
	/** Group threads, under Threads in the sidebar; the active one's conversation is open. */
	threads?: ThreadLinks;
	/** The team timeline's row in the sidebar. */
	timeline?: TimelineLink;
}) {
	const faces = React.useMemo(() => workspaceFaces(workspace.workspaceId), [workspace.workspaceId]);
	const docked = useDocked();
	const thread = threads?.list.find((one) => one.id === threads.active);
	const specialist = thread ? undefined : bots?.find((bot) => bot.id === activeBot);
	const name = thread ? groupThreadName(thread) : (specialist?.name ?? workspace.chiefOfStaff.name);
	const conversation = (
		<ConversationPane
			key={thread?.id ?? specialist?.id ?? "ditto"}
			name={name}
			header={
				thread && (
					<ThreadStage
						thread={thread}
						panelOpen={panelOpen}
						onPanelOpenChange={onPanelOpenChange}
					/>
				)
			}
			panelOpen={panelOpen}
			onPanelOpenChange={onPanelOpenChange}
			messages={messages}
			composer={composer}
			onSend={onSend}
			onStop={onStop}
			overlay={overlay}
			dock={dock}
			desk={desk}
			onSteer={onSteer}
			draft={draft}
			onDiscard={onDiscard}
			maxLength={maxLength}
		/>
	);
	const filesTile = React.useRef<HTMLButtonElement>(null);
	const viewing = Boolean(panelView);
	const wasViewing = React.useRef(viewing);
	// Back from a view leaves its button behind, so focus returns to the tile that opened it.
	React.useLayoutEffect(() => {
		if (wasViewing.current && !viewing && document.activeElement === document.body)
			filesTile.current?.focus({ preventScroll: true });
		wasViewing.current = viewing;
	}, [viewing]);
	const panel = panelView ? (
		// A phone drawer takes its height from its content, so a view that scrolls itself needs one.
		<div className="-mx-4 -mb-12 flex h-[70dvh] flex-col overflow-hidden pb-12 lg:m-0 lg:h-full lg:pb-0">
			{panelView}
		</div>
	) : (
		<ComputerPanel
			name={name}
			computer={workspace.computer}
			onOpenSettings={onOpenBotSettings}
			actions={panelActions}
			screen={screen}
			onOpenFiles={onOpenFiles}
			filesTile={filesTile}
		/>
	);
	return (
		<FaceWorkspace value={faces}>
			<SidebarProvider defaultOpen={sidebarPinned} style={SIDEBAR_STYLE}>
				<WorkspaceSidebar
					account={account}
					name={workspace.chiefOfStaff.name}
					bots={bots}
					activeBot={specialist?.id}
					onSelectBot={onSelectBot}
					onCreateBot={onCreateBot}
					onSignOut={onSignOut}
					desk={desk}
					threads={threads}
					timeline={timeline}
					away={Boolean(thread || desk?.open || timeline?.open)}
				/>
				<SidebarInset className="h-dvh overflow-hidden md:h-[calc(100dvh-1rem)]">
					<h1 className="sr-only">
						{account.displayName ? `Welcome back, ${account.displayName}` : "Welcome back"}
					</h1>
					{main ? (
						<div className="relative h-full min-h-0">
							<PhoneTrigger desk={desk} />
							{main}
						</div>
					) : docked && panelOpen ? (
						<ResizablePanelGroup orientation="horizontal">
							<ResizablePanel minSize={360}>{conversation}</ResizablePanel>
							<ResizableHandle withHandle />
							<ResizablePanel defaultSize={384} minSize={300} maxSize="55%">
								<aside
									id={PANEL_ID}
									aria-label="Computer"
									className={cn(
										"panel-in h-full",
										panelView ? "overflow-hidden" : "overflow-y-auto overscroll-contain p-4",
									)}
								>
									{panel}
								</aside>
							</ResizablePanel>
						</ResizablePanelGroup>
					) : (
						conversation
					)}
				</SidebarInset>
				{docked ? null : (
					<Drawer open={panelOpen} onOpenChange={onPanelOpenChange}>
						<DrawerContent id={PANEL_ID}>
							<DrawerTitle className="sr-only">Computer</DrawerTitle>
							{panel}
						</DrawerContent>
					</Drawer>
				)}
				{botSettings}
			</SidebarProvider>
		</FaceWorkspace>
	);
}

/**
 * The shadcn sidebar collapsed to a rail of faces. Pinned, it holds its full width.
 * Collapsed, a mouse resting on the rail (or focus moving into it) opens it over the
 * conversation without moving it, until the pointer or focus leaves.
 */
function WorkspaceSidebar({
	account,
	name,
	bots,
	activeBot,
	onSelectBot,
	onCreateBot,
	onSignOut,
	desk,
	threads,
	timeline,
	away,
}: {
	account: Account;
	name: string;
	bots?: readonly TeamBot[];
	activeBot?: string;
	onSelectBot?: (id: string | undefined) => void;
	onCreateBot?: CreateBot;
	onSignOut: () => void;
	desk?: DeskLink;
	threads?: ThreadLinks;
	timeline?: TimelineLink;
	/** Something other than a bot's conversation is open, such as a thread or the Desk. */
	away: boolean;
}) {
	const { open: pinned, isMobile, setOpenMobile } = useSidebar();
	// On a phone the sidebar is a sheet over the conversation, so choosing a bot closes it.
	const select = (id: string | undefined) => {
		onSelectBot?.(id);
		setOpenMobile(false);
	};
	const created = React.useRef<string>(undefined);
	const botRows = React.useRef<HTMLUListElement>(null);
	const newBot = useNewBot({
		onCreate: async (order) => (await onCreateBot?.(order)) ?? null,
		onCreated: (bot) => {
			created.current = bot.id;
			select(bot.id);
		},
		// On to the new bot's row: New bot may just have closed, at the last place on the team.
		returnFocus: () => {
			const id = created.current;
			created.current = undefined;
			return (
				(id && botRows.current?.querySelector<HTMLElement>(`[data-bot="${CSS.escape(id)}"]`)) ||
				true
			);
		},
	});
	const full = (bots?.length ?? 0) >= MAX_SPECIALISTS;
	const fullWhy = `Your team is full at ${MAX_SPECIALISTS}`;
	const [peek, setPeek] = React.useState(false);
	const timer = React.useRef<number>(undefined);
	const peekAfter = (next: boolean, ms: number) => {
		window.clearTimeout(timer.current);
		timer.current = window.setTimeout(() => setPeek(next), ms);
	};
	React.useEffect(() => () => window.clearTimeout(timer.current), []);

	const sidebar = (
		<Sidebar
			variant="inset"
			collapsible="icon"
			peeking={peek && !pinned && !isMobile}
			onPointerEnter={(event) => event.pointerType === "mouse" && peekAfter(true, 0)}
			onPointerLeave={(event) => event.pointerType === "mouse" && peekAfter(false, 200)}
			onFocus={() => peekAfter(true, 0)}
			onBlur={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget)) peekAfter(false, 0);
			}}
		>
			<SidebarHeader>
				<SidebarMenu>
					<SidebarMenuItem>
						<SidebarMenuButton
							size="lg"
							isActive={!activeBot && !away}
							onClick={(event) => {
								if (!onSelectBot) return;
								event.preventDefault();
								select(undefined);
							}}
							tooltip={`${name} · Chief of Staff`}
							className={cn(FACE_ROW, "group-has-data-[sidebar=menu-action]/menu-item:pe-14")}
							render={<Link to="/" />}
						>
							<DittoMark bot={name} still className="size-10 shrink-0 *:size-full!" />
							<span className="grid min-w-0 flex-1 leading-tight">
								<span className="truncate font-medium">{name}</span>
								<span className="truncate text-caption text-muted-foreground">Chief of Staff</span>
							</span>
						</SidebarMenuButton>
						<SidebarPinAction />
					</SidebarMenuItem>
				</SidebarMenu>
			</SidebarHeader>
			<SidebarContent>
				{desk && (
					<DeskRow
						{...desk}
						onOpen={() => {
							desk.onOpen();
							setOpenMobile(false);
						}}
					/>
				)}
				{timeline && (
					<TimelineRow
						{...timeline}
						onOpen={() => {
							timeline.onOpen();
							setOpenMobile(false);
						}}
					/>
				)}
				{threads && (
					<ThreadRows
						{...threads}
						onSelect={(id) => {
							threads.onSelect(id);
							setOpenMobile(false);
						}}
						// On a phone the form is a drawer of its own, so the sidebar's sheet makes way.
						onNew={
							threads.onNew &&
							(() => {
								setOpenMobile(false);
								threads.onNew?.();
							})
						}
					/>
				)}
				<SidebarSection
					id="bots"
					label="Bots"
					action={
						onCreateBot && {
							label: "New bot",
							why: full ? fullWhy : undefined,
							onClick: newBot.openForm,
						}
					}
				>
					<SidebarMenu ref={botRows}>
						{bots?.map((bot) => (
							<SidebarMenuItem key={bot.id}>
								<SidebarMenuButton
									data-bot={bot.id}
									size="lg"
									isActive={bot.id === activeBot}
									tooltip={`${bot.name} · ${bot.role}`}
									className={FACE_ROW}
									onClick={() => select(bot.id)}
								>
									<span className="size-10 shrink-0 *:size-full!">{bot.face}</span>
									<span className="grid min-w-0 flex-1 leading-tight">
										<span className="truncate font-medium">{bot.name}</span>
										<span className="truncate text-caption text-muted-foreground">{bot.role}</span>
									</span>
								</SidebarMenuButton>
							</SidebarMenuItem>
						))}
						{!bots?.length && onCreateBot && (
							<NewRow
								label="New bot"
								caption="Ditto can assign it work"
								onClick={newBot.openForm}
							/>
						)}
					</SidebarMenu>
				</SidebarSection>
			</SidebarContent>
			<SidebarFooter>
				<AccountMenu account={account} onSignOut={onSignOut} />
			</SidebarFooter>
			{/* On a phone the form opens over the sidebar's sheet, so it belongs inside it. */}
			{isMobile && newBot.sheet}
		</Sidebar>
	);
	return (
		<>
			{sidebar}
			{!isMobile && newBot.sheet}
		</>
	);
}

/**
 * Pins or collapses the sidebar from the Ditto row, shown while the pointer is on the row.
 * Collapsed, the rail opens on hover, so the action appears there as "keep open".
 */
function SidebarPinAction() {
	const { open: pinned, toggleSidebar } = useSidebar();
	const label = pinned ? "Collapse sidebar" : "Keep sidebar open";
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<SidebarMenuAction
						showOnHover
						aria-label={label}
						onClick={toggleSidebar}
						className="top-1/2! end-2 size-10 w-10 -translate-y-1/2 rounded-sm text-muted-foreground transition-[opacity,background-color,color] duration-150 ease-out hover:bg-sidebar-accent hover:text-foreground"
					/>
				}
			>
				<HugeiconsIcon icon={pinned ? SidebarLeftIcon : PinIcon} className="size-4" />
			</TooltipTrigger>
			<TooltipContent side="right">
				{label}
				<Kbd>⌘B</Kbd>
			</TooltipContent>
		</Tooltip>
	);
}

function AccountMenu({ account, onSignOut }: { account: Account; onSignOut: () => void }) {
	const { isMobile } = useSidebar();
	const label = account.displayName || account.email;
	const identity = (
		<>
			<OwnerFace account={account} />
			<span className="grid min-w-0 flex-1 text-start leading-tight">
				<span className="truncate font-medium">{label}</span>
				{account.displayName ? (
					<span className="truncate text-caption text-muted-foreground">{account.email}</span>
				) : null}
			</span>
		</>
	);
	return (
		<SidebarMenu>
			<SidebarMenuItem>
				<DropdownMenu>
					<DropdownMenuTrigger
						render={
							<SidebarMenuButton
								size="lg"
								aria-label="Account"
								className="rounded-xl data-popup-open:bg-sidebar-accent group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:p-1!"
							/>
						}
					>
						{identity}
						<HugeiconsIcon icon={UnfoldMoreIcon} className="ms-auto text-muted-foreground" />
					</DropdownMenuTrigger>
					<DropdownMenuContent
						className="w-60"
						side={isMobile ? "top" : "right"}
						align="end"
						sideOffset={8}
					>
						<DropdownMenuGroup>
							<DropdownMenuLabel className="flex items-center gap-2 p-1.5 text-body font-normal text-foreground">
								{identity}
							</DropdownMenuLabel>
						</DropdownMenuGroup>
						<DropdownMenuSeparator />
						<DropdownMenuGroup>
							<DropdownMenuItem render={<Link to="/settings" />}>
								<HugeiconsIcon icon={Settings01Icon} />
								Settings
							</DropdownMenuItem>
							<DropdownMenuItem onClick={onSignOut}>
								<HugeiconsIcon icon={Logout01Icon} />
								Sign out
							</DropdownMenuItem>
						</DropdownMenuGroup>
					</DropdownMenuContent>
				</DropdownMenu>
			</SidebarMenuItem>
		</SidebarMenu>
	);
}

function ConversationPane({
	name,
	panelOpen,
	onPanelOpenChange,
	messages,
	composer,
	onSend,
	onStop,
	overlay,
	dock,
	desk,
	onSteer,
	draft,
	onDiscard,
	maxLength,
	header,
}: {
	name: string;
	/** Replaces the face and name, such as a group thread's tile and name. */
	header?: React.ReactNode;
	panelOpen: boolean;
	onPanelOpenChange: (open: boolean) => void;
	messages?: React.ReactNode;
	composer: ComposerMode;
	onSend?: (message: string) => void;
	onStop?: () => void;
	overlay?: React.ReactNode;
	dock?: React.ReactNode;
	desk?: DeskLink;
	onSteer?: (message: string) => void;
	draft?: string | readonly Draft[];
	onDiscard?: (ids: string[]) => void;
	maxLength?: number;
}) {
	return (
		// A sent turn rises to the top of the view with no peek of the turn before, so the
		// reply streams into clear space. The view follows a reply that outgrows it until the
		// owner scrolls away.
		<MessageScrollerProvider
			autoScroll
			defaultScrollPosition="last-anchor"
			scrollPreviousItemPeek={0}
		>
			<section
				aria-label={`Conversation with ${name}`}
				className="relative flex h-full min-w-0 flex-1 flex-col"
			>
				{/* Messages scroll the full height, under the floating header and composer. */}
				<MessageScroller>
					<MessageScrollerViewport preserveScrollOnPrepend className="px-4">
						<MessageScrollerContent
							className={cn("mx-auto w-full max-w-2xl pt-47 pb-32", dock && "pb-42")}
						>
							{messages ?? (
								<MessageScrollerItem messageId="greeting">
									<Conversation>
										{GREETINGS.map((text, index) => (
											<ConversationBubble
												key={text}
												className="message-in"
												style={
													{
														"--enter-delay": `${GREETING_DELAYS_MS[index]}ms`,
													} as React.CSSProperties
												}
											>
												<ConversationContent>{text}</ConversationContent>
											</ConversationBubble>
										))}
									</Conversation>
								</MessageScrollerItem>
							)}
						</MessageScrollerContent>
					</MessageScrollerViewport>
				</MessageScroller>
				<ProgressiveBlur side="top" className="h-51" />
				<PhoneTrigger desk={desk} />
				<header className="pointer-events-none absolute inset-x-0 top-0 flex flex-col items-center px-4 pt-8 *:pointer-events-auto">
					{header ?? (
						<>
							<DittoMark bot={name} className="bot-in size-24" />
							<Tooltip>
								<TooltipTrigger
									render={
										<Button
											variant="secondary"
											size="sm"
											className="bot-name-in relative -mt-4 h-8 rounded-full px-4 text-body font-semibold aria-expanded:brightness-110"
											aria-expanded={panelOpen}
											aria-controls={PANEL_ID}
											onClick={() => onPanelOpenChange(!panelOpen)}
										/>
									}
								>
									{name}
								</TooltipTrigger>
								<TooltipContent side="bottom">
									{panelOpen ? "Hide computer" : "Show computer"}
								</TooltipContent>
							</Tooltip>
						</>
					)}
				</header>
				{overlay}
				<Composer
					name={name}
					mode={composer}
					onSend={onSend}
					onStop={onStop}
					dock={dock}
					onSteer={onSteer}
					draft={draft}
					onDiscard={onDiscard}
					maxLength={maxLength}
					jump={
						<div className="absolute inset-x-0 -top-2 flex justify-center group-has-data-[slot=task-pill]/composer:-top-13">
							<MessageScrollerButton className="pointer-events-auto" />
						</div>
					}
				/>
			</section>
		</MessageScrollerProvider>
	);
}

/** The Desk as the sidebar links to it. */
export interface DeskLink {
	/** Requests from every bot waiting for the owner. */
	pending: number;
	/** Whether the Desk is the page in view. */
	open: boolean;
	onOpen: () => void;
}

const requests = (count: number) => (count === 1 ? "1 request" : `${count} requests`);

/** The pending count on the Desk's row, and on the phone's sidebar trigger. */
function PendingCount({ count, className }: { count: number; className?: string }) {
	return (
		<span
			aria-hidden
			className={cn(
				"grid h-4.5 min-w-4.5 place-items-center rounded-full bg-foreground px-1 text-xs font-medium text-background tabular-nums",
				className,
			)}
		>
			{count}
		</span>
	);
}

/**
 * The Desk's row, under Ditto and in the face rows' size, so it holds its place in the rail.
 * Collapsed, the count moves onto the tile's corner.
 */
function DeskRow({ pending, open, onOpen }: DeskLink) {
	const waiting = pending === 0 ? "Nothing waiting" : `${requests(pending)} waiting`;
	return (
		<SidebarGroup className="pb-0">
			<SidebarMenu>
				<SidebarMenuItem>
					<SidebarMenuButton
						size="lg"
						isActive={open}
						tooltip={`Desk · ${waiting}`}
						aria-label={`Desk, ${waiting}`}
						onClick={onOpen}
						className={cn(FACE_ROW, "group-has-data-[sidebar=menu-badge]/menu-item:pe-10")}
					>
						<span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground">
							<HugeiconsIcon icon={InboxIcon} className="size-5" />
						</span>
						<span className="grid min-w-0 flex-1 leading-tight">
							<span className="truncate font-medium">Desk</span>
							<span className="truncate text-caption text-muted-foreground">{waiting}</span>
						</span>
					</SidebarMenuButton>
					{/* Beside the button, which clips what hangs over its corner. */}
					{pending > 0 && (
						<PendingCount
							count={pending}
							className="pointer-events-none absolute -end-1 -top-1 hidden ring-2 ring-sidebar group-data-[collapsible=icon]:grid"
						/>
					)}
					{pending > 0 && (
						<SidebarMenuBadge className="end-3 top-1/2! -translate-y-1/2 rounded-full bg-foreground px-1.5 text-xs text-background tabular-nums peer-hover/menu-button:text-background peer-data-active/menu-button:text-background">
							{pending}
						</SidebarMenuBadge>
					)}
				</SidebarMenuItem>
			</SidebarMenu>
		</SidebarGroup>
	);
}

/** The team timeline's row, under the Desk's and in its shape. */
function TimelineRow({ open, onOpen }: TimelineLink) {
	return (
		<SidebarGroup className="pt-0 pb-0">
			<SidebarMenu>
				<SidebarMenuItem>
					<SidebarMenuButton
						size="lg"
						isActive={open}
						tooltip="Team timeline · Who said what to whom"
						onClick={onOpen}
						className={FACE_ROW}
					>
						<span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-muted-foreground">
							<HugeiconsIcon icon={WorkHistoryIcon} className="size-5" />
						</span>
						<span className="grid min-w-0 flex-1 leading-tight">
							<span className="truncate font-medium">Team timeline</span>
							<span className="truncate text-caption text-muted-foreground">
								Who said what to whom
							</span>
						</span>
					</SidebarMenuButton>
				</SidebarMenuItem>
			</SidebarMenu>
		</SidebarGroup>
	);
}

/**
 * A sidebar group whose heading opens and closes it, with one way to add to it at the heading's
 * end. A cookie keeps it closed, as the pinned sidebar's does, so it never flashes open.
 */
function SidebarSection({
	id,
	label,
	action,
	children,
}: {
	id: string;
	label: string;
	/** `why` says what stops the action, which stays reachable by keyboard. */
	action?: { label: string; why?: string; onClick: () => void };
	children: React.ReactNode;
}) {
	const [open, setOpen] = React.useState(() => getSectionOpen(id));
	const change = (next: boolean) => {
		setOpen(next);
		document.cookie = `sidebar_${id}=${next}; path=/; max-age=31536000; samesite=lax`;
	};
	return (
		<Collapsible.Root open={open} onOpenChange={change} render={<SidebarGroup />}>
			<SidebarGroupLabel
				className="group/section w-full cursor-pointer touch-manipulation gap-1 pe-9 hover:text-sidebar-foreground group-data-[collapsible=icon]:pointer-events-none"
				render={<Collapsible.Trigger />}
			>
				{label}
				<HugeiconsIcon
					icon={ArrowDown01Icon}
					aria-hidden
					className="size-3.5! -rotate-90 transition-[rotate] duration-[180ms] ease-out-strong group-data-panel-open/section:rotate-0 motion-reduce:transition-none"
				/>
			</SidebarGroupLabel>
			{action && (
				<SidebarGroupAction
					title={action.why ?? action.label}
					aria-label={action.label}
					aria-haspopup="dialog"
					aria-disabled={action.why ? true : undefined}
					className="top-3 w-6 cursor-pointer aria-disabled:cursor-default aria-disabled:opacity-50"
					onClick={() => {
						if (action.why) return;
						// What it adds lands here, so the section opens for it.
						if (!open) change(true);
						action.onClick();
					}}
				>
					<HugeiconsIcon icon={Add01Icon} />
				</SidebarGroupAction>
			)}
			{/* The padding keeps the active row's shadow and focus rings inside the clip. */}
			<Collapsible.Panel className="-mx-2 -mt-1 -mb-2 h-(--collapsible-panel-height) overflow-hidden px-2 pt-1 pb-2 transition-[height,opacity] duration-[260ms] ease-out-strong data-ending-style:h-0 data-ending-style:opacity-0 data-ending-style:duration-[180ms] data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
				{children}
				{action?.why && (
					<p className="px-2 pt-2 text-caption text-muted-foreground group-data-[collapsible=icon]:hidden">
						{action.why}
					</p>
				)}
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}

/** What an empty sidebar section shows in place of its rows. */
function NewRow({
	label,
	caption,
	onClick,
}: {
	label: string;
	caption: string;
	onClick: () => void;
}) {
	return (
		<SidebarMenuItem>
			<SidebarMenuButton
				size="lg"
				tooltip={label}
				aria-haspopup="dialog"
				className={FACE_ROW}
				onClick={onClick}
			>
				<span className="grid size-10 shrink-0 place-items-center rounded-xl border border-dashed border-sidebar-border text-muted-foreground">
					<HugeiconsIcon icon={Add01Icon} />
				</span>
				<span className="grid min-w-0 flex-1 leading-tight">
					<span className="truncate font-medium">{label}</span>
					<span className="truncate text-caption text-muted-foreground">{caption}</span>
				</span>
			</SidebarMenuButton>
		</SidebarMenuItem>
	);
}

/** Group threads above the bots, each on its members' tile with its latest line. */
function ThreadRows({ list, active, onSelect, onNew }: ThreadLinks) {
	return (
		<SidebarSection
			id="threads"
			label="Threads"
			action={onNew && { label: "New thread", onClick: onNew }}
		>
			<SidebarMenu>
				{list.map((thread) => {
					const name = groupThreadName(thread);
					const members = listNames(thread.members.map((bot) => bot.name));
					const { last } = thread;
					const caption = last
						? `${last.from === "owner" ? "You" : last.from.name}: ${last.text}`
						: members;
					return (
						<SidebarMenuItem key={thread.id}>
							<SidebarMenuButton
								size="lg"
								isActive={thread.id === active}
								tooltip={`${name} · ${caption}`}
								aria-label={thread.name ? `${name}, with ${members}` : `Thread with ${members}`}
								className={FACE_ROW}
								onClick={() => onSelect(thread.id)}
							>
								<ThreadTile members={thread.members} />
								<span className="grid min-w-0 flex-1 leading-tight">
									<span className="truncate font-medium">{name}</span>
									<span className="truncate text-caption text-muted-foreground">{caption}</span>
								</span>
							</SidebarMenuButton>
						</SidebarMenuItem>
					);
				})}
				{list.length === 0 && onNew && (
					<NewRow label="New thread" caption="Talk to several bots at once" onClick={onNew} />
				)}
			</SidebarMenu>
		</SidebarSection>
	);
}

/** A group thread's header: its members' tile on the stage, and its name opening the bot panel. */
function ThreadStage({
	thread,
	panelOpen,
	onPanelOpenChange,
}: {
	thread: GroupThread;
	panelOpen: boolean;
	onPanelOpenChange: (open: boolean) => void;
}) {
	return (
		<>
			<ThreadTile
				members={thread.members}
				className="bot-in size-24"
				cut="bg-background ring-background"
			/>
			<Tooltip>
				<TooltipTrigger
					render={
						<Button
							variant="secondary"
							size="sm"
							className="bot-name-in relative -mt-4 h-8 max-w-[calc(100vw-6rem)] rounded-full px-4 text-body font-semibold aria-expanded:brightness-110"
							aria-expanded={panelOpen}
							aria-controls={PANEL_ID}
							onClick={() => onPanelOpenChange(!panelOpen)}
						/>
					}
				>
					<span className="truncate">{groupThreadName(thread)}</span>
				</TooltipTrigger>
				<TooltipContent side="bottom">
					{panelOpen ? "Hide computer" : "Show computer"}
				</TooltipContent>
			</Tooltip>
		</>
	);
}

/** The phone's only way to the sidebar, carrying the Desk's count while anything waits. */
function PhoneTrigger({ desk }: { desk?: DeskLink }) {
	const pending = desk?.pending ?? 0;
	return (
		<div className="absolute start-3 top-3 z-10 md:hidden">
			<SidebarTrigger
				aria-label={
					pending > 0 ? `Toggle Sidebar · ${requests(pending)} waiting on the Desk` : undefined
				}
			/>
			{pending > 0 && (
				<PendingCount count={pending} className="absolute -end-1 -top-1 ring-2 ring-background" />
			)}
		</div>
	);
}

/** Why `message` can't send under `maxLength`, if it can't. */
function lengthNote(message: string, maxLength: number | undefined): string | undefined {
	if (maxLength === undefined || message.length <= maxLength) return undefined;
	return `Use ${maxLength.toLocaleString()} characters or fewer. This has ${message.length.toLocaleString()}.`;
}

function Composer({
	name,
	mode,
	onSend,
	onStop,
	jump,
	dock,
	onSteer,
	draft,
	onDiscard,
	maxLength,
}: {
	name: string;
	mode: ComposerMode;
	onSend?: (message: string) => void;
	onStop?: () => void;
	/** Sits just above the field. */
	jump?: React.ReactNode;
	dock?: React.ReactNode;
	onSteer?: (message: string) => void;
	draft?: string | readonly Draft[];
	onDiscard?: (ids: string[]) => void;
	/** Typing stops here; text given back past it stays in the field, which says so, unsent. */
	maxLength?: number;
}) {
	const off = mode === "soon" || mode === "opening" || mode === "no-model" || mode === "no-bots";
	// A running turn takes messages only when the owner can steer it; they queue behind it.
	const takes = mode === "ready" || (mode === "running" && onSteer !== undefined);
	const field = React.useRef<HTMLTextAreaElement>(null);
	// Adding a bot to a thread without any takes the pressed button away; what's next is to write.
	const lastMode = React.useRef(mode);
	React.useLayoutEffect(() => {
		if (lastMode.current === "no-bots" && !off && document.activeElement === document.body)
			field.current?.focus();
		lastMode.current = mode;
	}, [mode, off]);
	const [typed, setTyped] = React.useState(false);
	// The messages this field took back, so a draft that grows adds only what's new.
	const applied = React.useRef(new Set<string>());
	// The field as it last filled it from the list: what the owner had typed, the messages after
	// it, and the whole text, which stays the same only while the owner leaves it alone.
	const filled = React.useRef<{ before: string; drafts: Draft[]; value: string } | null>(null);
	// Why the field's text didn't send, shown beside it until the owner changes the text or it fits.
	const [tooLong, setTooLong] = React.useState<string>();
	const errorId = React.useId();
	const pill = React.useRef<HTMLDivElement>(null);
	React.useEffect(() => {
		const input = field.current;
		if (!input) return;
		if (typeof draft === "string") {
			// Plain text the field shows already isn't added again, as when the composer mounts again.
			if (!draft || input.value.includes(draft)) return;
			input.value = joined(input.value, [draft]);
			setTyped(input.value.trim() !== "");
			return;
		}
		const list = draft ?? [];
		const was = filled.current?.value === input.value ? filled.current : null;
		const kept = was ? was.drafts.filter((each) => list.some(({ id }) => id === each.id)) : [];
		const fresh = list.filter(({ id }) => !applied.current.has(id));
		for (const { id } of fresh) applied.current.add(id);
		if (!fresh.length && (!was || kept.length === was.drafts.length)) return;
		// Text given back joins what the owner typed meanwhile; what was sent or discarded, here or
		// on another page, leaves it unless the owner changed it.
		const before = was?.before ?? input.value;
		// In the list's order, so one that comes back late lands where it was.
		const drafts = list.filter(
			({ id }) => kept.some((each) => each.id === id) || fresh.some((each) => each.id === id),
		);
		const text = (ahead: boolean) =>
			drafts.flatMap((each) => (Boolean(each.ahead) === ahead ? [each.message] : []));
		input.value = joined(
			joined("", [...text(true), ...(before.trim() ? [before] : [])]),
			text(false),
		);
		filled.current = { before, drafts, value: input.value };
		setTyped(input.value.trim() !== "");
	}, [draft]);
	// What the field said about its length holds while the text it ends up with is still too long.
	React.useEffect(() => {
		const input = field.current;
		if (input) setTooLong((shown) => shown && lengthNote(input.value.trim(), maxLength));
	}, [draft, maxLength]);
	// Empties the field into `to`, which gives back through `draft` what didn't go. Text past
	// `maxLength` stays, unsent, and the field says why.
	const sendWith = (to: ((message: string) => void) | undefined) => {
		const input = field.current;
		const message = input?.value.trim();
		if (!input || !message || !to) return;
		const note = lengthNote(message, maxLength);
		if (note) {
			setTooLong(note);
			if (pill.current) shake(pill.current);
			input.focus();
			return;
		}
		input.value = "";
		setTyped(false);
		to(message);
	};
	return (
		<form
			noValidate
			className="group/composer pointer-events-none absolute inset-x-0 bottom-0 px-4 pt-10 pb-4"
			onSubmit={(event) => {
				event.preventDefault();
				if (takes) sendWith(onSend);
			}}
		>
			<ProgressiveBlur side="bottom" className="h-full" />
			{jump}
			{dock && (
				// Takes no room of its own, so opening it never moves the field or the messages.
				<div className="relative z-10 mx-auto w-full max-w-2xl">
					<div className="absolute inset-x-0 bottom-2 flex justify-center">{dock}</div>
				</div>
			)}
			{tooLong && (
				<p
					id={errorId}
					role="alert"
					className="pointer-events-auto relative mx-auto mb-2 w-full max-w-2xl px-4 text-caption text-destructive"
				>
					{tooLong}
				</p>
			)}
			<div
				ref={pill}
				className={cn(
					"pointer-events-auto relative mx-auto flex w-full max-w-2xl items-end gap-1 rounded-3xl bg-popover p-1.5 shadow-lg ring-1 transition-shadow",
					tooLong ? "ring-destructive/60" : "ring-foreground/10 focus-within:ring-ring/60",
				)}
			>
				<Button
					type="button"
					variant="ghost"
					size="icon"
					className="rounded-full"
					aria-label="Attach"
					disabled={off}
				>
					<HugeiconsIcon icon={Add01Icon} />
				</Button>
				<textarea
					ref={field}
					name="message"
					aria-label={`Message ${name}`}
					placeholder={COMPOSER_PLACEHOLDERS[mode](name)}
					rows={1}
					disabled={off}
					maxLength={maxLength}
					aria-invalid={tooLong ? true : undefined}
					aria-describedby={tooLong ? errorId : undefined}
					onInput={(event) => {
						setTooLong(undefined);
						const empty = event.currentTarget.value.trim() === "";
						setTyped(!empty);
						if (!empty || typeof draft === "string" || !draft) return;
						// Emptied while it held messages Stop gave back: the owner discards them.
						const held = draft.filter(({ id }) => applied.current.has(id));
						// The field holds none of them now, so one whose discard fails can come back, after
						// whatever is typed since, even the same text.
						applied.current.clear();
						filled.current = null;
						if (held.length) onDiscard?.(held.map(({ id }) => id));
					}}
					onKeyDown={(event) => {
						// Enter sends; Shift+Enter, or Enter while composing with an IME, breaks the line.
						if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
						event.preventDefault();
						if (mode === "running" && onSteer && (event.metaKey || event.ctrlKey))
							sendWith(onSteer);
						else event.currentTarget.form?.requestSubmit();
					}}
					className="field-sizing-content max-h-40 min-h-8 flex-1 resize-none bg-transparent px-1 py-1.5 text-base outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed md:text-sm"
				/>
				{/* While a turn the owner can steer runs, Send replaces Stop once there's a message. */}
				<SendOrStop
					mode={mode === "running" && onSteer && typed ? "ready" : mode}
					onStop={onStop}
				/>
			</div>
		</form>
	);
}

/** `before`, what the owner typed, with `added` on the lines after it. */
function joined(before: string, added: string[]): string {
	if (!added.length) return before;
	const text = added.join("\n");
	return before.trim() ? `${before.trimEnd()}\n${text}` : text;
}

const CONTROLS = [
	{ label: "Terminal", icon: ComputerTerminal01Icon },
	{ label: "Files", icon: Folder01Icon },
	{ label: "Changes", icon: GitCompareIcon },
] as const;

/**
 * The bot panel: the computer's state and the bot's settings on the top row, then the screen
 * and its controls. The conversation already names the bot, and the screen says what it is.
 */
function ComputerPanel({
	name,
	computer,
	onOpenSettings,
	actions,
	screen,
	onOpenFiles,
	filesTile,
}: {
	name: string;
	computer: Workspace["computer"];
	filesTile: React.Ref<HTMLButtonElement>;
	onOpenFiles?: () => void;
	onOpenSettings?: () => void;
	actions?: React.ReactNode;
	screen?: React.ReactNode;
}) {
	const running = computer === "running";
	return (
		<div className="flex flex-col gap-4">
			<div className="flex min-h-8 items-center gap-1">
				<Badge variant="secondary">
					<span aria-hidden className="relative flex size-2">
						{running ? (
							<span className="absolute inline-flex size-full animate-ping rounded-full bg-signal opacity-75 motion-reduce:animate-none" />
						) : null}
						<span
							className={`relative inline-flex size-2 rounded-full ${running ? "bg-signal" : "bg-muted-foreground/60"}`}
						/>
					</span>
					{running ? "Running" : "Stopped"}
				</Badge>
				<span className="flex-1" />
				{actions}
				{onOpenSettings && (
					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									variant="ghost"
									size="icon"
									aria-label={`${name}’s settings`}
									onClick={onOpenSettings}
									className="-me-1.5 text-muted-foreground hover:text-foreground"
								/>
							}
						>
							<HugeiconsIcon icon={Settings02Icon} />
						</TooltipTrigger>
						<TooltipContent side="bottom">Settings</TooltipContent>
					</Tooltip>
				)}
			</div>
			{screen ?? (
				<div className="rounded-2xl bg-linear-to-b from-muted to-card p-1.5 ring-1 ring-foreground/10">
					<div className="grid aspect-video place-items-center overflow-hidden rounded-xl bg-sidebar bg-[radial-gradient(circle,var(--color-border)_1px,transparent_1px)] bg-size-[14px_14px] text-muted-foreground [box-shadow:var(--screen-inset)]">
						<div className="flex flex-col items-center gap-2 px-6 text-center">
							<span className="grid size-10 place-items-center rounded-full bg-card ring-1 ring-foreground/10">
								<HugeiconsIcon icon={ComputerIcon} className="size-5" />
							</span>
							<p className="text-caption text-pretty">
								{running ? "The computer is on." : "It’s off. It starts when a bot needs it."}
							</p>
						</div>
					</div>
				</div>
			)}
			<div className="grid grid-cols-3 gap-2">
				{CONTROLS.map(({ label, icon }) => (
					<Button
						key={label}
						ref={label === "Files" ? filesTile : undefined}
						variant="outline"
						className="h-auto flex-col gap-1.5 py-3"
						disabled={label !== "Files" || !onOpenFiles}
						onClick={label === "Files" ? onOpenFiles : undefined}
					>
						<HugeiconsIcon icon={icon} className="size-5" />
						<span className="text-caption">{label}</span>
					</Button>
				))}
			</div>
		</div>
	);
}

/** Shown while the workspace opens; a first visit also provisions it. */
export function WorkspacePending() {
	return (
		<div className="flex h-dvh bg-sidebar md:p-2" aria-busy="true">
			<span className="sr-only" role="status">
				Opening your workspace
			</span>
			<div className="hidden w-64 flex-col gap-2 p-2 md:flex">
				<div className="flex items-center gap-3 p-2">
					<Skeleton className="size-10 rounded-xl" />
					<div className="flex flex-1 flex-col gap-1.5">
						<Skeleton className="h-3.5 w-16" />
						<Skeleton className="h-3 w-24" />
					</div>
				</div>
			</div>
			<div className="flex flex-1 flex-col items-center gap-3 bg-background px-4 pt-8 md:rounded-xl">
				<Skeleton className="size-24 rounded-[30%]" />
				<Skeleton className="-mt-7 h-8 w-20 rounded-full ring-4 ring-background" />
				<div className="mt-6 flex w-full max-w-2xl flex-col gap-1">
					<Skeleton className="h-10 w-2/5 rounded-2xl" />
					<Skeleton className="h-10 w-3/5 rounded-2xl" />
				</div>
			</div>
		</div>
	);
}

/** A failed open keeps the owner on the page with a way to try again. */
export function WorkspaceFailed({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
	return (
		<main className="grid min-h-dvh place-items-center px-4 py-10 sm:px-8">
			<div role="alert" className="flex max-w-sm flex-col items-start gap-4">
				<HugeiconsIcon icon={Alert02Icon} className="size-6 text-destructive" />
				<div className="flex flex-col gap-1.5">
					<h1>We couldn’t open your workspace</h1>
					<p className="text-muted-foreground">
						Something went wrong on our side. Try again in a moment.
					</p>
				</div>
				<Button loading={retrying} onClick={onRetry}>
					Try again
				</Button>
			</div>
		</main>
	);
}
