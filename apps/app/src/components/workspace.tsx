import { Collapsible } from "@base-ui/react/collapsible";
import {
	DashboardCircleAddIcon,
	Add01Icon,
	Alert02Icon,
	ArrowDown01Icon,
	BotIcon,
	BubbleChatAddIcon,
	HandIcon,
	PauseCircleIcon,
	Logout01Icon,
	Settings01Icon,
	InboxIcon,
	WorkHistoryIcon,
	PinIcon,
	SidebarLeftIcon,
	SidebarRightIcon,
	UnfoldMoreIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useMessageScroller } from "@shadcn/react/message-scroller";
import { Link } from "@tanstack/react-router";
import { Ring } from "loading-dev";
import * as React from "react";

import type { Account } from "#/components/account.tsx";
import { ComputerPanel, type PanelTab } from "#/components/computer-panel.tsx";
import type { ComputerPower } from "#/components/computer-power.tsx";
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
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarProvider,
	SidebarTrigger,
	useSidebar,
} from "#/components/ui/sidebar.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "#/components/ui/tooltip.tsx";
import { MessagesSkeleton } from "#/components/workspace-pending.tsx";
import { type BotState, mostUrgent, type ShownActivity } from "#/lib/bot-activity.ts";
import { cn } from "#/lib/cn.ts";
import { getSectionOpen, type Workspace } from "#/lib/workspace.ts";
import { MAX_SPECIALISTS, type Member } from "#/workspace-rpc.ts";

const PANEL_ID = "workspace-panel";

const SIDEBAR_STYLE = {
	"--sidebar-width": "16rem",
	"--sidebar-width-icon": "3.5rem",
} as React.CSSProperties;

const SLIDES_TO_THE_FACES_EDGE =
	"transition-transform duration-[180ms] ease-out-strong group-data-peeking:duration-[260ms] group-data-[state=expanded]:duration-[260ms] motion-reduce:transition-none group-data-[collapsible=icon]:translate-x-0";

const FACE_ROW =
	"h-12 gap-3 rounded-xl p-1 pe-3 group-data-[collapsible=icon]:size-12! group-data-[collapsible=icon]:p-1!";

export const GREETINGS = [
	"Hi, I’m Ditto, your Chief of Staff.",
	"Ask me for something, and I’ll hand it to the right bot and check the work before it comes back to you.",
	"We share one computer. It starts when there’s work to do.",
];
const GREETING_DELAYS_MS = [0, 70, 130];

