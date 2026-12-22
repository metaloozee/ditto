import { Add01Icon, Alert02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import { type ReactNode, useId, useRef, useState } from "react";

import { shake } from "#/components/form.tsx";
import { TaskSheet } from "#/components/model-access.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Label } from "#/components/ui/label.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { siteTyped } from "#/lib/hosts.ts";
import { SITE_SETS, type SiteSet } from "#/lib/site-sets.ts";
import type { ApprovedSites } from "#/workspace-rpc.ts";

type Change = Promise<string | undefined>;

type Removing = { kind: "site"; host: string } | { kind: "set"; set: SiteSet };

const COMPUTER: Record<ApprovedSites["computer"], string> = {
	stopped: "The computer is off. It uses this list from its next start.",
	starting: "The computer is starting. It uses this list once it’s on.",
	confirmed: "The running computer is using this list.",
	unconfirmed:
		"The running computer hasn’t confirmed this list, so bots can’t work on it. If this doesn’t clear, stop and start the computer.",
};

const named = new Intl.ListFormat("en", { type: "conjunction" });

const has = ({ hosts }: SiteSet, host: string) => hosts.some((each) => each.host === host);

const nameOf = (removing: Removing) =>
	removing.kind === "site" ? removing.host : removing.set.name;

export function ApprovedSitesSection({
	sites,
	onAdd,
	onRemoveSite,
	onRemoveSet,
	onLeaveEverySite,
}: {
	sites: ApprovedSites | null | undefined;
	onAdd: (host: string) => Change;
	onRemoveSite: (host: string) => Change;
	onRemoveSet: (id: string) => Change;
	onLeaveEverySite: () => Change;
}) {
	const id = useId();
	const addButton = useRef<HTMLButtonElement>(null);
	const removed = useRef(false);
	const [adding, setAdding] = useState(false);
	const [removing, setRemoving] = useState<Removing>();
	const [busy, setBusy] = useState<"add" | "remove" | "every-site">();
	const sets = SITE_SETS.filter((set) => sites?.sets.includes(set.id));
	const setsWith = (host: string) => sets.filter((set) => has(set, host)).map(({ name }) => name);
	const empty = sites && !sites.everySite && sites.hosts.length === 0 && sets.length === 0;

	const change = async (kind: "remove" | "every-site", failed: string, made: () => Change) => {
		setBusy(kind);
		const refused = await made();
		setBusy(undefined);
		if (refused) {
			toast({
				id: "notice-approved-sites",
				state: "error",
				message: failed,
				description: refused,
			});
		}
		return !refused;
	};

	const leaveEverySite = async () => {
		if (await change("every-site", "Every site may still be allowed", onLeaveEverySite)) {
			addButton.current?.focus();
		}
	};

	const remove = async (target: Removing) => {
		removed.current = await change("remove", `${nameOf(target)} may still be allowed`, () =>
			target.kind === "site" ? onRemoveSite(target.host) : onRemoveSet(target.set.id),
		);
		setRemoving(undefined);
	};

	return (
		<section aria-labelledby={`${id}-heading`} className="flex flex-col gap-4">
			<div className="flex flex-col gap-1">
				<h2 id={`${id}-heading`}>Sites</h2>
				<p className="text-pretty text-muted-foreground">
					What your bots’ shared computer can reach. Reaching a site doesn’t let a bot use an
					account you have there.
				</p>
			</div>
			{sites?.everySite && (
				<Card role="group" aria-labelledby={`${id}-every-site`}>
					<CardPanel className="flex-row items-start gap-3 px-4 py-3">
						<span
							aria-hidden
							className="grid size-8 shrink-0 place-items-center rounded-full bg-destructive/15 text-destructive"
						>
							<HugeiconsIcon icon={Alert02Icon} className="size-4" />
						</span>
						<div className="flex min-w-0 flex-1 flex-wrap items-start gap-3">
							<div className="flex min-w-0 flex-1 basis-48 flex-col gap-0.5">
								<h3 id={`${id}-every-site`} className="text-sm font-medium">
									Every site is allowed
								</h3>
								<p className="text-caption text-pretty text-muted-foreground">
									All bots can reach any site and send files from the shared computer there. Once
									you turn this off, they reach only the sites listed here.
								</p>
							</div>
							<Button
								size="sm"
								variant="outline"
								loading={busy === "every-site"}
								disabled={busy !== undefined}
								onClick={() => void leaveEverySite()}
							>
								Turn off<span className="sr-only"> every site</span>
							</Button>
						</div>
					</CardPanel>
				</Card>
			)}
			{sites === null && <Quiet>Your sites couldn’t be loaded.</Quiet>}
			{sites === undefined && <Quiet>Loading your sites…</Quiet>}
			{empty && <Quiet>No sites yet. A bot asks you when it needs one.</Quiet>}
			{sets.length > 0 && (
				<Group id={`${id}-sets`} name="Site sets">
					{sets.map((set) => (
						<SetRow key={set.id} set={set} onRemove={() => setRemoving({ kind: "set", set })} />
					))}
				</Group>
			)}
			{sites && sites.hosts.length > 0 && (
				<Group id={`${id}-hosts`} name="Single sites">
					{sites.hosts.map((host) => {
						const within = setsWith(host);
						return (
							<Row key={host} name={host} onRemove={() => setRemoving({ kind: "site", host })}>
								<span className="font-mono text-sm wrap-anywhere">{host}</span>
								{within.length > 0 && (
									<span className="text-caption text-muted-foreground">
										Also in {named.format(within)}
									</span>
								)}
							</Row>
						);
					})}
				</Group>
			)}
			{sites && (
				<div className="flex flex-col gap-2">
					<Card>
						<CardPanel className="gap-0 py-0">
							<button
								ref={addButton}
								type="button"
								onClick={() => setAdding(true)}
								className="flex w-full cursor-pointer touch-manipulation items-center gap-3 px-4 py-3 text-start transition-[background-color] duration-150 ease-out outline-none select-none focus-visible:bg-accent [@media(hover:hover)_and_(pointer:fine)]:hover:bg-accent"
							>
								<span
									aria-hidden
									className="grid size-8 shrink-0 place-items-center rounded-lg border border-dashed border-panel-border text-muted-foreground"
								>
									<HugeiconsIcon icon={Add01Icon} />
								</span>
								<span className="font-medium">Add a site</span>
							</button>
						</CardPanel>
					</Card>
					<p
						role="status"
						data-unconfirmed={sites.computer === "unconfirmed" || undefined}
						className="text-caption text-pretty text-muted-foreground data-unconfirmed:text-destructive"
					>
						{COMPUTER[sites.computer]}
					</p>
				</div>
			)}
			<TaskSheet
				open={adding}
				onOpenChange={(open) => busy === undefined && setAdding(open)}
				title="Add a site"
				description="Every bot can reach it from the shared computer."
			>
				<AddSiteForm
					onCancel={() => setAdding(false)}
					pending={busy === "add"}
					onAdd={async (host) => {
						setBusy("add");
						const refused = await onAdd(host);
						setBusy(undefined);
						if (!refused) setAdding(false);
						return refused;
					}}
				/>
			</TaskSheet>
			<TaskSheet
				open={removing !== undefined}
				onOpenChange={(open) => !open && busy === undefined && setRemoving(undefined)}
				finalFocus={() => {
					const rowIsGone = removed.current;
					removed.current = false;
					return (rowIsGone && addButton.current) || true;
				}}
				title={removing?.kind === "set" ? "Remove this set?" : "Remove this site?"}
				description={
					removing && (
						<RemovalNote
							removing={removing}
							everySite={sites?.everySite === true}
							within={removing.kind === "site" ? setsWith(removing.host) : []}
							kept={
								removing.kind === "set"
									? (sites?.hosts ?? []).filter((host) => has(removing.set, host)).length
									: 0
							}
						/>
					)
				}
				actions={
					<>
						<Button
							variant="destructive"
							loading={busy === "remove"}
							disabled={busy !== undefined}
							onClick={() => removing && void remove(removing)}
						>
							Remove
						</Button>
						<Button
							variant="ghost"
							disabled={busy !== undefined}
							onClick={() => setRemoving(undefined)}
						>
							Cancel
						</Button>
					</>
				}
			/>
		</section>
	);
}

function RemovalNote({
	removing,
	everySite,
	within,
	kept,
}: {
	removing: Removing;
	everySite: boolean;
	within: string[];
	kept: number;
}) {
	const name = (
		<span className={cn(removing.kind === "site" && "font-mono text-[0.75rem] wrap-anywhere")}>
			{nameOf(removing)}
		</span>
	);
	if (everySite) return <>Bots can still reach {name} while every site is allowed.</>;
	if (within.length > 0) {
		return (
			<>
				Bots can still reach {name} through {named.format(within)}.
			</>
		);
	}
	if (removing.kind === "site") {
		return <>Bots lose {name} right away. The next one that needs it asks you.</>;
	}
	return (
		<>
			Bots lose the sites in {name} right away
			{kept > 0 ? ", except those you also allowed on their own" : ""}. The next one that needs one
			asks you.
		</>
	);
}

function Quiet({ children }: { children: ReactNode }) {
	return (
		<Card>
			<CardPanel className="px-4 py-3 text-caption text-muted-foreground">{children}</CardPanel>
		</Card>
	);
}

function Group({ id, name, children }: { id: string; name: string; children: ReactNode }) {
	return (
		<div role="group" aria-labelledby={id} className="flex flex-col gap-2">
			<h3 id={id} className="text-caption font-medium text-muted-foreground">
				{name}
			</h3>
			<Card>{children}</Card>
		</div>
	);
}

function Row({
	name,
	onRemove,
	children,
	below,
}: {
	name: string;
	onRemove: () => void;
	children: ReactNode;
	below?: ReactNode;
}) {
	return (
		<CardPanel className="gap-2 px-4 py-3">
			<div className="flex flex-wrap items-center gap-x-3 gap-y-2">
				<div className="flex min-w-0 flex-1 basis-40 flex-col">{children}</div>
				<Button size="sm" variant="outline" onClick={onRemove}>
					Remove<span className="sr-only"> {name}</span>
				</Button>
			</div>
			{below}
		</CardPanel>
	);
}

function SetRow({ set, onRemove }: { set: SiteSet; onRemove: () => void }) {
	const [open, setOpen] = useState(false);
	return (
		<Row
			name={set.name}
			onRemove={onRemove}
			below={
				open && (
					<p className="font-mono text-[0.75rem] leading-relaxed wrap-anywhere text-muted-foreground">
						{set.hosts.map(({ host }) => host).join(" · ")}
					</p>
				)
			}
		>
			<span className="font-medium">{set.name}</span>
			<span className="flex items-center gap-2 text-caption text-muted-foreground tabular-nums">
				{set.hosts.length} sites
				<Button
					variant="link"
					size="xs"
					className="px-0"
					aria-expanded={open}
					onClick={() => setOpen(!open)}
				>
					{open ? "Hide" : "View"}
					<span className="sr-only"> the sites in {set.name}</span>
				</Button>
			</span>
		</Row>
	);
}

function AddSiteForm({
	pending,
	onCancel,
	onAdd,
}: {
	pending: boolean;
	onCancel: () => void;
	onAdd: (host: string) => Change;
}) {
	const id = useId();
	const field = useRef<HTMLInputElement>(null);
	const [text, setText] = useState("");
	const [error, setError] = useState<string>();
	const refuse = (reason: string) => {
		setError(reason);
		if (!field.current) return;
		shake(field.current);
		field.current.focus();
	};
	return (
		<form
			noValidate
			className="flex flex-col gap-4"
			onSubmit={async (event) => {
				event.preventDefault();
				if (pending) return;
				const host = siteTyped(text);
				if (!host) return refuse("Enter one site, such as docs.example.com.");
				const refused = await onAdd(host);
				if (refused) refuse(refused);
			}}
		>
			<div className="flex flex-col gap-1.5">
				<Label htmlFor={`${id}-site`}>Site</Label>
				<Input
					ref={field}
					id={`${id}-site`}
					name="site"
					inputMode="url"
					enterKeyHint="done"
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellCheck={false}
					placeholder="docs.example.com"
					className="font-mono"
					value={text}
					onChange={(event) => {
						setText(event.target.value);
						setError(undefined);
					}}
					aria-invalid={error ? true : undefined}
					aria-describedby={`${id}-site-note`}
				/>
				<p
					id={`${id}-site-note`}
					data-error={error ? true : undefined}
					className="text-caption text-pretty text-muted-foreground data-error:text-destructive"
				>
					{error ?? "Only this exact name is allowed. example.com doesn’t cover www.example.com."}
				</p>
			</div>
			<div className="mt-2 flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch max-sm:*:data-[slot=button]:h-10">
				<Button type="submit" loading={pending}>
					Add site
				</Button>
				<Button type="button" variant="ghost" disabled={pending} onClick={onCancel}>
					Cancel
				</Button>
			</div>
		</form>
	);
}
