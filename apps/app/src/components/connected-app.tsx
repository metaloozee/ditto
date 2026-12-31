import { Delete02Icon, MoreHorizontalIcon, PencilEdit02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useState } from "react";

import { connectedOn } from "#/components/bot-apps.tsx";
import { TaskSheet } from "#/components/model-access.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Checkbox } from "#/components/ui/checkbox.tsx";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Label } from "#/components/ui/label.tsx";
import type { TeamBot } from "#/components/workspace.tsx";
import type { AppConnection } from "#/lib/apps.ts";
import { lowerFirst } from "#/lib/apps.ts";

interface Sheet {
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

const LONGEST_NAME = 255;

export function AccountMenu({
	connection: { who, isNamedByOwner, connectedAt },
	onName,
	onDisconnect,
}: {
	connection: AppConnection;
	onName: () => void;
	onDisconnect: () => void;
}) {
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				render={
					<Button
						variant="ghost"
						size="icon"
						className="-me-1 -mt-1 text-ink/70 max-md:size-11"
						aria-label={`More for ${who ?? `the account ${lowerFirst(connectedOn(connectedAt))}`}`}
					/>
				}
			>
				<HugeiconsIcon icon={MoreHorizontalIcon} />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-auto min-w-36">
				{(!who || isNamedByOwner) && (
					<DropdownMenuItem className="max-md:h-11" onClick={onName}>
						<HugeiconsIcon icon={PencilEdit02Icon} />
						{who ? "Rename…" : "Name account…"}
					</DropdownMenuItem>
				)}
				<DropdownMenuItem variant="destructive" className="max-md:h-11" onClick={onDisconnect}>
					<HugeiconsIcon icon={Delete02Icon} />
					Disconnect…
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

export function NameStep({
	sheet,
	connection: { app, who },
	onSave,
	onLeave,
}: {
	sheet: Sheet;
	connection: AppConnection;
	onSave: (name: string) => Promise<string | undefined>;
	onLeave: () => void;
}) {
	const id = useId();
	const [name, setName] = useState(who ?? "");
	const [error, setError] = useState<string>();
	const [saving, setSaving] = useState(false);
	const save = async () => {
		const given = name.trim();
		if (given === (who ?? "")) return onLeave();
		setSaving(true);
		const reason = await onSave(given);
		setSaving(false);
		if (reason) setError(reason);
		else onLeave();
	};
	return (
		<TaskSheet
			{...sheet}
			title={who ? `Rename ${who}` : `Name this ${app.name} account`}
			actions={
				<>
					<Button key="save" type="submit" form={id} loading={saving}>
						Save
					</Button>
					<Button key="leave" variant="ghost" disabled={saving} onClick={onLeave}>
						Cancel
					</Button>
				</>
			}
		>
			<form
				id={id}
				noValidate
				className="flex flex-col gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					if (!saving) void save();
				}}
			>
				<Label htmlFor={`${id}-name`}>Account name</Label>
				<Input
					id={`${id}-name`}
					// oxlint-disable-next-line jsx-a11y/no-autofocus -- the owner just asked to type a name
					autoFocus
					value={name}
					maxLength={LONGEST_NAME}
					autoComplete="off"
					spellCheck={false}
					enterKeyHint="done"
					aria-invalid={error ? true : undefined}
					aria-describedby={error ? `${id}-error` : undefined}
					onFocus={(event) => event.target.select()}
					onChange={(event) => {
						setName(event.target.value);
						setError(undefined);
					}}
					className="max-md:h-11"
				/>
				{error && (
					<p id={`${id}-error`} role="alert" className="text-caption text-pretty text-danger">
						{error}
					</p>
				)}
			</form>
		</TaskSheet>
	);
}

export function BotsStep({
	sheet,
	title,
	team,
	on,
	isFirst = false,
	saving,
	onSave,
	onLeave,
}: {
	sheet: Sheet;
	title: string;
	team: readonly TeamBot[];
	on: readonly string[];
	isFirst?: boolean;
	saving: boolean;
	onSave: (turnedOn: readonly string[], turnedOff: readonly string[]) => void;
	onLeave: () => void;
}) {
	const id = useId();
	const [chosen, setChosen] = useState(on);
	const [onAtFirst] = useState(on);
	const order = [
		...team.filter((bot) => onAtFirst.includes(bot.id)),
		...team.filter((bot) => !onAtFirst.includes(bot.id)),
	];
	const turnedOn = team.filter((bot) => chosen.includes(bot.id) && !on.includes(bot.id));
	const turnedOff = on.filter((bot) => !chosen.includes(bot));
	const isUnchanged = turnedOn.length + turnedOff.length === 0;
	const [first] = turnedOn;
	const action =
		on.length > 0
			? "Save"
			: first
				? `Turn on for ${turnedOn.length === 1 ? first.name : `${turnedOn.length} bots`}`
				: "Choose a bot";
	return (
		<TaskSheet
			{...sheet}
			title={title}
			actions={
				<>
					<Button
						key="save"
						loading={saving}
						aria-disabled={isUnchanged || undefined}
						className="wrap-anywhere whitespace-normal aria-disabled:opacity-50"
						onClick={() => {
							if (isUnchanged) return;
							onSave(
								turnedOn.map((bot) => bot.id),
								turnedOff,
							);
						}}
					>
						{action}
					</Button>
					<Button key="leave" autoFocus variant="ghost" disabled={saving} onClick={onLeave}>
						{isFirst ? "Not now" : "Cancel"}
					</Button>
				</>
			}
		>
			<ul
				aria-label="Bots"
				className="-mx-2 flex max-h-[min(18.75rem,45dvh)] touch-manipulation flex-col overflow-y-auto overscroll-contain max-md:max-h-[min(17.875rem,38dvh)]"
			>
				{order.map((bot) => (
					<li
						key={bot.id}
						className="flex items-center gap-3 rounded-lg px-2 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-ink/6"
					>
						<label
							htmlFor={`${id}-${bot.id}`}
							className="flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-3 select-none max-md:min-h-11"
						>
							<span aria-hidden className="size-6 shrink-0 *:size-full!">
								{bot.face}
							</span>
							<span className="min-w-0 wrap-anywhere">{bot.name}</span>
						</label>
						<Checkbox
							id={`${id}-${bot.id}`}
							checked={chosen.includes(bot.id)}
							disabled={saving}
							onCheckedChange={(next) =>
								setChosen((was) =>
									next ? [...was, bot.id] : was.filter((each) => each !== bot.id),
								)
							}
							className="me-1"
						/>
					</li>
				))}
			</ul>
		</TaskSheet>
	);
}