export function useDocked() {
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

export interface Draft {
	id: string;
	message: string;
	ahead?: boolean;
}

export interface TeamBot {
	id: string;
	name: string;
	role?: string;
	face: React.ReactNode;
}

export const teamBotOf =
	(team: readonly TeamBot[]) =>
	({ id, name }: Member): TeamBot =>
		team.find((bot) => bot.id === id) ?? {
			id,
			name,
			face: <DittoMark bot={name} still />,
		};

export function OwnerFace({ account, className }: { account: Account; className?: string }) {
	return (
		<Avatar className={className}>
			<AvatarFallback className="bg-ink/12 font-medium text-ink">
				{initials(account.displayName || account.email) || "?"}
			</AvatarFallback>
		</Avatar>
	);
}

const NAMES = new Intl.ListFormat("en-GB", { type: "conjunction" });

export const listNames = (names: readonly string[]) => NAMES.format(names);

export interface GroupThread {
	id: string;
	name?: string;
	members: readonly TeamBot[];
	last?: { from: "owner" | TeamBot; text: string };
}

export const groupThreadName = (thread: Pick<GroupThread, "name" | "members">) =>
	thread.name ??
	(thread.members.length > 0
		? listNames(thread.members.map((bot) => bot.name))
		: "Thread with no bots");

export interface ThreadLinks {
	list: readonly GroupThread[];
	active?: string;
	onSelect: (id: string) => void;
	onNew?: () => void;
}

export interface OpenedThread {
	pane: React.ReactNode;
	onLeave: () => void;
}

export interface AppsLink {
	open: boolean;
	onOpen: () => void;
	trouble?: string;
}

export interface TimelineLink {
	open: boolean;
	onOpen: () => void;
}

export function ThreadTile({
	members,
	className = "size-10",
}: {
	members: readonly TeamBot[];
	className?: string;
}) {
	const [first, second] = members;
	return (
		<span aria-hidden className={cn("relative block shrink-0", className)}>
			{!first && <span className="absolute inset-0 rounded-[30%] bg-ink/6" />}
			{first && (
				<span
					className={cn("absolute start-0 top-0 *:size-full!", second ? "size-3/5" : "size-full")}
				>
					{first.face}
				</span>
			)}
			{second && (
				<span className="absolute end-0 bottom-0 size-3/5 *:size-full!">{second.face}</span>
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
	power,
	screen,
	using,
	panelTabs,
	panelTab,
	onPanelTabChange,
	bots,
	activity,
	activeBot,
	onSelectBot,
	onApproachBot,
	onCreateBot,
	main,
	desk,
	onSteer,
	draft,
	onDiscard,
	maxLength,
	threads,
	timeline,
	apps,
	openedThread,
	unread,
	botsClosed,
}: {
	account: Account;
	workspace: Workspace;
	sidebarPinned: boolean;
	panelOpen: boolean;
	onPanelOpenChange: (open: boolean) => void;
	messages?: React.ReactNode;
	onSignOut: () => void;
	composer?: ComposerMode;
	onSend?: (message: string) => void;
	onStop?: () => void;
	onOpenBotSettings?: () => void;
	botSettings?: React.ReactNode;
	overlay?: React.ReactNode;
	dock?: React.ReactNode;
	panelActions?: React.ReactNode;
	power?: ComputerPower;
	screen?: React.ReactNode;
	using?: readonly string[];
	panelTabs?: readonly PanelTab[];
	panelTab?: PanelTab["id"];
	onPanelTabChange?: (tab: PanelTab["id"]) => void;
	bots?: readonly TeamBot[];
	activity?: Readonly<Record<string, ShownActivity>>;
	activeBot?: string;
	onSelectBot?: (id: string | undefined) => void;
	onApproachBot?: (id: string) => void;
	onCreateBot?: CreateBot;
	main?: React.ReactNode;
	desk?: DeskLink;
	onSteer?: (message: string) => void;
	draft?: string | readonly Draft[];
	onDiscard?: (ids: string[]) => void;
	maxLength?: number;
	threads?: ThreadLinks;
	timeline?: TimelineLink;
	apps?: AppsLink;
	openedThread?: OpenedThread;
	unread?: readonly string[];
	botsClosed?: boolean;
}) {
	const faces = React.useMemo(() => workspaceFaces(workspace.workspaceId), [workspace.workspaceId]);
	const docked = useDocked();
	const hasUnread = Boolean(unread?.length);
	const panelShown = panelOpen && !openedThread;
	const panel = {
		open: panelShown,
		onOpenChange: (open: boolean) => {
			if (open) openedThread?.onLeave();
			if (open !== panelOpen) onPanelOpenChange(open);
		},
	};
	const beside = docked && panelShown;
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
						panelOpen={panel.open}
						onPanelOpenChange={panel.onOpenChange}
					/>
				)
			}
			panel={panel}
			messages={messages}
			composer={composer}
			onSend={onSend}
			onStop={onStop}
			overlay={overlay}
			dock={dock}
			desk={desk}
			hasUnread={hasUnread}
			onSteer={onSteer}
			draft={draft}
			onDiscard={onDiscard}
			maxLength={maxLength}
		/>
	);
	const computer = (
		<ComputerPanel
			name={name}
			running={workspace.computer === "running"}
			power={power}
			using={using}
			screen={screen}
			tabs={panelTabs}
			tab={panelTab}
			onTabChange={onPanelTabChange}
			actions={panelActions}
			onOpenSettings={onOpenBotSettings}
		/>
	);
	return (
		<FaceWorkspace value={faces}>
			<SidebarProvider defaultOpen={sidebarPinned} style={SIDEBAR_STYLE}>
				<WorkspaceSidebar
					account={account}
					chiefId={workspace.chiefOfStaff.id}
					name={workspace.chiefOfStaff.name}
					bots={bots}
					activity={activity}
					activeBot={specialist?.id}
					onSelectBot={onSelectBot}
					onApproachBot={onApproachBot}
					onCreateBot={onCreateBot}
					onSignOut={onSignOut}
					desk={desk}
					threads={threads}
					timeline={timeline}
					apps={apps}
					unread={unread}
					botsClosed={botsClosed}
					away={Boolean(thread || desk?.open || timeline?.open || apps?.open)}
				/>
				<SidebarInset className="h-dvh overflow-hidden">
					<h1 className="sr-only">
						{account.displayName ? `Welcome back, ${account.displayName}` : "Welcome back"}
					</h1>
					{main ? (
						<div className="flex h-full min-h-0 flex-col">
							<div className="relative h-16 shrink-0 md:hidden">
								<PhoneTrigger desk={desk} hasUnread={hasUnread} />
							</div>
							<div className="min-h-0 flex-1">{main}</div>
						</div>
					) : openedThread && !docked ? (
						openedThread.pane
					) : (
						<ResizablePanelGroup orientation="horizontal">
							<ResizablePanel
								id="conversation"
								minSize={openedThread ? 320 : beside ? 360 : 0}
								className="[--scrollbar-inset:0.75rem]"
							>
								{conversation}
							</ResizablePanel>
							{openedThread && <ResizableHandle withHandle />}
							{openedThread && (
								<ResizablePanel id="thread" defaultSize="50%" minSize={360} className="panel-in">
									{openedThread.pane}
								</ResizablePanel>
							)}
							{beside && <ResizableHandle withHandle />}
							{beside && (
								<ResizablePanel id="computer" defaultSize={384} minSize={300} maxSize="55%">
									<aside
										id={PANEL_ID}
										aria-label="Computer"
										className="panel-in h-full overflow-y-auto overscroll-contain p-4"
									>
										{computer}
									</aside>
								</ResizablePanel>
							)}
						</ResizablePanelGroup>
					)}
				</SidebarInset>
				{docked ? null : (
					<Drawer {...panel}>
						<DrawerContent id={PANEL_ID}>
							<DrawerTitle className="sr-only">Computer</DrawerTitle>
							{computer}
						</DrawerContent>
					</Drawer>
				)}
				{botSettings}
			</SidebarProvider>
		</FaceWorkspace>
	);
}

