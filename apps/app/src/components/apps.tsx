import {
	Alert02Icon,
	ArrowDown01Icon,
	ArrowRight01Icon,
	Cancel01Icon,
	Key01Icon,
	Tick02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import { type ReactNode, useRef, useState } from "react";

import { AppTile, SearchField } from "#/components/app-tile.tsx";
import { AccountLine, refused } from "#/components/bot-apps.tsx";
import { DittoMark } from "#/components/ditto-mark.tsx";
import { TaskSheet } from "#/components/model-access.tsx";
import { Button, buttonVariants } from "#/components/ui/button.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { toast } from "#/components/ui/toast.tsx";
import {
	type App,
	type AppConnection,
	type Catalogue,
	type ConnectProblem,
	type AppRule,
	type Disconnected,
	matchingApps,
	type UnrevokedApp,
	type WhyUnrevoked,
} from "#/lib/apps.ts";

const PRESS =
	"cursor-pointer touch-manipulation outline-none select-none [-webkit-tap-highlight-color:transparent] focus-visible:ring-3 focus-visible:ring-ring/50";
const ROWS = "-mx-2 grid gap-x-6 gap-y-1 @2xl:grid-cols-2";
const PER_KIND = 4;

const listed = (names: readonly string[]) =>
	names.length < 3 ? names.join(" and ") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

export interface AppsHandlers {
	onConnect: (app: string) => Promise<string | undefined>;
	onReconnect: (connection: string) => Promise<string | undefined>;
	onDisconnect: (connection: string) => Promise<Disconnected | { refused: string }>;
	onRemoveRule: (connection: string, rule: string) => Promise<string | undefined>;
	onSeenUnrevoked: (connection: string, why: WhyUnrevoked) => Promise<string | undefined>;
	onReload: () => void;
}

export function AppsPage({
	catalogue,
	connections,
	unrevoked = [],
	opened,
	problem,
	...handlers
}: {
	catalogue: Catalogue;
	connections: readonly AppConnection[];
	unrevoked?: readonly UnrevokedApp[];
	opened?: App;
	problem?: ConnectProblem;
} & AppsHandlers) {
	const [query, setQuery] = useState("");
	const [kind, setKind] = useState<string>();
	const [open, setOpen] = useState(opened);
	const [shown, setShown] = useState(opened);
	const [failed, setFailed] = useState(problem);
	const [visit, setVisit] = useState(0);
	const kindsRow = useRef<HTMLDivElement>(null);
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
	const apps = catalogue.state === "ready" ? catalogue.apps : [];
	const connected = [...new Map(connections.map(({ app }) => [app.id, app])).values()];
	const row = (app: App) => (
		<AppRow key={app.id} app={app} accounts={accountsOf(app)} onOpen={() => choose(app)} />
	);
	const browsing = !query.trim() && !kind;
	const found = matchingApps(apps, query).filter((app) => !kind || app.kind === kind);

	return (
		<div className="h-full overflow-y-auto overscroll-contain">
			<div className="@container mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 pt-14 pb-[calc(4rem+env(safe-area-inset-bottom))] sm:px-8 md:pt-10">
				<header className="flex max-w-xl flex-col gap-1">
					<h2 className="text-title">Apps</h2>
					<p className="text-pretty text-muted-foreground">
						What your bots can use. They read when you ask, and check with you before changing
						anything.
					</p>
				</header>
				{unrevoked.length > 0 && <Unrevoked apps={unrevoked} onSeen={handlers.onSeenUnrevoked} />}
				{catalogue.state === "ready" && (
					<div className="-mt-4 flex flex-col-reverse gap-3 @3xl:flex-row @3xl:items-center @3xl:justify-between">
						<Kinds
							row={kindsRow}
							kinds={[...new Set(apps.map((app) => app.kind))]}
							chosen={kind}
							onChoose={setKind}
						/>
						<SearchField
							label="Search apps"
							value={query}
							onChange={setQuery}
							className="@3xl:w-60 @3xl:shrink-0"
						/>
					</div>
				)}
				{browsing && connected.length > 0 && (
					<AppSection title="Connected">{connected.map(row)}</AppSection>
				)}
				{catalogue.state === "ready" ? (
					browsing ? (
						[...new Set(apps.map((app) => app.kind))].map((each) => {
							const all = apps.filter((app) => app.kind === each);
							const others = all.filter((app) => accountsOf(app).length === 0);
							if (others.length === 0) return null;
							return (
								<AppSection
									key={each}
									title={each}
									action={
										<Button
											variant="ghost"
											size="sm"
											className="-me-2 text-muted-foreground max-md:h-10"
											onClick={() => {
												setKind(each);
												kindsRow.current
													?.querySelector<HTMLElement>(`[data-kind="${CSS.escape(each)}"]`)
													?.focus();
											}}
										>
											See all {all.length}
											<span className="sr-only"> in {each}</span>
											<HugeiconsIcon
												icon={ArrowRight01Icon}
												aria-hidden
												data-icon="inline-end"
												className="rtl:-scale-x-100"
											/>
										</Button>
									}
								>
									{others.slice(0, PER_KIND).map(row)}
								</AppSection>
							);
						})
					) : found.length > 0 ? (
						<AppSection title={kind ?? "Results"}>{found.map(row)}</AppSection>
					) : (
						<p role="status" className="py-6 text-pretty text-muted-foreground">
							No app matches “{query.trim()}”{kind && ` in ${kind}`}. Try what it’s for, such as
							“invoices”.
						</p>
					)
				) : (
					<NoCatalogue
						state={catalogue.state}
						hasConnected={connected.length > 0}
						onReload={handlers.onReload}
					/>
				)}
			</div>
			{shown && (
				<>
					<ConnectSheet
						key={`connect-${shown.id}-${visit}`}
						app={shown}
						open={open !== undefined && !managing}
						problem={failed}
						onClose={close}
						onConnect={handlers.onConnect}
					/>
					<AppSheet
						key={`manage-${shown.id}`}
						app={shown}
						accounts={accountsOf(shown)}
						open={open !== undefined && managing}
						onClose={close}
						onAnother={catalogue.state === "off" ? undefined : () => setManaging(false)}
						{...handlers}
					/>
				</>
			)}
		</div>
	);
}

function AppSection({
	title,
	action,
	children,
}: {
	title: string;
	action?: ReactNode;
	children: ReactNode;
}) {
	return (
		<section aria-label={title} className="flex flex-col gap-3">
			<div className="flex min-h-8 items-center justify-between gap-3">
				<h3 className="text-heading">{title}</h3>
				{action}
			</div>
			<ul className={ROWS}>{children}</ul>
		</section>
	);
}

function Kinds({
	row,
	kinds,
	chosen,
	onChoose,
}: {
	row: React.Ref<HTMLDivElement>;
	kinds: readonly string[];
	chosen: string | undefined;
	onChoose: (kind: string | undefined) => void;
}) {
	return (
		<div
			ref={row}
			role="group"
			aria-label="Kinds of app"
			className="no-scrollbar -mx-4 flex gap-1 overflow-x-auto px-4 py-1 sm:mx-0 sm:flex-wrap sm:px-0"
		>
			{["All", ...kinds].map((kind) => {
				const own = kind === "All" ? undefined : kind;
				return (
					<button
						key={kind}
						type="button"
						data-kind={kind}
						aria-pressed={chosen === own}
						onClick={() => onChoose(own)}
						className={cn(
							PRESS,
							"flex min-h-8 shrink-0 items-center rounded-lg px-3 font-medium whitespace-nowrap transition-[background-color,scale] duration-150 ease-out active:scale-[0.97] max-md:min-h-11",
							chosen === own
								? "bg-muted"
								: "text-muted-foreground [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted/60",
						)}
					>
						{kind}
					</button>
				);
			})}
		</div>
	);
}

function AppRow({
	app,
	accounts,
	onOpen,
}: {
	app: App;
	accounts: readonly AppConnection[];
	onOpen: () => void;
}) {
	const expired = accounts.some((account) => account.expired);
	return (
		<li className="min-w-0">
			<button
				type="button"
				onClick={onOpen}
				className={cn(
					PRESS,
					"flex w-full items-center gap-4 rounded-3xl p-2 text-start transition-[background-color,scale] duration-150 ease-out active:scale-[0.99] [@media(hover:hover)_and_(pointer:fine)]:hover:bg-muted/60",
				)}
			>
				<AppTile app={app} size={48} />
				<span className="flex min-w-0 flex-1 flex-col">
					<span className="font-medium">{app.name}</span>
					<span className="text-pretty wrap-anywhere text-muted-foreground">
						{accounts.length > 1 ? `${accounts.length} accounts` : (accounts[0]?.who ?? app.what)}
					</span>
				</span>
				{accounts.length > 0 ? (
					<span
						className={cn(
							"flex shrink-0 items-center gap-1 text-caption",
							expired ? "text-destructive" : "text-success",
						)}
					>
						<HugeiconsIcon
							icon={expired ? Alert02Icon : Tick02Icon}
							aria-hidden
							className="size-3.5 shrink-0"
						/>
						{expired ? "Sign in again" : "Connected"}
					</span>
				) : (
					app.missingSetup && (
						<span className="shrink-0 text-caption text-muted-foreground">Not set up</span>
					)
				)}
			</button>
		</li>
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
				<div className={ROWS}>
					{Array.from({ length: 8 }, (_, index) => (
						<div key={index} className="flex items-center gap-4 p-2">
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
					<p className="text-pretty text-muted-foreground">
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
			<span className="flex flex-col items-center">
				{mark}
				{!last && (
					<span
						aria-hidden
						className="my-1 min-h-3 w-px flex-1 border-s border-dashed border-muted-foreground/50"
					/>
				)}
			</span>
			<span className={cn("flex min-w-0 flex-1 flex-col", !last && "pb-4")}>
				<span className="font-medium text-pretty">{title}</span>
				<span className="text-caption text-pretty text-muted-foreground">{children}</span>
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

function ConnectSheet({
	app,
	open,
	problem,
	onClose,
	onConnect,
}: {
	app: App;
	open: boolean;
	problem?: ConnectProblem;
	onClose: () => void;
	onConnect: AppsHandlers["onConnect"];
}) {
	const [leaving, setLeaving] = useState(false);
	const [error, setError] = useState(problem && PROBLEMS[problem](app.name));
	const cancelled = problem === "cancelled" && error === PROBLEMS.cancelled(app.name);
	const everyRepository = app.hasRepositories;
	if (app.missingSetup) {
		return (
			<TaskSheet
				open={open}
				onOpenChange={(next) => !next && onClose()}
				title={`${app.name} isn’t set up here`}
				description={app.missingSetup}
				actions={<Button onClick={onClose}>Done</Button>}
			/>
		);
	}
	return (
		<TaskSheet
			open={open}
			onOpenChange={(next) => !next && !leaving && onClose()}
			title={`Connect ${app.name}`}
			actions={
				<>
					<Button
						loading={leaving}
						onClick={async () => {
							setLeaving(true);
							setError(undefined);
							setError(await onConnect(app.id));
							setLeaving(false);
						}}
					>
						Continue to {app.name}
					</Button>
					<Button variant="ghost" disabled={leaving} onClick={onClose}>
						Cancel
					</Button>
				</>
			}
		>
			<div className="flex flex-col gap-4">
				{error && (
					<p
						role={cancelled ? "status" : "alert"}
						className={cn(
							"flex items-start gap-1.5 text-pretty",
							cancelled ? "text-muted-foreground" : "text-destructive",
						)}
					>
						<HugeiconsIcon
							icon={cancelled ? Cancel01Icon : Alert02Icon}
							aria-hidden
							className="mt-0.5 size-4 shrink-0"
						/>
						{error}
					</p>
				)}
				<ol className="flex flex-col">
					<Stop mark={<AppTile app={app} />} title={app.name}>
						{everyRepository
							? "Gives access to every repository you can access"
							: `Gives access to your ${app.name} account`}
						{app.hasUnconfirmedAccess && (
							<span className="mt-1 flex items-start gap-1.5">
								<HugeiconsIcon icon={Alert02Icon} aria-hidden className="mt-0.5 size-4 shrink-0" />
								Composio didn’t say which permissions this asks for. Check them on Google’s page:
								Ditto needs only to read and send email.
							</span>
						)}
					</Stop>
					<Stop
						mark={
							<span
								aria-hidden
								className="grid size-8 shrink-0 place-items-center rounded-lg border border-panel-border bg-card text-muted-foreground"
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
							? "Off until you switch it on in a bot’s settings and choose repositories"
							: "Off until you switch it on in a bot’s settings"}
					</Stop>
				</ol>
			</div>
		</TaskSheet>
	);
}

type View =
	| { at: "accounts" }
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
				className={buttonVariants({ variant })}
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
		<section aria-label="Access that may be left" className="-mt-4 max-w-xl">
			<Card>
				{apps.map(({ id, app, who, why }) => (
					<CardPanel key={id} className="items-start gap-3 p-4">
						<div className="flex items-start gap-3">
							<AppTile app={app} />
							<div className="flex min-w-0 flex-col gap-1">
								<p className="font-medium">{app.name} may still list Composio</p>
								<p className="text-pretty wrap-anywhere text-muted-foreground">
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
	accounts,
	open,
	onClose,
	onAnother,
	onReconnect,
	onDisconnect,
	onRemoveRule,
	onSeenUnrevoked,
}: {
	app: App;
	accounts: readonly AppConnection[];
	open: boolean;
	onClose: () => void;
	onAnother?: () => void;
} & Pick<AppsHandlers, "onReconnect" | "onDisconnect" | "onRemoveRule" | "onSeenUnrevoked">) {
	const [view, setView] = useState<View>({ at: "accounts" });
	const [ending, setEnding] = useState(false);
	const done = useRef<HTMLButtonElement>(null);
	const close = () => {
		if (ending) return;
		if (view.at === "left") void onSeenUnrevoked(view.connection.id, view.why);
		onClose();
		setView({ at: "accounts" });
	};
	const sheet = { open, onOpenChange: (next: boolean) => !next && close() };

	if (view.at === "accounts") {
		return (
			<TaskSheet
				{...sheet}
				title={app.name}
				description="Switch it on for a bot in that bot’s settings."
				initialFocus={() => done.current ?? true}
				actions={
					<>
						<Button key="done" ref={done} onClick={close}>
							Done
						</Button>
						{onAnother && (
							<Button key="another" variant="outline" onClick={onAnother}>
								Connect another account
							</Button>
						)}
					</>
				}
			>
				<ul className="flex flex-col gap-2">
					{accounts.map((connection) => (
						<Account
							key={connection.id}
							connection={connection}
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

	return (
		<TaskSheet
			{...sheet}
			title={`Disconnect ${account}?`}
			description={
				connection.bots.length > 0
					? `${listed(connection.bots)} ${connection.bots.length === 1 ? "loses" : "lose"} it at once, and work that needs it stops.`
					: "No bot is using it."
			}
			actions={
				<>
					<Button
						key="disconnect"
						variant="destructive"
						loading={ending}
						onClick={async () => {
							setEnding(true);
							const ended = await onDisconnect(connection.id);
							setEnding(false);
							if ("refused" in ended) return refused(ended.refused);
							if (!ended.revoked) return setView({ at: "left", connection, why: ended.why });
							toast({
								id: "notice-apps",
								state: "success",
								message: `${connection.who ?? app.name} is disconnected`,
							});
							setView({ at: "accounts" });
							if (accounts.length <= 1) onClose();
						}}
					>
						Disconnect
					</Button>
					<Button
						key="keep"
						autoFocus
						variant="ghost"
						disabled={ending}
						onClick={() => setView({ at: "accounts" })}
					>
						Keep it
					</Button>
				</>
			}
		>
			<p className="text-pretty text-muted-foreground">
				Past answers, files, your models and how you sign in to Ditto stay as they are.
			</p>
		</TaskSheet>
	);
}

function countOf(rules: readonly AppRule[]): string {
	const isAllowing = rules.every(({ effect }) => effect === "allow");
	if (!isAllowing) return rules.length === 1 ? "1 rule" : `${rules.length} rules`;
	return rules.length === 1 ? "1 action always allowed" : `${rules.length} actions always allowed`;
}

function Account({
	connection,
	onReconnect,
	onDisconnect,
	onRemoveRule,
}: {
	connection: AppConnection;
	onReconnect: AppsHandlers["onReconnect"];
	onDisconnect: () => void;
	onRemoveRule: AppsHandlers["onRemoveRule"];
}) {
	const { app, who, expired, bots, rules } = connection;
	const [open, setOpen] = useState(false);
	const [leaving, setLeaving] = useState(false);
	return (
		<li className="flex flex-col gap-1 rounded-lg bg-muted p-3">
			<div className="flex flex-wrap items-start gap-x-3 gap-y-2">
				<div className="flex min-w-0 flex-1 basis-40 flex-col">
					{who && !expired ? (
						<span className="font-medium wrap-anywhere">{who}</span>
					) : (
						<AccountLine connection={connection} />
					)}
					<span className="text-caption text-pretty text-muted-foreground">
						{bots.length === 0
							? "Off for every bot"
							: `On for ${bots.length > 3 ? `${bots.length} bots` : listed(bots)}`}
					</span>
				</div>
				<div className="flex gap-2">
					{expired && (
						<Button
							size="sm"
							variant="secondary"
							loading={leaving}
							onClick={async () => {
								setLeaving(true);
								const reason = await onReconnect(connection.id);
								setLeaving(false);
								if (reason) refused(reason);
							}}
						>
							Reconnect<span className="sr-only"> {who ?? app.name}</span>
						</Button>
					)}
					<Button size="sm" variant="outline" onClick={onDisconnect}>
						Disconnect<span className="sr-only"> {who ?? app.name}</span>
					</Button>
				</div>
			</div>
			{rules.length > 0 && (
				<>
					<button
						type="button"
						aria-expanded={open}
						onClick={() => setOpen(!open)}
						className={cn(
							PRESS,
							"flex min-h-9 w-fit items-center gap-1.5 rounded-lg text-caption font-medium text-muted-foreground max-md:min-h-11",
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
											<span className="text-caption text-muted-foreground">
												{rule.effect === "deny" ? "Never allowed" : "Always asks"}
											</span>
										)}
									</span>
									<Button
										size="sm"
										variant="outline"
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
				</>
			)}
		</li>
	);
}
