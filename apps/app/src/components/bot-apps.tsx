import { Collapsible } from "@base-ui/react/collapsible";
import { Alert02Icon, ArrowDown01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useState } from "react";

import { AppTile, SearchField } from "#/components/app-tile.tsx";
import { sentAt } from "#/components/conversation-history.tsx";
import { TaskSheet } from "#/components/model-access.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import { Skeleton } from "#/components/ui/skeleton.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { toast } from "#/components/ui/toast.tsx";
import type { AppConnection, BotApp, RepositoryChoice } from "#/lib/apps.ts";

export const refused = (description: string) =>
	toast({ id: "notice-apps", state: "error", message: "Nothing changed", description });

type Answered = Promise<string | undefined>;

const tellIfRefused = async (answer: Answered) => {
	const reason = await answer;
	if (reason) refused(reason);
};

export const repositories = (count: number, kind?: "private") =>
	`${count} ${kind ? `${kind} ` : ""}${count === 1 ? "repository" : "repositories"}`;

const split = ({ chosen, available, isCut }: RepositoryChoice) =>
	typeof available === "string" || isCut
		? { usable: chosen, gone: [] }
		: {
				usable: chosen.filter((name) => available.includes(name)),
				gone: chosen.filter((name) => !available.includes(name)),
			};

export const connectedOn = (at: string) =>
	`Connected ${sentAt(at).day.replace(/^(Today|Yesterday)$/, (day) => day.toLowerCase())}`;

export function AccountLine({
	connection: { app, who, expired, connectedAt },
}: {
	connection: AppConnection;
}) {
	if (!expired) {
		return (
			<span className="text-caption wrap-anywhere text-ink/70">
				{who ?? connectedOn(connectedAt)}
			</span>
		);
	}
	return (
		<span className="flex items-start gap-2 text-caption text-danger">
			<HugeiconsIcon
				icon={Alert02Icon}
				aria-hidden
				className="relative top-0.5 size-3.5 shrink-0"
			/>
			<span className="min-w-0 wrap-anywhere">{who ?? app.name} needs you to sign in again</span>
		</span>
	);
}

function summary(apps: readonly BotApp[]) {
	const on = apps.filter((app) => app.on);
	if (on.length === 0) return "None switched on";
	return [...new Map(on.map(({ connection }) => [connection.app.id, connection.app])).values()]
		.map((app) => {
			const same = on.filter(({ connection }) => connection.app.id === app.id);
			if (!app.hasRepositories) {
				return same.length === 1 ? app.name : `${app.name}, ${same.length} accounts`;
			}
			const count = same.reduce(
				(sum, { repositories: choice }) => sum + (choice ? split(choice).usable.length : 0),
				0,
			);
			return `${app.name}, ${count === 0 ? "no repositories yet" : repositories(count)}`;
		})
		.join(" · ");
}