function WorkspaceSidebar({
	account,
	chiefId,
	name,
	bots,
	activity,
	activeBot,
	onSelectBot,
	onApproachBot,
	onCreateBot,
	onSignOut,
	desk,
	threads,
	timeline,
	apps,
	unread = [],
	botsClosed = false,
	away,
}: {
	account: Account;
	chiefId: string;
	name: string;
	bots?: readonly TeamBot[];
	activity?: Readonly<Record<string, ShownActivity>>;
	activeBot?: string;
	onSelectBot?: (id: string | undefined) => void;
	onApproachBot?: (id: string) => void;
	onCreateBot?: CreateBot;
	onSignOut: () => void;
	desk?: DeskLink;
	threads?: ThreadLinks;
	timeline?: TimelineLink;
	apps?: AppsLink;
	unread?: readonly string[];
	botsClosed?: boolean;
	away: boolean;
}) {
	const { open: pinned, isMobile, setOpenMobile } = useSidebar();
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
							className={cn(FACE_ROW, "group-has-data-[sidebar=menu-action]/menu-item:pe-12")}
							render={<Link to="/" />}
						>
							<FaceRow
								face={<DittoMark bot={name} still />}
								name={name}
								caption="Chief of Staff"
								activity={activity?.[chiefId]}
								isUnread={unread.includes(chiefId)}
							/>
						</SidebarMenuButton>
						<SidebarPinAction />
					</SidebarMenuItem>
				</SidebarMenu>
			</SidebarHeader>
			<SidebarContent className="scroll-pt-36 [@media(max-height:36rem)]:scroll-pt-0">
				<Places desk={desk} timeline={timeline} apps={apps} />
				{threads && (
					<ThreadRows
						{...threads}
						onSelect={(id) => {
							threads.onSelect(id);
							setOpenMobile(false);
						}}
						onNew={
							threads.onNew &&
							(() => {
								setOpenMobile(false);
								threads.onNew?.();
							})
						}
					/>
				)}
				{!bots?.length && onCreateBot && (
					<NewRow label="New bot" icon={BotIcon} onClick={newBot.openForm} />
				)}
				{Boolean(bots?.length) && (
					<SidebarSection
						id="bots"
						startsClosed={botsClosed}
						label="Bots"
						count={bots?.length}
						state={mostUrgent((bots ?? []).map((bot) => activity?.[bot.id]?.state))}
						hasUnread={bots?.some((bot) => unread.includes(bot.id))}
						note={full ? `Your team is full at ${MAX_SPECIALISTS}` : undefined}
						action={
							onCreateBot && !full ? { label: "New bot", onClick: newBot.openForm } : undefined
						}
					>
						<SidebarMenu ref={botRows}>
							{bots?.map((bot) => (
								<SidebarMenuItem key={bot.id}>
									<SidebarMenuButton
										data-bot={bot.id}
										size="lg"
										isActive={bot.id === activeBot}
										className={FACE_ROW}
										onPointerEnter={() => onApproachBot?.(bot.id)}
										onFocus={() => onApproachBot?.(bot.id)}
										onClick={() => select(bot.id)}
									>
										<FaceRow
											face={bot.face}
											name={bot.name}
											caption={bot.role}
											activity={activity?.[bot.id]}
											isUnread={unread.includes(bot.id)}
										/>
									</SidebarMenuButton>
								</SidebarMenuItem>
							))}
						</SidebarMenu>
					</SidebarSection>
				)}
			</SidebarContent>
			<SidebarFooter>
				<AccountMenu account={account} onSignOut={onSignOut} />
			</SidebarFooter>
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

function SidebarPinAction() {
	const { open: pinned, toggleSidebar } = useSidebar();
	const label = pinned ? "Collapse sidebar" : "Keep sidebar open";
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<SidebarMenuAction
						aria-label={label}
						onClick={toggleSidebar}
						className="top-0! end-0 h-12 w-10 aspect-auto rounded-xl text-ink/50 transition-[color] duration-150 ease-out hover:bg-transparent hover:text-ink"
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
	return (
		<SidebarMenu>
			<SidebarMenuItem>
				<DropdownMenu>
					<DropdownMenuTrigger
						render={
							<SidebarMenuButton
								size="lg"
								aria-label="Account"
								className={cn(FACE_ROW, "text-ink/70 data-popup-open:bg-ink/12")}
							/>
						}
					>
						<span className="grid size-10 shrink-0 place-items-center">
							<OwnerFace
								account={account}
								className={cn("-translate-x-1", SLIDES_TO_THE_FACES_EDGE)}
							/>
						</span>
						<span className="flex min-w-0 flex-1">
							<span dir="auto" className="truncate">
								{label}
							</span>
						</span>
						<HugeiconsIcon icon={UnfoldMoreIcon} />
					</DropdownMenuTrigger>
					<DropdownMenuContent
						className="w-60"
						side={isMobile ? "top" : "right"}
						align={isMobile ? "start" : "end"}
						sideOffset={8}
					>
						{account.displayName && (
							<DropdownMenuGroup>
								<DropdownMenuLabel className="truncate px-2 py-2 text-caption font-normal text-ink/70">
									{account.email}
								</DropdownMenuLabel>
							</DropdownMenuGroup>
						)}
						<DropdownMenuGroup>
							<DropdownMenuItem className="min-h-8 gap-2 px-2" render={<Link to="/settings" />}>
								<HugeiconsIcon icon={Settings01Icon} />
								Settings
							</DropdownMenuItem>
							<DropdownMenuItem className="min-h-8 gap-2 px-2" onClick={onSignOut}>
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

export function ConversationPane({
	name,
	label = `Conversation with ${name}`,
	panel,
	messages,
	composer,
	onSend,
	onStop,
	overlay,
	dock,
	desk,
	hasUnread = false,
	onSteer,
	draft,
	onDiscard,
	onInput,
	maxLength,
	header,
	leave,
	foot,
}: {
	name: string;
	label?: string;
	header?: React.ReactNode;
	leave?: React.ReactNode;
	foot?: React.ReactNode;
	panel?: { open: boolean; onOpenChange: (open: boolean) => void };
	messages?: React.ReactNode;
	composer: ComposerMode;
	onSend?: (message: string) => void;
	onStop?: () => void;
	overlay?: React.ReactNode;
	dock?: React.ReactNode;
	desk?: DeskLink;
	hasUnread?: boolean;
	onSteer?: (message: string) => void;
	draft?: string | readonly Draft[];
	onDiscard?: (ids: string[]) => void;
	onInput?: (text: string) => void;
	maxLength?: number;
}) {
	return (
		<MessageScrollerProvider autoScroll defaultScrollPosition="end">
			<section
				aria-label={label}
				className="group/pane relative flex h-full min-w-0 flex-1 flex-col overflow-clip [--header:9rem]"
			>
				<MessageScroller>
					<MessageScrollerViewport preserveScrollOnPrepend className="px-4">
						<MessageScrollerContent className="mx-auto w-full max-w-2xl justify-end pt-[calc(var(--header)+1.5rem)] pb-6 group-has-[[data-slot=dock]>*]/pane:pb-[3.75rem]">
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
				<div className="pointer-events-none absolute inset-x-0 top-0 hidden h-[calc(100%-4.25rem)] justify-center overflow-hidden px-4 pt-(--header) group-has-data-pending-scroll/pane:flex">
					<MessagesSkeleton className="w-full max-w-2xl justify-end pb-6" />
				</div>
				<ProgressiveFade from="top" layers={HEADER_FADE} />
				{leave ?? <PhoneTrigger desk={desk} hasUnread={hasUnread} />}
				<header className="pointer-events-none absolute inset-x-0 top-0 flex h-(--header) flex-col items-center px-12 pt-4 *:pointer-events-auto">
					{header ?? (
						<>
							<DittoMark bot={name} className="bot-in size-24 shrink-0" />
							{panel && <PanelName {...panel}>{name}</PanelName>}
						</>
					)}
				</header>
				{overlay}
				{panel && <PanelTrigger {...panel} />}
				{foot ?? (
					<Composer
						name={name}
						mode={composer}
						onSend={onSend}
						onStop={onStop}
						dock={dock}
						onSteer={onSteer}
						draft={draft}
						onDiscard={onDiscard}
						onInput={onInput}
						maxLength={maxLength}
						jump={<MessageScrollerButton className="pointer-events-auto" />}
					/>
				)}
			</section>
		</MessageScrollerProvider>
	);
}

export interface DeskLink {
	pending: number;
	paused?: number;
	open: boolean;
	onOpen: () => void;
}

const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

function onDesk({ pending, paused = 0 }: Pick<DeskLink, "pending" | "paused">) {
	const words = [
		...(pending > 0 ? [`${counted(pending, "request")} waiting`] : []),
		...(paused > 0 ? [counted(paused, "paused schedule")] : []),
	];
	return { count: pending + paused, words: words.join(" and ") };
}

function PendingCount({ count, className }: { count: number; className?: string }) {
	return (
		<span
			aria-hidden
			className={cn(
				"grid h-4.5 min-w-4.5 place-items-center rounded-full bg-ink px-1 text-caption font-medium text-ground tabular-nums",
				className,
			)}
		>
			{count > 99 ? "99+" : count}
		</span>
	);
}

const ON_ITS_CORNER =
	"group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:top-0 group-data-[collapsible=icon]:end-0";

const STATES: Record<
	BotState,
	{ name: string; icon?: React.ComponentProps<typeof HugeiconsIcon>["icon"]; className: string }
> = {
	waiting: { name: "Waiting for you", icon: HandIcon, className: "text-ink" },
	failed: { name: "Failed", icon: Alert02Icon, className: "text-danger" },
	working: { name: "Working", className: "text-accent" },
	paused: { name: "Paused", icon: PauseCircleIcon, className: "text-ink/50" },
};

function StateIcon({ state }: { state: BotState }) {
	const { name, icon, className } = STATES[state];
	return (
		<span
			title={name}
			className={cn(
				"grid size-4 shrink-0 place-items-center [&_svg]:size-4 group-data-[collapsible=icon]:size-5 group-data-[collapsible=icon]:rounded-full group-data-[collapsible=icon]:bg-ground",
				ON_ITS_CORNER,
				className,
			)}
		>
			<span className="sr-only">{name}</span>
			{icon ? (
				<HugeiconsIcon icon={icon} aria-hidden />
			) : (
				<Ring size={16} color="currentColor" aria-hidden />
			)}
		</span>
	);
}

const NEW_MESSAGES = "New messages";

function UnreadDot({ className, ...props }: React.ComponentProps<"span">) {
	return (
		<span
			aria-hidden
			title={NEW_MESSAGES}
			className={cn("size-3 shrink-0 rounded-full bg-ink", className)}
			{...props}
		/>
	);
}

function FaceRow({
	face,
	name,
	caption,
	activity,
	isUnread = false,
}: {
	face: React.ReactNode;
	name: string;
	caption?: string;
	activity?: ShownActivity;
	isUnread?: boolean;
}) {
	const line = activity?.about ?? caption;
	return (
		<>
			<span className="relative size-10 shrink-0">
				<span className="block size-full *:size-full!">{face}</span>
				{isUnread && <UnreadDot className="absolute end-0 bottom-0 ring-2 ring-ground" />}
			</span>
			<span className="grid min-w-0 flex-1 justify-items-start">
				<span
					dir="auto"
					className={cn("max-w-full truncate font-medium", isUnread && "font-semibold")}
				>
					{name}
				</span>
				{isUnread && <span className="sr-only">{NEW_MESSAGES}</span>}
				{line && (
					<span dir="auto" className="max-w-full truncate text-caption text-ink/70">
						{line}
					</span>
				)}
			</span>
			{activity?.state && <StateIcon state={activity.state} />}
		</>
	);
}

function Places({
	desk,
	timeline,
	apps,
}: {
	desk?: DeskLink;
	timeline?: TimelineLink;
	apps?: AppsLink;
}) {
	if (!desk && !timeline && !apps) return null;
	const { count, words } = onDesk(desk ?? { pending: 0 });
	return (
		<SidebarMenu className="sticky top-0 z-10 shrink-0 bg-ground px-1 pt-1 [@media(max-height:36rem)]:static">
			{desk && (
				<Place
					name="Desk"
					status={words || "Nothing waiting"}
					icon={InboxIcon}
					open={desk.open}
					onOpen={desk.onOpen}
				>
					{count > 0 && <PendingCount count={count} className={ON_ITS_CORNER} />}
				</Place>
			)}
			{timeline && <Place name="Team timeline" icon={WorkHistoryIcon} {...timeline} />}
			{apps && (
				<Place
					name="Apps"
					status={apps.trouble}
					icon={DashboardCircleAddIcon}
					open={apps.open}
					onOpen={apps.onOpen}
				>
					{apps.trouble && (
						<>
							<span
								dir="auto"
								className="min-w-0 truncate text-caption text-danger group-data-[collapsible=icon]:hidden"
							>
								{apps.trouble}
							</span>
							<span className="absolute end-2 top-1 hidden size-2 rounded-full bg-danger group-data-[collapsible=icon]:block" />
						</>
					)}
				</Place>
			)}
		</SidebarMenu>
	);
}

const ICON_ROW =
	"h-10 touch-manipulation gap-2 rounded-xl p-0 pe-3 text-ink/70 group-data-[collapsible=icon]:h-10! group-data-[collapsible=icon]:w-12! group-data-[collapsible=icon]:p-0! max-md:h-11 [&_svg]:size-5";

function IconRowLabel({
	icon,
	label,
}: {
	icon: React.ComponentProps<typeof HugeiconsIcon>["icon"];
	label: string;
}) {
	return (
		<>
			<span className="grid w-12 shrink-0 place-items-center">
				<HugeiconsIcon icon={icon} className={cn("-translate-x-2", SLIDES_TO_THE_FACES_EDGE)} />
			</span>
			<span className="flex-1 whitespace-nowrap">{label}</span>
		</>
	);
}

function Place({
	name,
	status,
	icon,
	open,
	onOpen,
	children,
}: {
	name: string;
	status?: string;
	icon: React.ComponentProps<typeof HugeiconsIcon>["icon"];
	open: boolean;
	onOpen: () => void;
	children?: React.ReactNode;
}) {
	const { setOpenMobile } = useSidebar();
	return (
		<SidebarMenuItem>
			<SidebarMenuButton
				isActive={open}
				aria-label={status ? `${name}, ${status}` : name}
				onClick={() => {
					onOpen();
					setOpenMobile(false);
				}}
				className={ICON_ROW}
			>
				<IconRowLabel icon={icon} label={name} />
				{children}
			</SidebarMenuButton>
		</SidebarMenuItem>
	);
}

function SidebarSection({
	id,
	label,
	count = 0,
	state,
	hasUnread = false,
	startsClosed = false,
	note,
	action,
	children,
}: {
	id: string;
	label: string;
	count?: number;
	state?: BotState;
	hasUnread?: boolean;
	startsClosed?: boolean;
	note?: string;
	action?: { label: string; onClick: () => void };
	children: React.ReactNode;
}) {
	const [open, setOpen] = React.useState(() => !startsClosed && getSectionOpen(id));
	const change = (next: boolean) => {
		setOpen(next);
		document.cookie = `sidebar_${id}=${next}; path=/; max-age=31536000; samesite=lax`;
	};
	return (
		<Collapsible.Root
			open={open}
			onOpenChange={change}
			render={<SidebarGroup className="pt-4 pb-0" />}
		>
			<SidebarGroupLabel
				className="group/section relative h-6 w-full cursor-pointer touch-manipulation gap-1 px-1 after:absolute after:inset-x-0 after:-inset-y-1 group-data-[collapsible=icon]:opacity-100 group-data-[collapsible=icon]:*:not-data-on-rail:hidden hover:text-ink max-md:h-10"
				render={<Collapsible.Trigger />}
			>
				<span
					aria-hidden
					data-on-rail
					className="mx-2 mt-1 hidden w-full self-start border-t border-ink/12 group-data-[collapsible=icon]:block"
				/>
				<span data-on-rail className="group-data-[collapsible=icon]:sr-only">
					{label}
				</span>
				<HugeiconsIcon
					icon={ArrowDown01Icon}
					aria-hidden
					className="size-3.5! -rotate-90 transition-[rotate,opacity] duration-[180ms] ease-out-strong group-data-panel-open/section:rotate-0 group-data-panel-open/section:opacity-0 group-hover/section:opacity-100 group-focus-visible/section:opacity-100 motion-reduce:transition-none"
				/>
				{!open && count > 0 && (
					<span aria-hidden className="tabular-nums">
						{count}
					</span>
				)}
				{!open && state && <StateIcon state={state} />}
				{!open && hasUnread && (
					<>
						<span data-on-rail className="sr-only">
							{NEW_MESSAGES}
						</span>
						<UnreadDot
							data-on-rail
							className="group-data-[collapsible=icon]:absolute group-data-[collapsible=icon]:inset-x-0 group-data-[collapsible=icon]:-top-0.5 group-data-[collapsible=icon]:mx-auto group-data-[collapsible=icon]:ring-2 group-data-[collapsible=icon]:ring-ground"
						/>
					</>
				)}
			</SidebarGroupLabel>
			{action && (
				<SidebarGroupAction
					title={action.label}
					aria-label={action.label}
					aria-haspopup="dialog"
					className="end-1 top-3 h-8 w-10 cursor-pointer aspect-auto text-ink/70 hover:bg-transparent hover:text-ink max-md:top-4 max-md:h-10"
					onClick={() => {
						if (!open) change(true);
						action.onClick();
					}}
				>
					<HugeiconsIcon icon={Add01Icon} />
				</SidebarGroupAction>
			)}
			<Collapsible.Panel className="-mx-1 -mt-1 -mb-1 h-(--collapsible-panel-height) overflow-hidden px-1 pt-1 pb-1 transition-[height,opacity] duration-[260ms] ease-out-strong data-ending-style:h-0 data-ending-style:opacity-0 data-ending-style:duration-[180ms] data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
				{children}
				{note && (
					<p className="px-3 pt-2 text-caption whitespace-nowrap text-ink/70 group-data-[collapsible=icon]:invisible">
						{note}
					</p>
				)}
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}

function NewRow({
	label,
	icon,
	onClick,
}: {
	label: string;
	icon: React.ComponentProps<typeof HugeiconsIcon>["icon"];
	onClick: () => void;
}) {
	return (
		<SidebarMenu className="shrink-0 px-1 pt-px">
			<SidebarMenuItem>
				<SidebarMenuButton aria-haspopup="dialog" className={ICON_ROW} onClick={onClick}>
					<IconRowLabel icon={icon} label={label} />
				</SidebarMenuButton>
			</SidebarMenuItem>
		</SidebarMenu>
	);
}

const NEWEST_THREADS = 5;

function ThreadRows({ list, active, onSelect, onNew }: ThreadLinks) {
	const [isWhole, setIsWhole] = React.useState(false);
	if (list.length === 0)
		return onNew && <NewRow label="New thread" icon={BubbleChatAddIcon} onClick={onNew} />;
	const shown = isWhole
		? list
		: list.filter((thread, index) => index < NEWEST_THREADS || thread.id === active);
	return (
		<SidebarSection
			id="threads"
			label="Threads"
			count={list.length}
			action={onNew && { label: "New thread", onClick: onNew }}
		>
			<SidebarMenu>
				{shown.map((thread) => {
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
								aria-label={thread.name ? `${name}, with ${members}` : `Thread with ${members}`}
								className={FACE_ROW}
								onClick={() => onSelect(thread.id)}
							>
								<FaceRow
									face={<ThreadTile members={thread.members} />}
									name={name}
									caption={caption}
								/>
							</SidebarMenuButton>
						</SidebarMenuItem>
					);
				})}
				{(isWhole || shown.length < list.length) && (
					<SidebarMenuItem>
						<SidebarMenuButton
							aria-expanded={isWhole}
							onClick={() => setIsWhole(!isWhole)}
							className="h-8 gap-2 rounded-xl p-0 pe-3 text-caption whitespace-nowrap text-ink/70 group-data-[collapsible=icon]:invisible max-md:h-11"
						>
							<span aria-hidden className="w-12 shrink-0" />
							{isWhole ? "Show fewer" : `Show ${list.length - shown.length} more`}
						</SidebarMenuButton>
					</SidebarMenuItem>
				)}
			</SidebarMenu>
		</SidebarSection>
	);
}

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
			<ThreadTile members={thread.members} className="bot-in size-24 shrink-0" />
			<PanelName open={panelOpen} onOpenChange={onPanelOpenChange}>
				{groupThreadName(thread)}
			</PanelName>
		</>
	);
}

function PanelName({
	open,
	onOpenChange,
	children,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	children: React.ReactNode;
}) {
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<Button
						variant="outline"
						className="bot-name-in relative -mt-4 max-w-full rounded-full bg-surface px-4 font-semibold hover:bg-surface aria-expanded:border-ink/50 aria-expanded:bg-surface"
						aria-expanded={open}
						aria-controls={PANEL_ID}
						onClick={() => onOpenChange(!open)}
					/>
				}
			>
				<span className="truncate">{children}</span>
			</TooltipTrigger>
			<TooltipContent side="bottom">{open ? "Hide computer" : "Show computer"}</TooltipContent>
		</Tooltip>
	);
}

