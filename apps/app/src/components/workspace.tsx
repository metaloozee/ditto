import { Collapsible } from "@base-ui/react/collapsible";
import {
	DashboardCircleAddIcon,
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
	SidebarRightIcon,
	UnfoldMoreIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link } from "@tanstack/react-router";
import { cn } from "cn";
import * as React from "react";

import type { Account } from "#/components/account.tsx";
import { type ComputerPower, ComputerPowerControl } from "#/components/computer-power.tsx";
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

const SIDEBAR_STYLE = {
	"--sidebar-width": "16rem",
	"--sidebar-width-icon": "3.5rem",
} as React.CSSProperties;

const FACE_ROW =
	"h-14 gap-3 rounded-xl px-2 data-active:layer-lifted data-active:bg-lifted data-active:hover:bg-lifted group-data-[collapsible=icon]:size-12! group-data-[collapsible=icon]:p-1!";

const RAIL_TRAY =
	"group-data-[collapsible=icon]:-mx-1 group-data-[collapsible=icon]:w-12 group-data-[collapsible=icon]:rounded-xl group-data-[collapsible=icon]:bg-background group-data-[collapsible=icon]:shadow-edge";

export const GREETINGS = [
	"Hi, I’m Ditto, your Chief of Staff.",
	"Ask me for something, and I’ll hand it to the right bot and check the work before it comes back to you.",
	"We share one computer. It starts when there’s work to do.",
];
const GREETING_DELAYS_MS = [0, 70, 130];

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
	role: string;
	face: React.ReactNode;
}

export const teamBotOf =
	(team: readonly TeamBot[]) =>
	({ id, name }: Member): TeamBot =>
		team.find((bot) => bot.id === id) ?? {
			id,
			name,
			role: "Specialist",
			face: <DittoMark bot={name} still />,
		};