export function BotApps({
	bot,
	apps,
	initialOpen = false,
	onSwitch,
	onRepository,
	onReloadRepositories,
	onOpenApps,
}: {
	bot: string;
	apps: readonly BotApp[];
	initialOpen?: boolean;
	onSwitch: (connection: string, on: boolean) => Answered;
	onRepository: (connection: string, repository: string, on: boolean) => Answered;
	onReloadRepositories: (connection: string) => void;
	onOpenApps: () => void;
}) {
	const id = useId();
	const on = [...new Map(apps.filter((app) => app.on).map((app) => [app.connection.app.id, app]))];
	return (
		<Collapsible.Root
			defaultOpen={initialOpen}
			render={<section aria-labelledby={`${id}-heading`} />}
			className="flex flex-col"
		>
			<Collapsible.Trigger className="group/apps -mx-2 flex min-h-12 cursor-pointer touch-manipulation items-center gap-3 rounded-lg px-2 text-start transition-[background-color] duration-150 ease-out outline-none select-none focus-visible:ring-3 focus-visible:ring-accent/50 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-ink/6">
				<span className="flex min-w-0 flex-1 flex-col">
					<span id={`${id}-heading`} className="font-semibold">
						Apps
					</span>
					<span className="text-caption text-pretty wrap-anywhere text-ink/70">
						{summary(apps)}
					</span>
				</span>
				<span className="flex gap-1">
					{on.slice(0, 4).map(([app, { connection }]) => (
						<AppTile key={app} app={connection.app} size={20} />
					))}
				</span>
				<HugeiconsIcon
					icon={ArrowDown01Icon}
					aria-hidden
					className="size-4 shrink-0 text-ink/70 transition-[rotate] duration-200 ease-out-strong group-data-panel-open/apps:rotate-180 motion-reduce:transition-none"
				/>
			</Collapsible.Trigger>
			<Collapsible.Panel className="-mx-2 h-(--collapsible-panel-height) overflow-hidden px-2 transition-[height,opacity] duration-250 ease-out-strong data-ending-style:h-0 data-ending-style:opacity-0 data-ending-style:duration-150 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
				{apps.length > 0 && (
					<ul className="flex flex-col gap-4 py-3">
						{apps.map((app) => (
							<AppSwitch
								key={app.connection.id}
								bot={bot}
								app={app}
								onSwitch={(next) => void tellIfRefused(onSwitch(app.connection.id, next))}
								onRepository={(name, next) =>
									void tellIfRefused(onRepository(app.connection.id, name, next))
								}
								onReload={() => onReloadRepositories(app.connection.id)}
							/>
						))}
					</ul>
				)}
				<div className="flex flex-col items-start gap-1 pb-2 wrap-anywhere">
					<p className="text-caption text-pretty text-ink/70">
						{apps.length === 0
							? "No apps are connected yet."
							: `Changes apply from ${bot}’s next step, even in the middle of a reply.`}
					</p>
					<Button
						variant="link"
						size="xs"
						className="min-h-9 px-0 max-md:min-h-11"
						onClick={onOpenApps}
					>
						{apps.length === 0 ? "Connect an app" : "Connect another app"}
					</Button>
				</div>
			</Collapsible.Panel>
		</Collapsible.Root>
	);
}

function AppSwitch({
	bot,
	app: { connection, on, repositories: choice },
	onSwitch,
	onRepository,
	onReload,
}: {
	bot: string;
	app: BotApp;
	onSwitch: (on: boolean) => void;
	onRepository: (name: string, on: boolean) => void;
	onReload: () => void;
}) {
	const id = useId();
	const [choosing, setChoosing] = useState(false);
	return (
		<li className="flex items-start gap-3">
			<AppTile app={connection.app} />
			<div className="flex min-w-0 flex-1 flex-col">
				<label htmlFor={id} className="flex flex-col">
					<span className="font-medium">{connection.app.name}</span>
					<AccountLine connection={connection} />
				</label>
				{on && choice && (
					<Button
						variant="link"
						size="xs"
						className="h-auto min-h-9 w-fit px-0 text-start whitespace-normal max-md:min-h-11"
						onClick={() => setChoosing(true)}
					>
						<RepositoryCount choice={choice} />
					</Button>
				)}
			</div>
			<Switch id={id} checked={on} onCheckedChange={onSwitch} className="mt-2" />
			{choice && (
				<TaskSheet
					open={choosing}
					onOpenChange={setChoosing}
					title={`${bot}’s repositories`}
					description={
						choice.hasPrivateCode
							? `Every bot can read the private code ${bot} downloads from these.`
							: undefined
					}
					actions={<Button onClick={() => setChoosing(false)}>Done</Button>}
				>
					<Repositories
						bot={bot}
						connection={connection}
						choice={choice}
						onChange={onRepository}
						onReload={onReload}
					/>
				</TaskSheet>
			)}
		</li>
	);
}

function RepositoryCount({ choice }: { choice: RepositoryChoice }) {
	const { usable, gone } = split(choice);
	return (
		<>
			{usable.length === 0 ? "Choose repositories" : repositories(usable.length)}
			{gone.length > 0 && `, ${gone.length} no longer available`}
		</>
	);
}