function PanelTrigger({
	open,
	onOpenChange,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<Button
						variant="ghost"
						size="icon"
						aria-label="Computer panel"
						aria-expanded={open}
						aria-controls={PANEL_ID}
						onClick={() => onOpenChange(!open)}
						className="absolute end-3 top-4 z-10 text-ink/70 hover:text-ink"
					/>
				}
			>
				<HugeiconsIcon icon={SidebarRightIcon} />
			</TooltipTrigger>
			<TooltipContent side="bottom" align="end">
				{open ? "Hide computer" : "Show computer"}
			</TooltipContent>
		</Tooltip>
	);
}

function PhoneTrigger({ desk, hasUnread }: { desk?: DeskLink; hasUnread: boolean }) {
	const { count, words } = onDesk(desk ?? { pending: 0 });
	const news = [words && `${words} on the Desk`, hasUnread && NEW_MESSAGES].filter(Boolean);
	return (
		<div className="absolute start-2 top-4 z-10 md:hidden">
			<SidebarTrigger
				aria-label={news.length > 0 ? `Toggle Sidebar · ${news.join(" · ")}` : undefined}
			/>
			{count > 0 && (
				<PendingCount count={count} className="absolute -end-1 -top-1 ring-2 ring-ground" />
			)}
			{hasUnread && (
				<UnreadDot
					className={cn(
						"pointer-events-none absolute ring-2 ring-ground",
						count > 0 ? "-end-1 -bottom-2" : "end-0 bottom-0",
					)}
				/>
			)}
		</div>
	);
}

