import { Add01Icon, LockPasswordIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import { useId, useRef, useState } from "react";

import { shake } from "#/components/auth.tsx";
import { TaskSheet } from "#/components/model-access.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Label } from "#/components/ui/label.tsx";
import { originOf, type SavedLogin } from "#/lib/saved-logins-api.ts";

const savedOn = (at: string) =>
	`Saved ${new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;

/**
 * Settings: the logins a bot may fill for the owner (ADR-0015), by site. Only the site and when
 * it was saved are ever shown again; Ditto asks before each fill.
 */
export function SavedLoginsSection({
	logins,
	onSave,
	onRemove,
	initialAdding = false,
}: {
	/** Null while they load, or when they couldn't be read. */
	logins: readonly SavedLogin[] | null;
	/** Answers why the login wasn't saved, or nothing once it was. */
	onSave: (login: { origin: string; username: string; password: string }) => Promise<string | void>;
	onRemove: (origin: string) => void;
	/** For `/design`: open on the add dialog. */
	initialAdding?: boolean;
}) {
	const id = useId();
	const [adding, setAdding] = useState(initialAdding);
	const [removing, setRemoving] = useState<string>();
	const host = (origin: string) => new URL(origin).host;
	return (
		<section aria-labelledby={`${id}-heading`} className="flex flex-col gap-4">
			<div className="flex flex-col gap-1">
				<h2 id={`${id}-heading`}>Saved logins</h2>
				<p className="text-pretty text-muted-foreground">
					Bots fill these only on their own site, and never see them. Ditto asks you before each
					fill.
				</p>
			</div>
			<Card>
				{logins?.map((login) => (
					<CardPanel
						key={login.origin}
						className="flex-row flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3"
					>
						<Tile />
						<div className="flex min-w-0 flex-1 basis-40 flex-col">
							<span className="truncate font-medium" title={login.origin}>
								{host(login.origin)}
							</span>
							<span className="text-caption text-muted-foreground tabular-nums">
								{savedOn(login.savedAt)}
							</span>
						</div>
						<Button size="sm" variant="outline" onClick={() => setRemoving(login.origin)}>
							Remove<span className="sr-only"> the login for {host(login.origin)}</span>
						</Button>
					</CardPanel>
				))}
				{logins === null && (
					<CardPanel className="px-4 py-3 text-caption text-muted-foreground">
						Your saved logins couldn’t be loaded.
					</CardPanel>
				)}
				<CardPanel className="gap-0 py-0">
					<button
						type="button"
						onClick={() => setAdding(true)}
						className="flex w-full cursor-pointer touch-manipulation items-center gap-3 px-4 py-3 text-start transition-[background-color] duration-150 ease-out outline-none select-none focus-visible:bg-accent [@media(hover:hover)_and_(pointer:fine)]:hover:bg-accent"
					>
						<Tile add />
						<span className="font-medium">Add a login</span>
					</button>
				</CardPanel>
			</Card>
			<TaskSheet
				open={adding}
				onOpenChange={setAdding}
				title="Add a login"
				description="Ditto keeps it encrypted. A bot can fill it only on this site, and you’re asked first."
			>
				<AddLoginForm
					onCancel={() => setAdding(false)}
					onSave={async (login) => {
						const refused = await onSave(login);
						if (!refused) setAdding(false);
						return refused;
					}}
				/>
			</TaskSheet>
			<TaskSheet
				open={removing !== undefined}
				onOpenChange={(open) => !open && setRemoving(undefined)}
				title={removing ? `Remove the login for ${host(removing)}?` : ""}
				description="Ditto forgets it. Bots can’t fill it again until you add it back."
				actions={
					<>
						<Button
							variant="destructive"
							onClick={() => {
								if (removing) onRemove(removing);
								setRemoving(undefined);
							}}
						>
							Remove
						</Button>
						<Button variant="ghost" onClick={() => setRemoving(undefined)}>
							Cancel
						</Button>
					</>
				}
			/>
		</section>
	);
}

function Tile({ add = false }: { add?: boolean }) {
	return (
		<span
			aria-hidden
			className={cn(
				"grid size-8 shrink-0 place-items-center rounded-lg border text-muted-foreground",
				add ? "border-dashed border-panel-border" : "border-panel-border bg-card",
			)}
		>
			<HugeiconsIcon icon={add ? Add01Icon : LockPasswordIcon} />
		</span>
	);
}

function AddLoginForm({
	onCancel,
	onSave,
}: {
	onCancel: () => void;
	onSave: (login: { origin: string; username: string; password: string }) => Promise<string | void>;
}) {
	const id = useId();
	const siteField = useRef<HTMLInputElement>(null);
	const passwordField = useRef<HTMLInputElement>(null);
	const [site, setSite] = useState("");
	const [username, setUsername] = useState("");
	const [password, setPassword] = useState("");
	const [attempted, setAttempted] = useState(false);
	const [pending, setPending] = useState(false);
	/** Why the last login sent wasn't saved, until the form changes. */
	const [refused, setRefused] = useState<string>();
	const origin = originOf(site);
	const siteError =
		attempted && !origin ? "Use the site’s address, like accounts.example.com." : undefined;
	const passwordError = attempted && !password ? "Enter the password." : undefined;
	const refocus = (field: HTMLInputElement | null) => {
		if (!field) return;
		shake(field);
		field.focus();
	};
	const changed = () => setRefused(undefined);
	return (
		<form
			noValidate
			className="flex flex-col gap-4"
			onSubmit={async (event) => {
				event.preventDefault();
				setAttempted(true);
				if (!origin) return refocus(siteField.current);
				if (!password) return refocus(passwordField.current);
				setPending(true);
				try {
					const reason = await onSave({ origin, username, password });
					if (reason) {
						setRefused(reason);
						refocus(siteField.current);
					}
				} finally {
					setPending(false);
				}
			}}
		>
			<div className="flex flex-col gap-1.5">
				<Label htmlFor={`${id}-site`}>Site</Label>
				<Input
					ref={siteField}
					id={`${id}-site`}
					name="site"
					inputMode="url"
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellCheck={false}
					placeholder="accounts.example.com"
					value={site}
					onChange={(event) => {
						setSite(event.target.value);
						changed();
					}}
					aria-invalid={siteError || refused ? true : undefined}
					aria-describedby={`${id}-site-note`}
				/>
				<p
					id={`${id}-site-note`}
					className={cn(
						"text-caption text-pretty",
						siteError || refused ? "text-destructive" : "text-muted-foreground",
					)}
				>
					{siteError ?? refused ?? (origin ? `Fills only on ${origin}` : "Its https address.")}
				</p>
			</div>
			<div className="flex flex-col gap-1.5">
				<Label htmlFor={`${id}-username`}>Username or email</Label>
				<Input
					id={`${id}-username`}
					name="username"
					autoComplete="off"
					autoCapitalize="none"
					autoCorrect="off"
					spellCheck={false}
					value={username}
					onChange={(event) => {
						setUsername(event.target.value);
						changed();
					}}
				/>
			</div>
			<div className="flex flex-col gap-1.5">
				<Label htmlFor={`${id}-password`}>Password</Label>
				<Input
					ref={passwordField}
					id={`${id}-password`}
					name="password"
					type="password"
					autoComplete="new-password"
					className="font-mono"
					value={password}
					onChange={(event) => {
						setPassword(event.target.value);
						changed();
					}}
					aria-invalid={passwordError ? true : undefined}
					aria-describedby={passwordError ? `${id}-password-note` : undefined}
				/>
				{passwordError && (
					<p id={`${id}-password-note`} className="text-caption text-destructive">
						{passwordError}
					</p>
				)}
			</div>
			<div className="mt-2 flex flex-wrap items-center gap-2 max-sm:flex-col max-sm:items-stretch max-sm:*:data-[slot=button]:h-10">
				<Button type="submit" loading={pending}>
					Save login
				</Button>
				<Button type="button" variant="ghost" onClick={onCancel}>
					Cancel
				</Button>
			</div>
		</form>
	);
}