export function Repositories({
	bot,
	connection,
	choice,
	onChange,
	onReload,
}: {
	bot: string;
	connection: AppConnection;
	choice: RepositoryChoice;
	onChange: (name: string, on: boolean) => void;
	onReload: () => void;
}) {
	const [query, setQuery] = useState("");
	const [chosenAtFirst] = useState(choice.chosen);
	const { usable, gone } = split(choice);
	const listed = typeof choice.available === "string" ? chosenAtFirst : choice.available;
	const found = listed
		.filter((name) => name.toLowerCase().includes(query.trim().toLowerCase()))
		.sort(
			(a, b) =>
				Number(chosenAtFirst.includes(b)) - Number(chosenAtFirst.includes(a)) || a.localeCompare(b),
		);
	return (
		<div className="flex flex-col gap-3">
			<SearchField label="Search repositories" value={query} onChange={setQuery} />
			{gone.map((name) => (
				<div key={name} className="flex items-center gap-3 rounded-lg bg-ink/6 px-3 py-2">
					<HugeiconsIcon icon={Alert02Icon} aria-hidden className="size-4 shrink-0 text-ink/70" />
					<span className="flex min-w-0 flex-1 flex-col">
						<span className="font-mono text-caption wrap-anywhere">{name}</span>
						<span className="text-caption text-pretty text-ink/70">
							No longer available to {connection.who ?? "this account"}
						</span>
					</span>
					<Button
						size="sm"
						variant="outline"
						className="max-md:h-11"
						onClick={() => onChange(name, false)}
					>
						Remove<span className="sr-only"> {name}</span>
					</Button>
				</div>
			))}
			<ul
				aria-label="Repositories"
				className="-mx-2 h-[min(20rem,38dvh)] overflow-y-auto overscroll-contain"
			>
				{found.map((name) => (
					<RepositoryRow
						key={name}
						name={name}
						chosen={usable.includes(name)}
						onChange={(on) => onChange(name, on)}
					/>
				))}
			</ul>
			<p role="status" className="text-caption text-pretty text-ink/70 tabular-nums">
				{choice.available === "loading"
					? "Loading repositories"
					: choice.available === "unavailable"
						? "The full list didn’t load."
						: choice.available.length === 0
							? `${connection.who ?? "This account"} has no repositories.`
							: found.length === 0
								? `No repository matches “${query.trim()}”.`
								: usable.length === 0
									? `None chosen. ${bot} can’t use ${connection.app.name} yet.`
									: `${usable.length} of ${choice.available.length} chosen`}
			</p>
			{choice.isCut && (
				<p className="text-caption text-pretty text-ink/70 tabular-nums">
					Only the first {choice.available.length.toLocaleString("en")} repositories are listed, by
					name. {bot} can’t use the others.
				</p>
			)}
			{choice.available === "unavailable" && (
				<Button variant="outline" className="self-start" onClick={onReload}>
					Try again
				</Button>
			)}
		</div>
	);
}

function RepositoryRow({
	name,
	chosen,
	onChange,
}: {
	name: string;
	chosen: boolean;
	onChange: (on: boolean) => void;
}) {
	const id = useId();
	return (
		<li className="flex items-center gap-3 rounded-lg px-2 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-ink/6">
			<Checkbox id={id} checked={chosen} onCheckedChange={onChange} />
			<label
				htmlFor={id}
				className="flex min-h-9 flex-1 cursor-pointer items-center font-mono text-caption wrap-anywhere select-none max-md:min-h-11"
			>
				{name}
			</label>
		</li>
	);
}

export const LoadingBotApps = ({ bot }: { bot: string }) => (
	<div role="status">
		<span className="sr-only">Loading {bot}’s apps</span>
		<Skeleton className="h-12 w-full" />
	</div>
);

export const UnreadBotApps = ({ bot, onReload }: { bot: string; onReload: () => void }) => (
	<div role="status" className="flex flex-col items-start gap-1">
		<p className="font-semibold">Apps</p>
		<p className="text-pretty text-ink/70">{bot}’s apps didn’t load.</p>
		<Button variant="outline" size="sm" className="mt-1 max-md:min-h-11" onClick={onReload}>
			Try again
		</Button>
	</div>
);