export function OwnerFace({ account, className }: { account: Account; className?: string }) {
	return (
		<Avatar className={className}>
			<AvatarFallback className="bg-linear-to-b from-(--raised-top) to-(--raised) font-medium text-foreground">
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
	cut = "bg-sidebar ring-sidebar",
}: {
	members: readonly TeamBot[];
	className?: string;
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
	power,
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
	apps,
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
	onOpenFiles?: () => void;
	panelView?: React.ReactNode;
	bots?: readonly TeamBot[];
	activeBot?: string;
	onSelectBot?: (id: string | undefined) => void;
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
	React.useLayoutEffect(() => {
		if (wasViewing.current && !viewing && document.activeElement === document.body)
			filesTile.current?.focus({ preventScroll: true });
		wasViewing.current = viewing;
	}, [viewing]);
	const panel = panelView ? (
		<div className="-mx-4 -mb-12 flex h-[70dvh] flex-col overflow-hidden pb-12 lg:m-0 lg:h-full lg:pb-0">
			{panelView}
		</div>
	) : (
		<ComputerPanel
			name={name}
			computer={workspace.computer}
			onOpenSettings={onOpenBotSettings}
			actions={panelActions}
			power={power}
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
					apps={apps}
					away={Boolean(thread || desk?.open || timeline?.open || apps?.open)}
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
							<ResizablePanel minSize={360} className="[--scrollbar-inset:0.75rem]">
								{conversation}
							</ResizablePanel>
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
	apps,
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
	apps?: AppsLink;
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
				<SidebarMenu className={RAIL_TRAY}>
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
							className={cn(FACE_ROW, "group-has-data-[sidebar=menu-action]/menu-item:pe-10")}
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
					<SidebarMenu ref={botRows} className={RAIL_TRAY}>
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
				<Places
					desk={desk}
					timeline={timeline}
					apps={apps}
					account={<AccountMenu account={account} onSignOut={onSignOut} />}
				/>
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
						showOnHover
						aria-label={label}
						onClick={toggleSidebar}
						className="top-1/2! end-0 h-14 w-8 -translate-y-1/2 aspect-auto rounded-xl text-muted-foreground transition-[opacity,color] duration-150 ease-out hover:bg-transparent hover:text-foreground"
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
	const isBar = usePlacesBar();
	const label = account.displayName || account.email;
	const names = (
		<>
			<span className="truncate font-medium">{label}</span>
			{account.displayName ? (
				<span className="truncate text-caption text-muted-foreground">{account.email}</span>
			) : null}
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
								className={cn(
									FOOTER_ROW,
									"group/account",
									isBar
										? "rounded-full hover:bg-transparent active:bg-transparent data-open:hover:bg-transparent"
										: "px-2 data-popup-open:bg-sidebar-accent",
								)}
							/>
						}
					>
						<span className={FOOTER_ICON}>
							<OwnerFace
								account={account}
								className={cn(
									"ring-2 ring-transparent transition-shadow duration-150 ease-out",
									isBar &&
										"group-hover/account:ring-sidebar-border group-data-popup-open/account:ring-foreground/60",
								)}
							/>
						</span>
						<span className={cn("grid min-w-0 flex-1 text-start leading-tight", FOOTER_LABEL)}>
							{names}
						</span>
						<HugeiconsIcon
							icon={UnfoldMoreIcon}
							className={cn("me-1 text-muted-foreground", FOOTER_LABEL)}
						/>
					</DropdownMenuTrigger>
					<DropdownMenuContent
						className="w-60"
						side={isBar ? "top" : "right"}
						align={isBar ? "start" : "end"}
						sideOffset={8}
					>
						<DropdownMenuGroup>
							<DropdownMenuLabel className="grid px-2 py-1.5 text-body leading-tight font-normal text-foreground">
								{names}
							</DropdownMenuLabel>
						</DropdownMenuGroup>
						<DropdownMenuSeparator />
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
		<MessageScrollerProvider
			autoScroll
			defaultScrollPosition="last-anchor"
			scrollPreviousItemPeek={0}
		>
			<section
				aria-label={`Conversation with ${name}`}
				className="relative flex h-full min-w-0 flex-1 flex-col"
			>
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
				<PanelTrigger open={panelOpen} onOpenChange={onPanelOpenChange} />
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

export interface DeskLink {
	pending: number;
	open: boolean;
	onOpen: () => void;
}

const requests = (count: number) => (count === 1 ? "1 request" : `${count} requests`);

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

function usePlacesBar() {
	const { open: pinned, isMobile } = useSidebar();
	return pinned || isMobile;
}

const FOOTER_MOTION =
	"duration-[180ms] ease-out-strong group-data-peeking:duration-[260ms] group-data-[state=expanded]:duration-[260ms] motion-reduce:transition-none";
const FOOTER_LABEL = cn(
	"transition-opacity group-data-[collapsible=icon]:opacity-0 group-data-[state=expanded]:opacity-0 in-data-[mobile=true]:opacity-0",
	FOOTER_MOTION,
);
const FOOTER_ROW =
	"h-10 touch-manipulation gap-3 overflow-visible rounded-xl p-0 select-none group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:p-0! max-md:h-11";
const FOOTER_ICON = "relative grid size-10 shrink-0 place-items-center max-md:size-11";
const PLACE_GAP_REM = 0.25;
const BAR_START_REM = 0.5;

function Places({
	desk,
	timeline,
	apps,
	account,
}: {
	desk?: DeskLink;
	timeline?: TimelineLink;
	apps?: AppsLink;
	account: React.ReactNode;
}) {
	const isBar = usePlacesBar();
	const { isMobile } = useSidebar();
	const size = isMobile ? 2.75 : 2.5;
	const step = size + PLACE_GAP_REM;
	const barWidth = isMobile ? 17.25 : 14.25;
	const pending = desk?.pending ?? 0;
	const waiting = pending === 0 ? "Nothing waiting" : `${requests(pending)} waiting`;
	const places: PlaceLink[] = [
		...(desk
			? [
					{
						name: "Desk",
						status: waiting,
						icon: InboxIcon,
						open: desk.open,
						onOpen: desk.onOpen,
						mark: pending > 0 && <PendingCount count={pending} className="ring-2 ring-sidebar" />,
					},
				]
			: []),
		...(timeline ? [{ ...timeline, name: "Team timeline", icon: WorkHistoryIcon }] : []),
		...(apps
			? [
					{
						name: "Apps",
						status: apps.trouble,
						icon: DashboardCircleAddIcon,
						open: apps.open,
						onOpen: apps.onOpen,
						mark: apps.trouble && (
							<span className="m-1 block size-2.5 rounded-full bg-destructive ring-2 ring-sidebar" />
						),
					},
				]
			: []),
	];
	const width = isBar ? `${size}rem` : "100%";
	return (
		<div
			className={cn("relative transition-[height]", FOOTER_MOTION)}
			style={{ height: `${isBar ? size : size + step * places.length}rem` }}
		>
			<div
				className={cn("absolute bottom-0 left-0 transition-[transform,width]", FOOTER_MOTION)}
				style={{ width, transform: `translateX(${isBar ? BAR_START_REM : 0}rem)` }}
			>
				{account}
			</div>
			<SidebarMenu>
				{places.map((place, index) => {
					const fromEnd = places.length - index;
					const x = isBar ? barWidth - fromEnd * step + PLACE_GAP_REM : 0;
					const y = isBar ? 0 : -fromEnd * step;
					return (
						<SidebarMenuItem
							key={place.name}
							className={cn("absolute bottom-0 left-0 transition-[transform,width]", FOOTER_MOTION)}
							style={{ width, transform: `translate(${x}rem, ${y}rem)` }}
						>
							<Place {...place} />
						</SidebarMenuItem>
					);
				})}
			</SidebarMenu>
		</div>
	);
}

interface PlaceLink {
	name: string;
	status?: string;
	icon: React.ComponentProps<typeof HugeiconsIcon>["icon"];
	open: boolean;
	onOpen: () => void;
	mark?: React.ReactNode;
}

function Place({ name, status, icon, open, onOpen, mark }: PlaceLink) {
	const { setOpenMobile } = useSidebar();
	const isBar = usePlacesBar();
	return (
		<>
			<Tooltip>
				<TooltipTrigger
					render={
						<SidebarMenuButton
							isActive={open}
							aria-label={status ? `${name}, ${status}` : name}
							onClick={() => {
								onOpen();
								setOpenMobile(false);
							}}
							className={cn(
								FOOTER_ROW,
								"text-muted-foreground transition-[width,height,padding,background-color,color,scale] active:scale-[0.97] data-active:layer-lifted data-active:bg-lifted data-active:hover:bg-lifted [&_svg]:size-5",
								!isBar && "px-2",
							)}
						/>
					}
				>
					<span className={FOOTER_ICON}>
						<HugeiconsIcon icon={icon} />
						{mark && (
							<span aria-hidden className="absolute start-6 -top-1">
								{mark}
							</span>
						)}
					</span>
					<span className={cn("min-w-0 font-medium", FOOTER_LABEL)}>{name}</span>
				</TooltipTrigger>
				<TooltipContent side={isBar ? "top" : "right"}>
					{status ? `${name} · ${status}` : name}
				</TooltipContent>
			</Tooltip>
		</>
	);
}

function SidebarSection({
	id,
	label,
	action,
	children,
}: {
	id: string;
	label: string;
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
					className="end-3 top-3 w-6 cursor-pointer text-muted-foreground hover:bg-transparent hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50"
					onClick={() => {
						if (action.why) return;
						if (!open) change(true);
						action.onClick();
					}}
				>
					<HugeiconsIcon icon={Add01Icon} />
				</SidebarGroupAction>
			)}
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

function ThreadRows({ list, active, onSelect, onNew }: ThreadLinks) {
	return (
		<SidebarSection
			id="threads"
			label="Threads"
			action={onNew && { label: "New thread", onClick: onNew }}
		>
			<SidebarMenu className={RAIL_TRAY}>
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
						className="absolute end-3 top-3 z-10 text-muted-foreground hover:text-foreground"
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
	jump?: React.ReactNode;
	dock?: React.ReactNode;
	onSteer?: (message: string) => void;
	draft?: string | readonly Draft[];
	onDiscard?: (ids: string[]) => void;
	maxLength?: number;
}) {
	const off = mode === "soon" || mode === "opening" || mode === "no-model" || mode === "no-bots";
	const takes = mode === "ready" || (mode === "running" && onSteer !== undefined);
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
					className="field-sizing-content max-h-40 min-h-8 flex-1 resize-none bg-transparent px-1 py-1.5 text-base outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed md:text-sm"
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

const CONTROLS = [
	{ label: "Terminal", icon: ComputerTerminal01Icon },
	{ label: "Files", icon: Folder01Icon },
	{ label: "Changes", icon: GitCompareIcon },
] as const;

function ComputerPanel({
	name,
	computer,
	onOpenSettings,
	actions,
	power,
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
	power?: ComputerPower;
	screen?: React.ReactNode;
}) {
	const running = computer === "running";
	return (
		<div className="flex flex-col gap-4">
			<div className="flex min-h-8 items-center gap-1">
				<ComputerPowerControl running={running} power={power} />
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
				<div className="rounded-[1.25rem] bg-linear-to-b from-muted to-card p-1.5 ring-1 ring-foreground/10">
					<div className="grid aspect-video place-items-center overflow-hidden rounded-xl bg-sidebar bg-[radial-gradient(circle,var(--color-border)_1px,transparent_1px)] bg-size-[14px_14px] text-muted-foreground [box-shadow:var(--screen-inset)]">
						<div className="flex flex-col items-center gap-2 px-6 text-center">
							<span className="grid size-10 place-items-center rounded-full bg-card ring-1 ring-foreground/10">
								<HugeiconsIcon icon={ComputerIcon} className="size-5" />
							</span>
							<p className="text-caption text-pretty">
								{power?.moving === "starting"
									? "It’s starting and bringing your files back."
									: running
										? "The computer is on."
										: "It’s off. It starts when a bot needs it."}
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

export function WorkspacePending() {
	return (
		<div className="flex h-dvh bg-sidebar md:p-2" aria-busy="true">
			<span className="sr-only" role="status">
				Opening your workspace
			</span>
			<div className="hidden w-64 flex-col justify-between gap-2 p-2 md:flex">
				<div className="flex items-center gap-3 p-2">
					<Skeleton className="size-10 rounded-xl" />
					<div className="flex flex-1 flex-col gap-1.5">
						<Skeleton className="h-3.5 w-16" />
						<Skeleton className="h-3 w-24" />
					</div>
				</div>
				<Skeleton className="m-1 size-8 rounded-full" />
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
