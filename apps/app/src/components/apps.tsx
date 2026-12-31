import {
	Alert02Icon,
	ArrowDown01Icon,
	Cancel01Icon,
	Key01Icon,
	LinkSquare02Icon,
	Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { defaultRangeExtractor, useVirtualizer } from "@tanstack/react-virtual";
import {
	type ComponentProps,
	memo,
	type ReactNode,
	useCallback,
	useMemo,
	useRef,
	useState,
} from "react";

import { AppTile, SearchField } from "#/components/app-tile.tsx";
import {
	AccountLine,
	connectedOn,
	refused,
	repositories,
	Repositories,
} from "#/components/bot-apps.tsx";
import { AccountMenu, BotsStep, NameStep } from "#/components/connected-app.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import { TaskSheet } from "#/components/model-access.tsx";
import { Button, buttonVariants } from "#/components/ui/button.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { toast } from "#/components/ui/toast.tsx";
import type { TeamBot } from "#/components/workspace.tsx";
import {
	type App,
	type AppConnection,
	type Catalogue,
	type ConnectProblem,
	type AppRule,
	type Disconnected,
	matchingApps,
	type CodeProblem,
	type PrivateCode,
	type RepositoryChoice,
	type UnrevokedApp,
	type WhyUnrevoked,
} from "#/lib/apps.ts";
import { cn } from "#/lib/cn.ts";

const PRESS =
	"cursor-pointer touch-manipulation outline-none select-none [-webkit-tap-highlight-color:transparent] focus-visible:ring-3 focus-visible:ring-accent/50";

const listed = (names: readonly string[]) =>
	names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

export interface AppsHandlers {
	onConnect: (app: string) => Promise<string | undefined>;
	onReconnect: (connection: string) => Promise<string | undefined>;
	onDisconnect: (connection: string) => Promise<Disconnected | { refused: string }>;
	onName: (connection: string, name: string) => Promise<string | undefined>;
	onSwitch: (connection: string, bot: string, on: boolean) => Promise<string | undefined>;
	onRepository: (
		connection: string,
		bots: readonly string[],
		repository: string,
		on: boolean,
	) => Promise<string | undefined>;
	onReadRepositories: (connection: string, bots: readonly string[]) => Promise<void>;
	onRemoveRule: (connection: string, rule: string) => Promise<string | undefined>;
	onSeenUnrevoked: (connection: string, why: WhyUnrevoked) => Promise<string | undefined>;
	onReload: () => void;
}

export interface PrivateCodeChoice {
	access: PrivateCode;
	onChoose: () => Promise<string | undefined>;
}

type RepositoriesOf = (connection: string, bot: string) => RepositoryChoice;

export function AppsPage({
	team,
	catalogue,
	connections,
	privateCode,
	unrevoked = [],
	opened,
	problem,
	justConnected,
	repositoriesOf,
	...handlers
}: {
	team: readonly TeamBot[];
	catalogue: Catalogue;
	connections: readonly AppConnection[];
	privateCode?: PrivateCodeChoice;
	unrevoked?: readonly UnrevokedApp[];
	opened?: App;
	problem?: ConnectProblem;
	justConnected?: string;
	repositoriesOf: RepositoriesOf;
} & AppsHandlers) {
	const [query, setQuery] = useState("");
	const [kind, setKind] = useState<string>();
	const [open, setOpen] = useState(opened);
	const [shown, setShown] = useState(opened);
	const [failed, setFailed] = useState(problem);
	const [visit, setVisit] = useState(0);
	const [managing, setManaging] = useState(
		connections.some(({ app }) => app.id === opened?.id) && !problem,
	);
	const accountsOf = (app: App) => connections.filter((each) => each.app.id === app.id);
	const choose = (app: App) => {
		setOpen(app);
		setShown(app);
		setFailed(undefined);
		setVisit((was) => was + 1);
		setManaging(accountsOf(app).length > 0);
	};
	const close = () => setOpen(undefined);
	const codeOfShown = shown?.id === "github" ? privateCode : undefined;
	const apps = catalogue.state === "ready" ? catalogue.apps : [];
	const connected = [...new Map(connections.map(({ app }) => [app.id, app])).values()];
	const isWithdrawn =
		catalogue.state === "off" ||
		(catalogue.state === "ready" && !apps.some(({ id }) => id === shown?.id));
	const browsing = !query.trim() && !kind;
	const isConnected = (app: App) => accountsOf(app).length > 0;
	const kinds = [...new Set(apps.map((app) => app.kind))].map((name) => ({
		name,
		apps: apps.filter((app) => app.kind === name),
	}));
	const found = matchingApps(apps, query).filter((app) => !kind || app.kind === kind);
	const groups = (
		browsing
			? [
					{ title: "Connected", apps: connected, isConnected: true },
					...kinds.map(({ name, apps: all }) => ({
						title: name,
						apps: all.filter((app) => !isConnected(app)),
					})),
				]
			: [{ title: kind ?? "Results", apps: found }]
	).filter((group: AppGroup) => group.apps.length > 0);
	const list = useRef<HTMLDivElement>(null);
	const narrow = (change: () => void) => {
		change();
		list.current?.scrollTo({ top: 0 });
	};

	return (
		<div className="@container h-full">
			<div className="flex h-full flex-col @3xl:flex-row">
				<div className="flex shrink-0 flex-col gap-3 @3xl:w-64 md:pt-8">
					<div>
						<h2 className="px-4 text-title">Apps</h2>
						<p className="px-4 pt-1 text-caption text-pretty text-ink/70">
							Bots ask you before they change anything in an app.
						</p>
					</div>
					{catalogue.state === "ready" && (
						<>
							<SearchField
								label="Search apps"
								value={query}
								onChange={(next) => narrow(() => setQuery(next))}
								className="mx-4 @3xl:mx-2"
							/>
							<Kinds
								kinds={kinds.map(({ name, apps: all }) => ({ name, count: all.length }))}
								total={apps.length}
								chosen={kind}
								onChoose={(next) => narrow(() => setKind(next))}
							/>
						</>
					)}
				</div>
				<AppList
					scroller={list}
					groups={groups}
					intro={
						unrevoked.length > 0 && (
							<div className="px-2 pt-4 pb-1">
								<Unrevoked apps={unrevoked} onSeen={handlers.onSeenUnrevoked} />
							</div>
						)
					}
					connections={connections}
					onOpen={choose}
					end={
						catalogue.state !== "ready" ? (
							<NoCatalogue
								state={catalogue.state}
								hasConnected={connected.length > 0}
								onReload={handlers.onReload}
							/>
						) : apps.length === 0 && groups.length === 0 ? (
							<p role="status" className="text-pretty text-ink/70">
								No apps are available here yet.
							</p>
						) : (
							!browsing &&
							found.length === 0 && (
								<div role="status" className="flex flex-col items-start gap-3">
									<p className="text-pretty text-ink/70">
										No app matches “{query.trim()}”{kind && ` in ${kind}`}. Try what it’s for, such
										as “invoices”.
									</p>
									<Button
										variant="outline"
										onClick={() =>
											narrow(() => {
												setQuery("");
												setKind(undefined);
											})
										}
									>
										Show all apps
									</Button>
								</div>
							)
						)
					}
				/>
			</div>
			{shown && (
				<>
					<ConnectSheet
						key={`connect-${shown.id}-${visit}`}
						app={shown}
						open={open !== undefined && !managing}
						problem={failed}
						privateCode={codeOfShown?.access}
						onClose={close}
						onConnect={handlers.onConnect}
					/>
					<AppSheet
						key={`manage-${shown.id}`}
						app={shown}
						team={team}
						accounts={accountsOf(shown)}
						justConnected={visit === 0 ? justConnected : undefined}
						repositoriesOf={repositoriesOf}
						privateCode={codeOfShown}
						open={open !== undefined && managing}
						onClose={close}
						onAnother={isWithdrawn || codeOfShown ? undefined : () => setManaging(false)}
						{...handlers}
					/>
				</>
			)}
		</div>
	);
}

interface AppGroup {
	title: string;
	apps: readonly App[];
	isConnected?: boolean;
}

type ListRow =
	| { type: "intro" }
	| { type: "heading"; title: string }
	| { type: "apps"; group: AppGroup; apps: readonly App[]; from: number }
	| { type: "end" };

const COLUMN_PX = 320;
const MOST_COLUMNS = 4;
const ROW_HEIGHTS = { intro: 52, heading: 52, apps: 64, end: 160 } as const;

function rowsOf(
	groups: readonly AppGroup[],
	columns: number,
	hasIntro: boolean,
	hasEnd: boolean,
): ListRow[] {
	let from = 1;
	const rows: ListRow[] = hasIntro ? [{ type: "intro" }] : [];
	for (const group of groups) {
		const { title, apps } = group;
		rows.push({ type: "heading", title });
		for (let at = 0; at < apps.length; at += columns) {
			const beside = apps.slice(at, at + columns);
			rows.push({ type: "apps", group, apps: beside, from });
			from += beside.length;
		}
	}
	if (hasEnd) rows.push({ type: "end" });
	return rows;
}

function keyOf(row: ListRow): string {
	if (row.type === "heading") return `heading ${row.title}`;
	if (row.type === "apps") return `apps ${row.group.title} ${row.apps[0]?.id}`;
	return row.type;
}

function AppList({
	scroller,
	groups,
	intro,
	end,
	connections,
	onOpen,
}: {
	scroller: React.RefObject<HTMLDivElement | null>;
	groups: readonly AppGroup[];
	intro: ReactNode;
	end: ReactNode;
	connections: readonly AppConnection[];
	onOpen: (app: App) => void;
}) {
	const [columns, setColumns] = useState(1);
	const watchWidth = useCallback((node: HTMLDivElement | null) => {
		if (!node) return;
		const fit = () =>
			setColumns(Math.min(MOST_COLUMNS, Math.max(1, Math.floor(node.clientWidth / COLUMN_PX))));
		fit();
		const watching = new ResizeObserver(fit);
		watching.observe(node);
		return () => watching.disconnect();
	}, []);
	const hasEnd = Boolean(end);
	const hasIntro = Boolean(intro);
	const rows = useMemo(
		() => rowsOf(groups, columns, hasIntro, hasEnd),
		[groups, columns, hasIntro, hasEnd],
	);
	const total = groups.reduce((sum, { apps }) => sum + apps.length, 0);
	const focused = useRef(0);
	const virtualizer = useVirtualizer({
		count: rows.length,
		getScrollElement: () => scroller.current,
		estimateSize: (index) => ROW_HEIGHTS[rows[index]?.type ?? "apps"],
		getItemKey: (index) => {
			const at = rows[index];
			return at ? keyOf(at) : index;
		},
		overscan: 6,
		rangeExtractor: (range) =>
			[...new Set([...defaultRangeExtractor(range), Math.min(focused.current, range.count - 1)])]
				.filter((index) => index >= 0)
				.sort((a, b) => a - b),
	});

	return (
		<div
			ref={scroller}
			className="min-h-0 min-w-0 flex-1 touch-manipulation overflow-y-auto overscroll-contain px-4 @3xl:px-6 @3xl:pt-4 pb-[calc(3rem+env(safe-area-inset-bottom))]"
		>
			<div ref={watchWidth}>
				<div
					role="list"
					aria-label="Apps"
					className="relative -mx-2"
					style={{ height: virtualizer.getTotalSize() }}
				>
					{virtualizer.getVirtualItems().map(({ index, key, start }) => {
						const at = rows[index];
						if (!at) return null;
						return (
							<div
								key={key}
								ref={
									at.type === "intro" || at.type === "end" ? virtualizer.measureElement : undefined
								}
								data-index={index}
								role={at.type === "apps" ? "presentation" : "listitem"}
								onFocus={() => {
									focused.current = index;
								}}
								className="absolute inset-x-0 top-0"
								style={{ transform: `translateY(${start}px)` }}
							>
								{at.type === "intro" && intro}
								{at.type === "heading" && (
									<h3 className="flex h-13 items-end px-2 pb-2 text-heading">
										<span className="truncate">{at.title}</span>
									</h3>
								)}
								{at.type === "apps" && (
									<AppsRow
										apps={at.apps}
										from={at.from}
										total={total}
										columns={columns}
										connections={connections}
										isUnderConnected={at.group.isConnected}
										onOpen={onOpen}
									/>
								)}
								{at.type === "end" && <div className="px-2 pt-6">{end}</div>}
							</div>
						);
					})}
				</div>
			</div>
		</div>
	);
}

const AppsRow = memo(function AppsRow({
	apps,
	from,
	total,
	columns,
	connections,
	isUnderConnected = false,
	onOpen,
}: {
	apps: readonly App[];
	from: number;
	total: number;
	columns: number;
	connections: readonly AppConnection[];
	isUnderConnected?: boolean;
	onOpen: (app: App) => void;
}) {
	return (
		<div
			role="presentation"
			className="grid gap-x-4"
			style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
		>
			{apps.map((app, offset) => (
				<div
					key={app.id}
					role="listitem"
					aria-posinset={from + offset}
					aria-setsize={total}
					className="min-w-0"
				>
					<AppRow
						app={app}
						accounts={connections.filter((each) => each.app.id === app.id)}
						isUnderConnected={isUnderConnected}
						onOpen={() => onOpen(app)}
					/>
				</div>
			))}
		</div>
	);
});

function Kinds({
	kinds,
	total,
	chosen,
	onChoose,
}: {
	kinds: readonly { name: string; count: number }[];
	total: number;
	chosen: string | undefined;
	onChoose: (kind: string | undefined) => void;
}) {
	return (
		<div
			role="group"
			aria-label="Kinds of app"
			className="no-scrollbar flex shrink-0 gap-1 overflow-x-auto overscroll-contain px-4 @3xl:min-h-0 @3xl:flex-1 @3xl:flex-col @3xl:gap-0 @3xl:overflow-x-hidden @3xl:overflow-y-auto @3xl:px-2 @3xl:pb-2"
		>
			{[{ name: "All", count: total }, ...kinds].map(({ name, count }) => {
				const own = name === "All" ? undefined : name;
				return (
					<button
						key={name}
						type="button"
						aria-pressed={chosen === own}
						onClick={() => onChoose(own)}
						className={cn(
							PRESS,
							"flex min-h-8 shrink-0 items-center gap-2 rounded-lg px-3 text-start font-medium transition-[background-color,color] duration-150 ease-out active:bg-ink/6 max-md:min-h-11 @max-3xl:whitespace-nowrap @3xl:px-2 @3xl:py-2",
							chosen === own
								? "bg-ink/12"
								: "text-ink/70 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-ink/6",
						)}
					>
						<span className="max-w-64 min-w-0 flex-1 truncate">{name}</span>
						<span aria-hidden className="text-caption font-normal text-ink/70 tabular-nums">
							{count}
						</span>
					</button>
				);
			})}
		</div>
	);
}

function AppRow({
	app,
	accounts,
	isUnderConnected,
	onOpen,
}: {
	app: App;
	accounts: readonly AppConnection[];
	isUnderConnected: boolean;
	onOpen: () => void;
}) {
	const expired = accounts.some((account) => account.expired);
	return (
		<button
			type="button"
			onClick={onOpen}
			className={cn(
				PRESS,
				"flex h-16 w-full items-center gap-3 rounded-3xl p-2 pe-4 text-start transition-[background-color,scale] duration-150 ease-out active:scale-[0.99] active:bg-ink/6 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-ink/6",
			)}
		>
			<AppTile app={app} size={48} />
			<span className="flex min-w-0 flex-1 flex-col">
				<span className="truncate font-medium">{app.name}</span>
				<span className="truncate text-caption text-ink/70">
					{accounts.length > 1 ? `${accounts.length} accounts` : (accounts[0]?.who ?? app.what)}
				</span>
			</span>
			{accounts.length > 0 && (expired || !isUnderConnected) && (
				<span
					className={cn(
						"flex shrink-0 items-center gap-1 text-caption",
						expired ? "text-danger" : "text-ink",
					)}
				>
					<HugeiconsIcon
						icon={expired ? Alert02Icon : Tick02Icon}
						aria-hidden
						className="size-3.5 shrink-0"
					/>
					{expired ? "Sign in again" : "Connected"}
				</span>
			)}
		</button>
	);
}

function NoCatalogue({
	state,
	hasConnected,
	onReload,
}: {
	state: Exclude<Catalogue["state"], "ready">;
	hasConnected: boolean;
	onReload: () => void;
}) {
	if (state === "loading") {
		return (
			<div role="status" className="flex flex-col gap-3">
				<span className="sr-only">Loading apps</span>
				<Skeleton className="h-5 w-24" />
				<div className="-mx-2 grid gap-x-4 @3xl:grid-cols-2">
					{Array.from({ length: 8 }, (_, index) => (
						<div key={index} className="flex h-16 items-center gap-3 p-2">
							<Skeleton className="size-12 shrink-0 rounded-xl" />
							<div className="flex flex-1 flex-col gap-2">
								<Skeleton className="h-4 w-28" />
								<Skeleton className="h-3.5 w-44 max-w-full" />
							</div>
						</div>
					))}
				</div>
			</div>
		);
	}
	return (
		<Card>
			<CardPanel className="items-start gap-3 p-4">
				<div role="status" className="flex flex-col gap-1">
					<p className="font-medium">
						{state === "off" ? "Apps aren’t set up here" : "The list of apps didn’t load"}
					</p>
					<p className="text-pretty text-ink/70">
						{state === "off"
							? `Whoever runs this Ditto needs to add a Composio key before anyone can connect an app.${hasConnected ? " Bots can’t use the accounts you connected until then, but you can disconnect them." : ""}`
							: "Apps you already connected keep working."}
					</p>
				</div>
				{state === "unavailable" && (
					<Button variant="outline" onClick={onReload}>
						Try again
					</Button>
				)}
			</CardPanel>
		</Card>
	);
}

function Stop({
	mark,
	title,
	last,
	children,
}: {
	mark: ReactNode;
	title: string;
	last?: boolean;
	children: ReactNode;
}) {
	return (
		<li className="flex gap-3">
			<span className="flex flex-col items-center">{mark}</span>
			<span className={cn("flex min-w-0 flex-1 flex-col", !last && "pb-4")}>
				<span className="font-medium text-pretty">{title}</span>
				<span className="text-caption text-pretty text-ink/70">{children}</span>
			</span>
		</li>
	);
}

export const PROBLEMS: Record<ConnectProblem, (app: string) => string> = {
	cancelled: (app) => `You cancelled at ${app}, so nothing was saved.`,
	failed: (app) => `${app} didn’t finish connecting, and nothing was saved. Try again.`,
	expired: (app) =>
		`That took longer than ten minutes, so the link to ${app} stopped working. Nothing was saved. Try again.`,
	"not-asked": () =>
		"The request was already answered, or the bot lost the app meanwhile. Nothing was saved.",
	spent: (app) =>
		`That link to ${app} was already used, or was started somewhere else. It added nothing. Start again here.`,
	"already-connected": (app) =>
		`The ${app} account you signed in with is already connected, so nothing was added. To add another, sign in to that one at ${app} first.`,
};

const Reason = ({ bad, children }: { bad: boolean; children: string }) => (
	<p
		role={bad ? "alert" : "status"}
		className={cn("flex items-start gap-2 text-pretty", bad ? "text-danger" : "text-ink/70")}
	>
		<HugeiconsIcon
			icon={bad ? Alert02Icon : Cancel01Icon}
			aria-hidden
			className="relative top-0.5 size-4 shrink-0"
		/>
		{children}
	</p>
);

const Leaves = () => <HugeiconsIcon icon={LinkSquare02Icon} aria-hidden data-icon="inline-end" />;

function ConnectSheet({
	app,
	open,
	problem,
	privateCode,
	onClose,
	onConnect,
}: {
	app: App;
	open: boolean;
	problem?: ConnectProblem;
	privateCode?: PrivateCode;
	onClose: () => void;
	onConnect: AppsHandlers["onConnect"];
}) {
	const [leaving, setLeaving] = useState(false);
	const [error, setError] = useState(problem && PROBLEMS[problem](app.name));
	const cancelled = problem === "cancelled" && error === PROBLEMS.cancelled(app.name);
	const everyRepository = app.hasRepositories;
	const connect = async () => {
		setLeaving(true);
		setError(undefined);
		setError(await onConnect(app.id));
		setLeaving(false);
	};
	const why = error && <Reason bad={!cancelled}>{error}</Reason>;
	if (privateCode) {
		return (
			<TaskSheet
				open={open}
				onOpenChange={(next) => !next && !leaving && onClose()}
				title={app.name}
				actions={
					<Button loading={leaving} onClick={() => void connect()}>
						Connect {app.name}
						<Leaves />
					</Button>
				}
			>
				<div className="flex flex-col gap-4">
					{why}
					<p className="text-pretty">
						{privateCode.state === "not-set-up"
							? "Let your bots work on your issues and pull requests."
							: "Let your bots work on your issues, pull requests and code."}
					</p>
					<p className="text-pretty text-ink/70">
						Composio stores this access, and may keep copies of what your bots read with it.
					</p>
				</div>
			</TaskSheet>
		);
	}
	return (
		<TaskSheet
			open={open}
			onOpenChange={(next) => !next && !leaving && onClose()}
			title={`Connect ${app.name}`}
			description={app.what}
			actions={
				<>
					<Button loading={leaving} onClick={() => void connect()}>
						Continue to {app.name}
					</Button>
					<Button variant="ghost" disabled={leaving} onClick={onClose}>
						Cancel
					</Button>
				</>
			}
		>
			<div className="flex flex-col gap-4">
				{why}
				<ol className="flex flex-col">
					<Stop mark={<AppTile app={app} />} title={app.name}>
						{everyRepository
							? "Gives access to every repository you can access"
							: `Gives access to your ${app.name} account`}
					</Stop>
					<Stop
						mark={
							<span
								aria-hidden
								className="grid size-8 shrink-0 place-items-center rounded-lg bg-ink/6 text-ink/70"
							>
								<HugeiconsIcon icon={Key01Icon} className="size-4" />
							</span>
						}
						title="Composio, which links Ditto to your apps"
					>
						Stores that access, handles what passes through, and may keep copies of what your bots
						read
					</Stop>
					<Stop
						mark={
							<span aria-hidden className="size-8 shrink-0 *:size-full!">
								<DittoMark bot="Ditto" still />
							</span>
						}
						title="Your bots"
						last
					>
						{everyRepository
							? "Off until you choose which bots can use it, and in which repositories"
							: "Off until you choose which bots can use it"}
					</Stop>
				</ol>
			</div>
		</TaskSheet>
	);
}

type View =
	| { at: "accounts" }
	| { at: "bots"; id: string; isFirst?: boolean }
	| { at: "repositories"; id: string; groups: readonly (readonly string[])[] }
	| { at: "name"; id: string }
	| { at: "ask"; connection: AppConnection }
	| { at: "left"; connection: AppConnection; why: WhyUnrevoked };

function whatIsLeft({ name, accessPage }: App, account: string, why: WhyUnrevoked): string {
	if (why === "shared") {
		return `Your bots lost ${account}. Ditto didn’t ask ${name} to withdraw the access, because that could also end another account you connected. Removing Composio yourself could too.`;
	}
	const again = why === "trying-again";
	const where = accessPage ? "" : `: look for connected apps in ${name}’s settings`;
	return `Your bots lost ${account}, but ${name} couldn’t be asked to withdraw the access. ${again ? "Ditto keeps trying. You can also" : "You can"} remove Composio yourself${where}.`;
}

const nameWithin = (app: App, who: string | undefined) => who ?? `this ${app.name} account`;

function AccessPage({ app, variant }: { app: App; variant?: "outline" }) {
	return (
		app.accessPage && (
			<a
				href={app.accessPage}
				target="_blank"
				rel="noreferrer"
				className={cn(buttonVariants({ variant }), "max-md:h-11")}
			>
				Open {app.name}’s access page
			</a>
		)
	);
}

function Unrevoked({
	apps,
	onSeen,
}: {
	apps: readonly UnrevokedApp[];
	onSeen: AppsHandlers["onSeenUnrevoked"];
}) {
	return (
		<section aria-label="Access that may be left" className="max-w-xl">
			<Card>
				{apps.map(({ id, app, who, why }) => (
					<CardPanel key={id} className="items-start gap-3 p-4">
						<div className="flex items-start gap-3">
							<AppTile app={app} />
							<div className="flex min-w-0 flex-col gap-1">
								<p className="font-medium">{app.name} may still list Composio</p>
								<p className="text-pretty wrap-anywhere text-ink/70">
									{whatIsLeft(app, nameWithin(app, who), why)}
								</p>
							</div>
						</div>
						<div className="flex flex-wrap gap-2">
							<AccessPage app={app} variant="outline" />
							<Button
								variant="ghost"
								onClick={async () => {
									const reason = await onSeen(id, why);
									if (reason) refused(reason);
								}}
							>
								Done<span className="sr-only"> with {who ?? app.name}</span>
							</Button>
						</div>
					</CardPanel>
				))}
			</Card>
		</section>
	);
}

function AppSheet({
	app,
	team,
	accounts,
	privateCode,
	justConnected,
	repositoriesOf,
	open,
	onClose,
	onAnother,
	onReconnect,
	onDisconnect,
	onName,
	onSwitch,
	onRepository,
	onReadRepositories,
	onRemoveRule,
	onSeenUnrevoked,
}: {
	app: App;
	team: readonly TeamBot[];
	accounts: readonly AppConnection[];
	privateCode?: PrivateCodeChoice;
	justConnected?: string;
	repositoriesOf: RepositoriesOf;
	open: boolean;
	onClose: () => void;
	onAnother?: () => void;
} & Omit<AppsHandlers, "onConnect" | "onReload">) {
	const [view, setView] = useState<View>(() => {
		const isUnused = accounts.some(({ id, bots }) => id === justConnected && bots.length === 0);
		return justConnected && isUnused
			? { at: "bots", id: justConnected, isFirst: true }
			: { at: "accounts" };
	});
	const [isBusy, setIsBusy] = useState(false);
	const done = useRef<HTMLButtonElement>(null);
	const only = accounts.length === 1 ? accounts[0] : undefined;
	const codeAccount = privateCode && only;
	const toAccounts = () => setView({ at: "accounts" });
	const close = () => {
		if (isBusy) return;
		if (view.at === "left") void onSeenUnrevoked(view.connection.id, view.why);
		onClose();
		toAccounts();
	};
	const sheet = { open, onOpenChange: (next: boolean) => !next && close() };
	const viewed = "id" in view ? accounts.find(({ id }) => id === view.id) : undefined;

	const chooseRepositories = (id: string, groups: readonly (readonly string[])[]) => {
		const [next] = groups;
		if (!next) return toAccounts();
		void onReadRepositories(id, next);
		setView({ at: "repositories", id, groups });
	};
	const switchBots = async (
		id: string,
		turnedOn: readonly string[],
		turnedOff: readonly string[],
	) => {
		setIsBusy(true);
		const answers = await Promise.all([
			...turnedOff.map((bot) => onSwitch(id, bot, false)),
			...turnedOn.map((bot) => onSwitch(id, bot, true)),
		]);
		setIsBusy(false);
		const reason = answers.find((answer) => answer !== undefined);
		if (reason) return refused(reason);
		if (!app.hasRepositories) return toAccounts();
		const byChoice = new Map<string, string[]>();
		for (const bot of turnedOn) {
			const choice = [...repositoriesOf(id, bot).chosen].sort().join(" ");
			byChoice.set(choice, [...(byChoice.get(choice) ?? []), bot]);
		}
		chooseRepositories(id, [...byChoice.values()]);
	};

	if (view.at === "bots" && viewed) {
		return (
			<BotsStep
				sheet={sheet}
				title={
					view.isFirst
						? `${app.name} is connected. Who can use it?`
						: `Who can use ${nameWithin(app, viewed.who)}?`
				}
				team={team}
				on={team.filter(({ name }) => viewed.bots.includes(name)).map(({ id }) => id)}
				isFirst={view.isFirst}
				saving={isBusy}
				onSave={(turnedOn, turnedOff) => void switchBots(viewed.id, turnedOn, turnedOff)}
				onLeave={toAccounts}
			/>
		);
	}

	const [group, ...laterGroups] = view.at === "repositories" ? view.groups : [];
	const [first] = group ?? [];
	if (viewed && group && first) {
		const names = team.filter(({ id }) => group.includes(id)).map(({ name }) => name);
		const choice = repositoriesOf(viewed.id, first);
		return (
			<TaskSheet
				{...sheet}
				title={`Repositories for ${listed(names)}`}
				description={
					choice.hasPrivateCode
						? `Every bot can read the private code ${listed(names)} ${names.length === 1 ? "downloads" : "download"} from these.`
						: undefined
				}
				actions={
					<Button
						key={`done-${first}`}
						autoFocus
						onClick={() => chooseRepositories(viewed.id, laterGroups)}
					>
						{laterGroups.length > 0 ? "Next" : "Done"}
					</Button>
				}
			>
				<Repositories
					key={first}
					bot={listed(names)}
					connection={viewed}
					choice={choice}
					onChange={async (repository, on) => {
						const reason = await onRepository(viewed.id, group, repository, on);
						if (reason) refused(reason);
					}}
					onReload={() => void onReadRepositories(viewed.id, group)}
				/>
			</TaskSheet>
		);
	}

	if (view.at === "name" && viewed) {
		return (
			<NameStep
				sheet={sheet}
				connection={viewed}
				onSave={async (name) => {
					const isTaken = accounts.some(({ id, who }) => id !== viewed.id && who === name);
					return isTaken
						? `Another ${app.name} account is already called “${name}”.`
						: onName(viewed.id, name);
				}}
				onLeave={toAccounts}
			/>
		);
	}

	if (view.at !== "ask" && view.at !== "left") {
		const unused = only && !only.expired && only.bots.length === 0 ? only : undefined;
		return (
			<TaskSheet
				{...sheet}
				title={app.name}
				initialFocus={() => done.current ?? true}
				actions={
					<>
						{unused && (
							<Button key="turn-on" onClick={() => setView({ at: "bots", id: unused.id })}>
								Turn on for a bot
							</Button>
						)}
						{unused && onAnother && <Another key="another" onClick={onAnother} />}
						<Button
							key="done"
							ref={done}
							autoFocus
							variant={unused ? "ghost" : "default"}
							onClick={close}
						>
							Done
						</Button>
						{!unused && onAnother && <Another key="another-last" onClick={onAnother} />}
					</>
				}
			>
				<ul className="flex flex-col gap-2">
					{accounts.map((connection) => (
						<Account
							key={connection.id}
							connection={connection}
							privateCode={codeAccount && privateCode}
							hasMainAction={connection === unused}
							onChooseBots={() => setView({ at: "bots", id: connection.id })}
							onName={() => setView({ at: "name", id: connection.id })}
							onReconnect={onReconnect}
							onRemoveRule={onRemoveRule}
							onDisconnect={() => setView({ at: "ask", connection })}
						/>
					))}
				</ul>
			</TaskSheet>
		);
	}

	const { connection } = view;
	const account = nameWithin(app, connection.who);
	if (view.at === "left") {
		return (
			<TaskSheet
				{...sheet}
				title={`${app.name} may still list Composio`}
				description={whatIsLeft(app, account, view.why)}
				actions={
					<>
						<AccessPage key="page" app={app} />
						<Button key="left" autoFocus variant="ghost" onClick={close}>
							Done
						</Button>
					</>
				}
			/>
		);
	}

	const losesCode = codeAccount && privateCode.access.state === "added";
	return (
		<TaskSheet
			{...sheet}
			title={`Disconnect ${codeAccount ? app.name : account}?`}
			description={
				losesCode
					? "Your bots can’t fetch or push private code any more. Code already on the computer stays there."
					: connection.bots.length > 0
						? `${listed(connection.bots)} ${connection.bots.length === 1 ? "loses" : "lose"} it at once, and work that needs it stops.`
						: "No bot is using it."
			}
			actions={
				<>
					<Button
						key="disconnect"
						variant="destructive"
						loading={isBusy}
						onClick={async () => {
							setIsBusy(true);
							const ended = await onDisconnect(connection.id);
							setIsBusy(false);
							if ("refused" in ended) return refused(ended.refused);
							if (!ended.revoked) return setView({ at: "left", connection, why: ended.why });
							toast({
								id: "notice-apps",
								state: "success",
								message: `${connection.who ?? app.name} is disconnected`,
							});
							toAccounts();
							if (accounts.length <= 1) onClose();
						}}
					>
						Disconnect
					</Button>
					<Button key="keep" autoFocus variant="ghost" disabled={isBusy} onClick={toAccounts}>
						Keep it
					</Button>
				</>
			}
		>
			{!codeAccount && (
				<p className="text-pretty text-ink/70">
					Past answers, files, your models and how you sign in to Ditto stay as they are.
				</p>
			)}
		</TaskSheet>
	);
}

function countOf(rules: readonly AppRule[]): string {
	const isAllowing = rules.every(({ effect }) => effect === "allow");
	if (!isAllowing) return rules.length === 1 ? "1 rule" : `${rules.length} rules`;
	return rules.length === 1 ? "1 action always allowed" : `${rules.length} actions always allowed`;
}

const Another = ({ onClick }: { onClick: () => void }) => (
	<Button variant="outline" onClick={onClick}>
		Add another account
	</Button>
);

function Account({
	connection,
	privateCode,
	hasMainAction,
	onChooseBots,
	onName,
	onReconnect,
	onDisconnect,
	onRemoveRule,
}: {
	connection: AppConnection;
	privateCode?: PrivateCodeChoice;
	hasMainAction: boolean;
	onChooseBots: () => void;
	onName: () => void;
	onReconnect: AppsHandlers["onReconnect"];
	onDisconnect: () => void;
	onRemoveRule: AppsHandlers["onRemoveRule"];
}) {
	const { app, who, expired, connectedAt, bots } = connection;
	const code = privateCode?.access;
	const isUnused = bots.length === 0;
	return (
		<li className="flex flex-col gap-2 rounded-lg bg-ink/6 p-3">
			<div className="flex items-start gap-3">
				<div className="flex min-w-0 flex-1 flex-col">
					{expired ? (
						<AccountLine connection={connection} />
					) : (
						<span className="font-medium wrap-anywhere">{who ?? connectedOn(connectedAt)}</span>
					)}
					<span className="text-caption text-pretty wrap-anywhere text-ink/70">
						{isUnused
							? "Off for every bot"
							: `On for ${bots.length > 3 ? `${bots.length} bots` : listed(bots)}`}
					</span>
					{code?.state === "added" && (
						<span className="text-caption text-ink/70 tabular-nums">
							{repositories(code.repositories, "private")}
						</span>
					)}
				</div>
				<AccountMenu connection={connection} onName={onName} onDisconnect={onDisconnect} />
			</div>
			{code && <CodeProblem access={code} />}
			<div className="flex flex-wrap gap-2 empty:hidden">
				{expired ? (
					<ReconnectButton
						size="sm"
						variant="secondary"
						className="max-md:h-11"
						connection={connection}
						onReconnect={onReconnect}
					/>
				) : (
					!hasMainAction && (
						<Button
							size="sm"
							variant={isUnused ? "secondary" : "outline"}
							className="max-md:h-11"
							onClick={onChooseBots}
						>
							{isUnused ? "Turn on for a bot" : "Choose bots"}
							<span className="sr-only">
								{isUnused ? " with" : " for"} {who ?? app.name}
							</span>
						</Button>
					)
				)}
				{privateCode && code?.state !== "not-set-up" && <ChooseCode {...privateCode} />}
			</div>
			<SavedRules connection={connection} onRemoveRule={onRemoveRule} />
		</li>
	);
}

function ReconnectButton({
	connection: { id, app, who },
	onReconnect,
	...look
}: {
	connection: AppConnection;
	onReconnect: AppsHandlers["onReconnect"];
} & Pick<ComponentProps<typeof Button>, "size" | "variant" | "className">) {
	const [leaving, setLeaving] = useState(false);
	return (
		<Button
			{...look}
			loading={leaving}
			onClick={async () => {
				setLeaving(true);
				const reason = await onReconnect(id);
				setLeaving(false);
				if (reason) refused(reason);
			}}
		>
			Reconnect<span className="sr-only"> {who ?? app.name}</span>
		</Button>
	);
}

function ChooseCode({ access, onChoose }: PrivateCodeChoice) {
	const [leaving, setLeaving] = useState(false);
	const isAdded = access.state === "added";
	return (
		<Button
			size="sm"
			variant="outline"
			className="max-md:h-11"
			loading={leaving}
			onClick={async () => {
				setLeaving(true);
				const reason = await onChoose();
				setLeaving(false);
				if (reason) refused(reason);
			}}
		>
			{isAdded ? "Change repositories" : "Add private code"}
			<span className="sr-only"> on GitHub</span>
			<Leaves />
		</Button>
	);
}

const CODE_PROBLEM_TEXTS: Record<CodeProblem | "removed", string> = {
	cancelled: "You cancelled on GitHub. Nothing changed.",
	failed: "GitHub didn’t confirm your access. Try again.",
	requested: "An owner of the organization has to approve this on GitHub first.",
	"other-account":
		"You’re signed in to GitHub with a different account. Switch to this one there, then try again.",
	removed: "Private code was turned off on GitHub. Add it again to carry on.",
};

function CodeProblem({ access }: { access: PrivateCode }) {
	if (access.state === "not-set-up") {
		return (
			<p className="text-pretty text-ink/70">
				Private code isn’t set up on this Ditto. Ask whoever runs it.
			</p>
		);
	}
	const { problem } = access;
	const isProblem = problem !== "cancelled" && problem !== "requested";
	return problem && <Reason bad={isProblem}>{CODE_PROBLEM_TEXTS[problem]}</Reason>;
}

function SavedRules({
	connection,
	onRemoveRule,
}: {
	connection: AppConnection;
	onRemoveRule: AppsHandlers["onRemoveRule"];
}) {
	const { rules } = connection;
	const [open, setOpen] = useState(false);
	if (rules.length === 0) return null;
	return (
		<div className="flex flex-col">
			<button
				type="button"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
				className={cn(
					PRESS,
					"flex min-h-9 w-fit items-center gap-2 rounded-lg text-caption font-medium text-ink/70 max-md:min-h-11",
				)}
			>
				{countOf(rules)}
				<HugeiconsIcon
					icon={ArrowDown01Icon}
					aria-hidden
					className={cn(
						"size-3.5 transition-[rotate] duration-200 ease-out-strong motion-reduce:transition-none",
						open && "rotate-180",
					)}
				/>
			</button>
			{open && (
				<ul>
					{rules.map((rule) => (
						<li key={rule.id} className="flex min-h-10 items-center gap-2">
							<span className="flex min-w-0 flex-1 flex-col text-pretty">
								{rule.action}
								{rule.effect !== "allow" && (
									<span className="text-caption text-ink/70">
										{rule.effect === "deny" ? "Never allowed" : "Always asks"}
									</span>
								)}
							</span>
							<Button
								size="sm"
								variant="outline"
								className="max-md:h-11"
								onClick={async () => {
									const reason = await onRemoveRule(connection.id, rule.id);
									if (reason) refused(reason);
								}}
							>
								{rule.effect === "allow" ? "Ask again" : "Remove"}
								<span className="sr-only">
									{rule.effect === "allow" ? " for" : " the rule for"} {rule.action}
								</span>
							</Button>
						</li>
					))}
				</ul>
			)}
		</div>
	);
}
