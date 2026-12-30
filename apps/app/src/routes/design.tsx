import {
	Cancel01Icon,
	Add01Icon,
	BubbleChatIcon,
	Delete02Icon,
	Folder01Icon,
	GitBranchIcon,
	MoreHorizontalIcon,
	PlayIcon,
	Robot01Icon,
	Search01Icon,
	Settings01Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Arc, Blocks, Classic, LinearDots, Pulse, Ring } from "loading-dev";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";

import type { TurnPublication } from "#/bot-rpc.ts";
import { DittoMark } from "#/components/ditto-mark.tsx";
import { PublishedFiles } from "#/components/published-files.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button, buttonVariants } from "#/components/ui/button.tsx";
import {
	Card,
	CardAction,
	CardContent,
	CardDescription,
	CardFooter,
	CardHeader,
	CardPanel,
	CardTitle,
} from "#/components/ui/card.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import {
	Conversation,
	ConversationBubble,
	ConversationContent,
} from "#/components/ui/conversation.tsx";
import { CopyButton } from "#/components/ui/copy-button.tsx";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	DialogTrigger,
} from "#/components/ui/dialog.tsx";
import { Drawer, DrawerClose, DrawerContent, DrawerTitle } from "#/components/ui/drawer.tsx";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuShortcut,
	DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Label } from "#/components/ui/label.tsx";
import { RadioGroup, RadioGroupItem } from "#/components/ui/radio-group.tsx";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "#/components/ui/select.tsx";
import { Separator } from "#/components/ui/separator.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "#/components/ui/tabs.tsx";
import { Textarea } from "#/components/ui/textarea.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { TooltipProvider } from "#/components/ui/tooltip.tsx";

export const Route = createFileRoute("/design")({
	head: () => ({ meta: [{ title: "Design system · Ditto" }] }),
	component: DesignSystem,
});

const swatches = [
	["ground", "bg-ground"],
	["surface", "bg-surface"],
	["ink", "bg-ink"],
	["accent", "bg-accent"],
	["danger", "bg-danger"],
] as const;

const steps = [
	["ink/70", "bg-ink/70"],
	["ink/50", "bg-ink/50"],
	["ink/12", "bg-ink/12"],
	["ink/6", "bg-ink/6"],
] as const;

const spacing = [
	["4", "w-1"],
	["8", "w-2"],
	["12", "w-3"],
	["16", "w-4"],
	["24", "w-6"],
	["32", "w-8"],
	["48", "w-12"],
] as const;

const typeScale = [
	["title", "text-title", "Session history"],
	["heading", "text-heading", "Recent runs"],
	["body", "text-body", "The agent rebuilt the worker and every test passed."],
	["caption", "text-caption text-ink/70", "Updated 2 minutes ago"],
] as const;

const sessions = [
	{ title: "Fix flaky upload test on CI", meta: "ditto/web · merged 1h ago" },
	{ title: "Upgrade Vite+ to 1.7", meta: "ditto/web · merged yesterday" },
	{ title: "Add rate limiting to sign-in", meta: "ditto/api · 2 tests failing" },
];

const loaders = [
	{ name: "Ring", Loader: Ring },
	{ name: "Arc", Loader: Arc },
	{ name: "Classic", Loader: Classic },
	{ name: "Linear dots", Loader: LinearDots },
	{ name: "Pulse", Loader: Pulse },
	{ name: "Blocks", Loader: Blocks },
];

const models = [
	{ label: "Fable 5.2", value: "fable" },
	{ label: "Opus 5.5", value: "opus" },
	{ label: "Sonnet 5.5", value: "sonnet" },
];