function lengthNote(message: string, maxLength: number | undefined): string | undefined {
	if (maxLength === undefined || message.length <= maxLength) return undefined;
	return `Use ${maxLength.toLocaleString()} characters or fewer. This has ${message.length.toLocaleString()}.`;
}

type FadeLayer = { reach: number; opacity: number };

const HEADER_FADE: FadeLayer[] = [
	{ reach: 148, opacity: 0.25 },
	{ reach: 120, opacity: 0.35 },
	{ reach: 92, opacity: 0.5 },
	{ reach: 64, opacity: 0.6 },
	{ reach: 36, opacity: 0.75 },
];

const COMPOSER_FADE: FadeLayer[] = [
	{ reach: 24, opacity: 0.25 },
	{ reach: 16, opacity: 0.45 },
	{ reach: 8, opacity: 0.7 },
	{ reach: 4, opacity: 1 },
];

function ProgressiveFade({ from, layers }: { from: "top" | "bottom"; layers: FadeLayer[] }) {
	return layers.map(({ reach, opacity }) => (
		<div
			key={reach}
			aria-hidden
			className={cn("soft-edge absolute -inset-x-8", from === "top" ? "-top-8" : "-bottom-8")}
			style={from === "top" ? { height: reach + 32, opacity } : { top: -reach, opacity }}
		/>
	));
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
	onInput,
	maxLength,
}: {
	name: string;
	mode: ComposerMode;
	onSend?: (message: string) => void;
	onStop?: () => void;
	jump?: React.ReactNode;
	dock?: React.ReactNode;
	onSteer?: (message: string) => void;
	draft?: string | readonly Draft[];
	onDiscard?: (ids: string[]) => void;
	onInput?: (text: string) => void;
	maxLength?: number;
}) {
	const off = mode === "soon" || mode === "opening" || mode === "no-model" || mode === "no-bots";
	const takes = mode === "ready" || (mode === "running" && onSteer !== undefined);
	const { scrollToEnd } = useMessageScroller();
	const field = React.useRef<HTMLTextAreaElement>(null);
	const lastMode = React.useRef(mode);
	React.useLayoutEffect(() => {
		if (lastMode.current === "no-bots" && !off && document.activeElement === document.body)
			field.current?.focus();
		lastMode.current = mode;
	}, [mode, off]);
	const [typed, setTyped] = React.useState(false);
	const applied = React.useRef(new Set<string>());
	const filled = React.useRef<{ before: string; drafts: Draft[]; value: string } | null>(null);
	const [tooLong, setTooLong] = React.useState<string>();
	const errorId = React.useId();
	const pill = React.useRef<HTMLDivElement>(null);
	React.useEffect(() => {
		const input = field.current;
		if (!input) return;
		if (typeof draft === "string") {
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
		const before = was?.before ?? input.value;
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
	React.useEffect(() => {
		const input = field.current;
		if (input) setTooLong((shown) => shown && lengthNote(input.value.trim(), maxLength));
	}, [draft, maxLength]);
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
		onInput?.("");
		to(message);
		scrollToEnd({ behavior: "smooth" });
	};
	return (
		<form
			noValidate
			className="group/composer pointer-events-none relative shrink-0 px-4 pb-4"
			onSubmit={(event) => {
				event.preventDefault();
				if (takes) sendWith(onSend);
			}}
		>
			<ProgressiveFade from="bottom" layers={COMPOSER_FADE} />
			<div className="relative z-10 mx-auto w-full max-w-2xl">
				<div className="absolute inset-x-0 bottom-2 flex flex-col items-center gap-2">
					{jump}
					<div data-slot="dock" className="contents">
						{dock}
					</div>
				</div>
			</div>
			{tooLong && (
				<p
					id={errorId}
					role="alert"
					className="pointer-events-auto relative mx-auto mb-2 w-full max-w-2xl px-4 text-caption text-danger"
				>
					{tooLong}
				</p>
			)}
			<div
				ref={pill}
				className={cn(
					"pointer-events-auto relative mx-auto flex w-full max-w-2xl items-end gap-1 rounded-[26px] bg-surface p-2 ring-1 max-md:rounded-[28px] transition-shadow",
					tooLong ? "ring-danger/50" : "ring-ink/12 focus-within:ring-accent/50",
				)}
			>
				<Button
					type="button"
					variant="ghost"
					size="icon-lg"
					className="relative rounded-full max-md:size-10 max-md:after:absolute max-md:after:-inset-0.5"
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
						const text = event.currentTarget.value.trim();
						const empty = text === "";
						onInput?.(text);
						setTyped(!empty);
						if (!empty || typeof draft === "string" || !draft) return;
						const held = draft.filter(({ id }) => applied.current.has(id));
						applied.current.clear();
						filled.current = null;
						if (held.length) onDiscard?.(held.map(({ id }) => id));
					}}
					onKeyDown={(event) => {
						if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
						event.preventDefault();
						if (mode === "running" && onSteer && (event.metaKey || event.ctrlKey))
							sendWith(onSteer);
						else event.currentTarget.form?.requestSubmit();
					}}
					className="field-sizing-content max-h-40 min-h-8 flex-1 resize-none bg-transparent px-1 py-2 text-heading font-normal outline-none placeholder:text-ink/70 disabled:cursor-not-allowed md:text-body"
				/>
				<SendOrStop
					mode={mode === "running" && onSteer && typed ? "ready" : mode}
					onStop={onStop}
				/>
			</div>
		</form>
	);
}

function joined(before: string, added: string[]): string {
	if (!added.length) return before;
	const text = added.join("\n");
	return before.trim() ? `${before.trimEnd()}\n${text}` : text;
}

export function WorkspaceFailed({ retrying, onRetry }: { retrying: boolean; onRetry: () => void }) {
	return (
		<main className="grid min-h-dvh place-items-center px-4 py-8 sm:px-8">
			<div role="alert" className="flex max-w-sm flex-col items-start gap-4">
				<HugeiconsIcon icon={Alert02Icon} className="size-6 text-danger" />
				<div className="flex flex-col gap-2">
					<h1>We couldn’t open your workspace</h1>
					<p className="text-ink/70">Something went wrong on our side. Try again in a moment.</p>
				</div>
				<Button loading={retrying} onClick={onRetry}>
					Try again
				</Button>
			</div>
		</main>
	);
}