const toastDemos = [
	{
		name: "Message",
		use: "A quiet confirmation that needs no mark.",
		fire: () => toast({ id: "demo-message", message: "Branch name copied" }),
	},
	{
		name: "Success",
		use: "An action finished. Add a description only when there is more to say.",
		fire: () =>
			toast({
				id: "demo-success",
				state: "success",
				message: "Preview deployed",
				description: "ditto-web-42 is live on the preview stage.",
			}),
	},
	{
		name: "Error",
		use: "An action failed and nothing on screen shows it. Announced as an alert.",
		fire: () =>
			toast({
				id: "demo-push",
				state: "error",
				message: "Couldn’t push to origin",
				description: "The remote rejected the branch. Pull, then try again.",
				action: {
					label: "Retry",
					run: () => toast({ id: "demo-push", state: "success", message: "Pushed to origin" }),
				},
			}),
	},
	{
		name: "Info",
		use: "Neutral news, such as a redirect explaining where the user landed.",
		fire: () =>
			toast({
				id: "demo-info",
				state: "info",
				message: "Agent paused",
				description: "It will resume when you reply in the session.",
			}),
	},
	{
		name: "Pending, then resolved",
		use: "Work the user waits on. Reuse the id so the same toast resolves in place.",
		fire: () => {
			toast({ id: "demo-deploy", state: "pending", message: "Deploying preview…" });
			setTimeout(
				() => toast({ id: "demo-deploy", state: "success", message: "Preview deployed" }),
				1800,
			);
		},
	},
	{
		name: "Action",
		use: "One short follow-up, such as Undo. It stays 6s instead of 2.4s.",
		fire: () =>
			toast({
				id: "demo-archive",
				message: "Session archived",
				action: {
					label: "Undo",
					run: () => toast({ id: "demo-archive", state: "success", message: "Session restored" }),
				},
			}),
	},
] satisfies { name: string; use: string; fire: () => void }[];

const toastUsage = `import { toast } from "#/components/ui/toast.tsx";

toast("Branch name copied");
toast({ state: "success", message: "Preview deployed", description: "…" });
toast({ state: "error", message: "Couldn’t push", action: { label: "Retry", run: retry } });

// Pending resolves in place when the id is reused.
toast({ id: "deploy", state: "pending", message: "Deploying preview…" });
toast({ id: "deploy", state: "success", message: "Preview deployed" });`;

function DesignSystem() {
	return (
		<TooltipProvider>
			<main className="mx-auto flex max-w-4xl flex-col gap-12 px-4 py-12 sm:px-8">
				<header className="flex flex-col gap-2">
					<h1>Design system</h1>
					<p className="max-w-prose text-ink/70">
						Five colours, four type roles and seven spacing steps, built on shadcn with Base UI and
						HugeIcons. The written spec is at /design.md. Change your OS appearance to see the other
						mode.
					</p>
				</header>

				<Section title="Brand">
					<div className="flex flex-wrap items-center gap-6">
						<DittoMark className="size-32" />
						<p className="max-w-xs text-ink/70">
							The eyes follow your pointer. Click the mark to change its mood.
						</p>
					</div>
				</Section>

				<Section title="Color">
					<div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
						{swatches.map(([name, className]) => (
							<div key={name} className="flex flex-col gap-2">
								<div className={`h-12 rounded-md ring-1 ring-ink/12 ${className}`} />
								<code className="text-caption text-ink/70">{name}</code>
							</div>
						))}
					</div>
					<div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
						{steps.map(([name, className]) => (
							<div key={name} className="flex flex-col gap-2">
								<div className={`h-12 rounded-md ring-1 ring-ink/12 ${className}`} />
								<code className="text-caption text-ink/70">{name}</code>
							</div>
						))}
					</div>
				</Section>

				<Section title="Spacing">
					<div className="flex flex-wrap items-end gap-4">
						{spacing.map(([name, className]) => (
							<div key={name} className="flex flex-col gap-2">
								<div className={`h-12 bg-ink ${className}`} />
								<code className="text-caption text-ink/70">{name}</code>
							</div>
						))}
					</div>
				</Section>

				<Section title="Type">
					<div className="flex flex-col gap-4">
						{typeScale.map(([name, className, sample]) => (
							<div key={name} className="grid gap-1 sm:grid-cols-[6rem_1fr] sm:items-baseline">
								<code className="text-caption text-ink/70">{name}</code>
								<p className={className}>{sample}</p>
							</div>
						))}
						<div className="grid gap-1 sm:grid-cols-[6rem_1fr] sm:items-baseline">
							<code className="text-caption text-ink/70">mono</code>
							<code className="text-body">pnpm vp run @ditto/app#build</code>
						</div>
					</div>
				</Section>

				<Section title="Buttons">
					<div className="flex flex-wrap items-center gap-2">
						<Button>
							<HugeiconsIcon icon={PlayIcon} data-icon="inline-start" />
							Run agent
						</Button>
						<Button variant="secondary">Secondary</Button>
						<Button variant="outline">Outline</Button>
						<Button variant="ghost">Ghost</Button>
						<Button variant="destructive">
							<HugeiconsIcon icon={Delete02Icon} data-icon="inline-start" />
							Delete
						</Button>
						<Button variant="link">View logs</Button>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<CopyButton value="pnpm vp run @ditto/app#build" />
						<CopyButton value="pnpm vp run @ditto/app#build" label="Copy command" />
						<span className="text-caption text-ink/70">
							Click to copy. The icon morphs to a check, and the label morphs with torph.
						</span>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<Button size="xs">Extra small</Button>
						<Button size="sm">Small</Button>
						<Button>Default</Button>
						<Button size="lg">Large</Button>
						<Button disabled>Disabled</Button>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<Badge>Running</Badge>
						<Badge variant="secondary">Queued</Badge>
						<Badge variant="outline">Draft</Badge>
						<Badge variant="destructive">Failed</Badge>
					</div>
				</Section>

				<Section title="Loading">
					<div className="flex flex-wrap items-center gap-2">
						<DeployButton />
						<Button variant="secondary" loading>
							Saving
						</Button>
						<Button variant="outline" loading>
							Refreshing
						</Button>
					</div>
					<Card>
						<div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
							{loaders.map(({ name, Loader }) => (
								<CardPanel key={name} className="items-center gap-3 py-4">
									<Loader size={20} color="currentColor" />
									<span className="text-caption text-ink/70">{name}</span>
								</CardPanel>
							))}
						</div>
					</Card>
				</Section>

				<Section title="Toasts">
					<p className="max-w-prose text-ink/70">
						The result of an action or a redirect, at the bottom-end corner. Hover, focus or hold
						the stack to fan it out and pause it; drag a toast away to dismiss it.
					</p>
					<Card>
						<div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
							{toastDemos.map(({ name, use, fire }) => (
								<CardPanel key={name}>
									<CardHeader>
										<CardTitle>{name}</CardTitle>
										<CardDescription>{use}</CardDescription>
									</CardHeader>
									<CardContent className="mt-auto">
										<Button variant="outline" size="sm" onClick={fire}>
											Show
										</Button>
									</CardContent>
								</CardPanel>
							))}
						</div>
					</Card>
					<pre className="overflow-x-auto rounded-lg border bg-surface p-4 text-caption text-ink/70">
						{toastUsage}
					</pre>
				</Section>

				<Section title="Forms">
					<div className="grid gap-4 sm:grid-cols-2">
						<div className="flex flex-col gap-2">
							<Label htmlFor="ds-search">Search</Label>
							<div className="relative">
								<HugeiconsIcon
									icon={Search01Icon}
									className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-ink/70"
								/>
								<Input id="ds-search" placeholder="worker.ts" className="pl-6" />
							</div>
						</div>
						<div className="flex flex-col gap-2">
							<Label htmlFor="ds-invalid">Branch name</Label>
							<Input id="ds-invalid" defaultValue="feat/ui" aria-invalid />
							<p className="text-caption text-danger">That branch already exists.</p>
						</div>
						<div className="flex flex-col gap-2">
							<Label>Model</Label>
							<Select items={models} defaultValue="opus">
								<SelectTrigger className="w-full">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{models.map((model) => (
										<SelectItem key={model.value} value={model.value}>
											{model.label}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</div>
						<div className="flex flex-col gap-2">
							<Label htmlFor="ds-prompt">Prompt</Label>
							<Textarea id="ds-prompt" placeholder="Add a health check route to the worker" />
						</div>
						<div className="flex items-center gap-2">
							<Checkbox id="ds-tests" defaultChecked />
							<Label htmlFor="ds-tests">Run tests after each change</Label>
						</div>
						<div className="flex items-center gap-2">
							<Switch id="ds-sandbox" defaultChecked />
							<Label htmlFor="ds-sandbox">Network access in sandbox</Label>
						</div>
						<RadioGroup defaultValue="review" aria-label="When a run finishes" className="gap-2">
							<div className="flex items-center gap-2">
								<RadioGroupItem id="ds-review" value="review" />
								<Label htmlFor="ds-review">Ask me to review</Label>
							</div>
							<div className="flex items-center gap-2">
								<RadioGroupItem id="ds-merge" value="merge" />
								<Label htmlFor="ds-merge">Merge when checks pass</Label>
							</div>
						</RadioGroup>
						<FloatingSheetDemo />
					</div>
				</Section>

				<Section title="Cards">
					<p className="max-w-prose text-ink/70">
						A card is a shell holding one or more panels. Compose panels in a column, a row, or a
						list; the footer is its own panel.
					</p>
					<div className="grid gap-4 md:grid-cols-2">
						<Card>
							<CardPanel className="min-h-48 justify-between">
								<CardHeader>
									<CardTitle>ditto/web</CardTitle>
									<CardDescription>2 agents running on main</CardDescription>
									<CardAction>
										<DropdownMenu>
											<DropdownMenuTrigger
												render={
													<Button variant="ghost" size="icon-sm" aria-label="Project actions" />
												}
											>
												<HugeiconsIcon icon={MoreHorizontalIcon} />
											</DropdownMenuTrigger>
											<DropdownMenuContent align="end" className="w-44">
												<DropdownMenuItem>
													<HugeiconsIcon icon={Add01Icon} />
													New session
													<DropdownMenuShortcut>⌘N</DropdownMenuShortcut>
												</DropdownMenuItem>
												<DropdownMenuItem>
													<HugeiconsIcon icon={GitBranchIcon} />
													Switch branch
												</DropdownMenuItem>
												<DropdownMenuItem>
													<HugeiconsIcon icon={Settings01Icon} />
													Settings
												</DropdownMenuItem>
												<DropdownMenuSeparator />
												<DropdownMenuItem variant="destructive">
													<HugeiconsIcon icon={Delete02Icon} />
													Delete project
												</DropdownMenuItem>
											</DropdownMenuContent>
										</DropdownMenu>
									</CardAction>
								</CardHeader>
								<CardContent className="flex flex-col gap-1">
									<Row icon={Folder01Icon} label="src/worker.ts" meta="2m ago" />
									<Row icon={Robot01Icon} label="Add health check" meta="Running" />
								</CardContent>
							</CardPanel>
							<CardFooter>
								<Dialog>
									<DialogTrigger render={<Button variant="outline" size="sm" />}>
										Stop agents
									</DialogTrigger>
									<DialogContent>
										<DialogHeader>
											<DialogTitle>Stop 2 agents?</DialogTitle>
											<DialogDescription>
												Uncommitted changes in their sandboxes are kept, but the runs end now.
											</DialogDescription>
										</DialogHeader>
										<DialogFooter showCloseButton>
											<Button variant="destructive">Stop agents</Button>
										</DialogFooter>
									</DialogContent>
								</Dialog>
							</CardFooter>
						</Card>

						<Card>
							<div className="grid flex-1 grid-cols-2 gap-2">
								<CardPanel className="min-h-48 items-center justify-center gap-3 px-4 text-center">
									<span className="flex size-10 items-center justify-center rounded-full bg-ink/6">
										<HugeiconsIcon icon={Robot01Icon} className="size-5" />
									</span>
									<span className="text-caption text-ink/70">Sandbox agent</span>
								</CardPanel>
								<CardPanel className="min-h-48 items-center justify-center gap-3 px-4 text-center">
									<span className="flex size-10 items-center justify-center rounded-lg bg-ink/6">
										<HugeiconsIcon icon={GitBranchIcon} className="size-5" />
									</span>
									<span className="text-caption text-ink/70">Own branch</span>
								</CardPanel>
							</div>
							<CardFooter>
								<Button variant="secondary" size="sm">
									Start a session
								</Button>
							</CardFooter>
						</Card>

						<Card>
							{sessions.map((session) => (
								<CardPanel key={session.title} className="flex-row items-center gap-3 px-4">
									<span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-ink/6">
										<HugeiconsIcon icon={BubbleChatIcon} className="size-4" />
									</span>
									<div className="flex min-w-0 flex-col">
										<span className="truncate font-medium">{session.title}</span>
										<span className="truncate text-caption text-ink/70">{session.meta}</span>
									</div>
								</CardPanel>
							))}
						</Card>

						<Card>
							<Tabs
								defaultValue="diff"
								orientation="vertical"
								className="grid flex-1 grid-cols-[7rem_minmax(0,1fr)] gap-2"
							>
								<CardPanel className="px-2 py-2">
									<TabsList variant="line" className="w-full items-stretch">
										<TabsTrigger value="diff">Diff</TabsTrigger>
										<TabsTrigger value="logs">Logs</TabsTrigger>
										<TabsTrigger value="files">Files</TabsTrigger>
									</TabsList>
								</CardPanel>
								<CardPanel className="min-h-48 px-(--card-spacing)">
									<TabsContent value="diff">
										<pre className="text-caption break-words whitespace-pre-wrap">
											{"+ app.get('/health', () => ok())\n- // TODO: health check"}
										</pre>
									</TabsContent>
									<TabsContent value="logs">
										<pre className="text-caption break-words whitespace-pre-wrap">
											{"✓ 1 test passed\n✓ built in 240ms"}
										</pre>
									</TabsContent>
									<TabsContent value="files" className="text-ink/70">
										2 files changed
									</TabsContent>
								</CardPanel>
							</Tabs>
						</Card>
					</div>
				</Section>

				<Section title="Conversation">
					<Conversation className="max-w-md">
						<ConversationBubble className="message-in">
							<ConversationContent>
								The preview is up. Want me to run the tests too?
							</ConversationContent>
						</ConversationBubble>
						<ConversationBubble
							className="message-in"
							style={{ "--enter-delay": "70ms" } as CSSProperties}
						>
							<ConversationContent>It took 41 seconds.</ConversationContent>
						</ConversationBubble>
						<ConversationBubble
							variant="sent"
							className="message-in"
							style={{ "--enter-delay": "130ms" } as CSSProperties}
						>
							<ConversationContent>Yes, all of them.</ConversationContent>
						</ConversationBubble>
					</Conversation>
					<h3 className="text-caption text-ink/70">Published files</h3>
					<Conversation className="max-w-md">
						<ConversationBubble>
							<ConversationContent>Here’s the report.</ConversationContent>
						</ConversationBubble>
						<PublishedFiles files={[PUBLISHED[0]!]} />
						<ConversationBubble className="mt-3">
							<ConversationContent>Both exports are ready.</ConversationContent>
						</ConversationBubble>
						<PublishedFiles files={PUBLISHED.slice(1, 4)} />
						<ConversationBubble className="mt-3">
							<ConversationContent>And the full notes.</ConversationContent>
						</ConversationBubble>
						<PublishedFiles files={PUBLISHED.slice(4)} />
					</Conversation>
					<Link
						to="/design/workspace"
						search={{ state: "opened" }}
						className={buttonVariants({ variant: "outline", className: "self-start" })}
					>
						Workspace screens
					</Link>
					<Link
						to="/design/site-request"
						search={{ state: "waiting" }}
						className={buttonVariants({ variant: "outline", className: "self-start" })}
					>
						Site request prototype
					</Link>
					<Link
						to="/design/approval-request"
						search={{ state: "waiting" }}
						className={buttonVariants({ variant: "outline", className: "self-start" })}
					>
						Approval request prototype
					</Link>
					<Link
						to="/design/tasks"
						search={{ state: "live" }}
						className={buttonVariants({ variant: "outline", className: "self-start" })}
					>
						Delegated tasks prototype
					</Link>
					<Link
						to="/design/schedules"
						search={{ state: "run" }}
						className={buttonVariants({ variant: "outline", className: "self-start" })}
					>
						Schedules prototype
					</Link>
					<Link
						to="/design/work-threads"
						search={{ state: "working" }}
						className={buttonVariants({ variant: "outline", className: "self-start" })}
					>
						Work threads prototype
					</Link>
					<Link
						to="/design/models"
						search={{ state: "connections" }}
						className={buttonVariants({ variant: "outline", className: "self-start" })}
					>
						Model access prototype
					</Link>
					<Link
						to="/design/conversation"
						search={{ state: "returning" }}
						className={buttonVariants({ variant: "outline", className: "self-start" })}
					>
						Conversation history prototype
					</Link>
					<Link
						to="/design/desk"
						search={{ state: "desk" }}
						className={buttonVariants({ variant: "outline", className: "self-start" })}
					>
						Steering and the Desk prototype
					</Link>
					<Link
						to="/design/apps"
						search={{ state: "browse" }}
						className={buttonVariants({ variant: "outline", className: "self-start" })}
					>
						App connections prototype
					</Link>
					<Link
						to="/design/private-repositories"
						search={{ state: "new" }}
						className={buttonVariants({ variant: "outline", className: "self-start" })}
					>
						Private repositories prototype
					</Link>
					<Link
						to="/design/team"
						search={{ state: "thread" }}
						className={buttonVariants({ variant: "outline", className: "self-start" })}
					>
						Group threads and team timeline prototype
					</Link>
					<Link
						to="/design/screens"
						search={{ state: "thread" }}
						className={buttonVariants({ variant: "outline", className: "self-start" })}
					>
						Screens prototype
					</Link>
					<Link
						to="/design/deletion"
						search={{ state: "settings" }}
						className={buttonVariants({ variant: "outline", className: "self-start" })}
					>
						Deleting a specialist prototype
					</Link>
					<Link
						to="/design/files"
						search={{ state: "many" }}
						className={buttonVariants({ variant: "outline", className: "self-start" })}
					>
						Published files prototype
					</Link>
				</Section>

				<Separator />
			</main>
		</TooltipProvider>
	);
}

function FloatingSheetDemo() {
	const [open, setOpen] = useState(false);
	return (
		<div className="flex items-center">
			<Button variant="outline" onClick={() => setOpen(true)}>
				Open floating sheet
			</Button>
			<Drawer open={open} onOpenChange={setOpen} swipeDirection="right">
				<DrawerContent side="end">
					<div className="flex items-center justify-between gap-3 p-4">
						<DrawerTitle className="font-semibold">Sheet</DrawerTitle>
						<DrawerClose
							render={<Button variant="ghost" size="icon" className="-me-1 text-ink/70" />}
							aria-label="Close"
						>
							<HugeiconsIcon icon={Cancel01Icon} />
						</DrawerClose>
					</div>
					<p className="p-4 text-pretty text-ink/70">
						Settings that will grow live here, in sections that scroll.
					</p>
				</DrawerContent>
			</Drawer>
		</div>
	);
}

function DeployButton() {
	const [loading, setLoading] = useState(false);
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
	useEffect(() => () => clearTimeout(timer.current), []);
	return (
		<Button
			loading={loading}
			onClick={() => {
				setLoading(true);
				timer.current = setTimeout(() => setLoading(false), 2000);
			}}
		>
			<HugeiconsIcon icon={PlayIcon} data-icon="inline-start" />
			Deploy preview
		</Button>
	);
}

const PUBLISHED: TurnPublication[] = [
	{ name: "Acme Q3 open deals.pdf", bytes: 12_400, link: "#acme" },
	{ name: "deals.csv", bytes: 3_180, link: "#deals" },
	{ name: "pipeline.json", bytes: 48_900, link: "#pipeline" },
	{ name: "chart.png", bytes: 4_400_000, link: "#chart" },
	{
		name: "Acme Q3 open deals with every contact, stage and close date, sorted by owner.md",
		bytes: 912,
		link: "#notes",
	},
];

function Section({ title, children }: { title: string; children: ReactNode }) {
	return (
		<section className="flex flex-col gap-4">
			<h2>{title}</h2>
			{children}
		</section>
	);
}

function Row({ icon, label, meta }: { icon: typeof Folder01Icon; label: string; meta: string }) {
	return (
		<div className="flex items-center gap-2 rounded-md px-2 py-1 hover:bg-ink/6">
			<HugeiconsIcon icon={icon} className="size-3.5 text-ink/70" />
			<span className="flex-1 truncate font-mono text-caption">{label}</span>
			<span className="text-caption text-ink/70">{meta}</span>
		</div>
	);
}
