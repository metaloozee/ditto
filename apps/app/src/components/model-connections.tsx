import {
	Alert02Icon,
	Delete02Icon,
	MoreHorizontalIcon,
	PencilEdit02Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";

import {
	AddressField,
	ConnectProviderSheet,
	type ConnectProviderProps,
	type ConnectStart,
	failedAs,
	type FieldErrors,
	focusInvalid,
	KeyField,
	MISSING,
} from "#/components/connect-provider.tsx";
import { FieldNote } from "#/components/field-note.tsx";
import { IncludedModels, removedModel } from "#/components/included-models.tsx";
import { TaskSheet } from "#/components/model-access.tsx";
import { ModelChecklist, type ModelListing } from "#/components/model-checklist.tsx";
import {
	type ChosenModel,
	chosenName,
	type ModelGroup,
	ModelSelect,
} from "#/components/model-select.tsx";
import { ProviderTile } from "#/components/provider-mark.tsx";
import { Badge } from "#/components/ui/badge.tsx";
import { Button } from "#/components/ui/button.tsx";
import { CardPanel, Rows } from "#/components/ui/card.tsx";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "#/components/ui/dropdown-menu.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Label } from "#/components/ui/label.tsx";
import { cn } from "#/lib/cn.ts";
import { INCLUDED, type Pair } from "#/lib/model-access.ts";
import {
	type ConnectedModel,
	type ConnectFailure,
	type IncludedMonth,
	isDown,
	type ModelConnection,
	nameList,
	resetDay,
	troubleView,
} from "#/lib/model-connections.ts";

export interface ConnectionEdit {
	id: string;
	name: string;
	url: string;
	key?: string;
	models: readonly ConnectedModel[];
}

export interface EditStart {
	id: string;
	url?: string;
	models?: readonly ConnectedModel[];
	failure?: ConnectFailure;
	listed: ModelListing;
}

export interface ModelConnectionsProps extends ConnectProviderProps {
	connections: readonly ModelConnection[];
	included?: IncludedMonth;
	defaultModel: ChosenModel | undefined;
	onDefaultModelChange: (pair: Pair) => void;
	onListModels: (id: string) => Promise<ModelListing>;
	onSave: (edit: ConnectionEdit) => Promise<ConnectFailure | void>;
	onCheck: (id: string) => Promise<void>;
	onDisconnect: (id: string) => Promise<void>;
	initialConnect?: ConnectStart;
	initialEdit?: EditStart;
	initialLeaving?: string;
	initialSelectOpen?: boolean;
}

export function modelGroups(
	connections: readonly ModelConnection[],
	included?: IncludedMonth,
): ModelGroup[] {
	const own = connections.map(({ id, name, kind, models, trouble, resetsAt }): ModelGroup => ({
		connectionId: id,
		name,
		source: kind,
		models: models.map((each) => ({ id: each.id, name: each.id })),
		trouble: trouble && troubleView({ name, trouble, resetsAt }),
	}));
	if (!included) return own;
	const group: ModelGroup = {
		connectionId: INCLUDED,
		name: "Included",
		source: "included",
		models: included.models,
		trouble: included.reached
			? {
					label: "Limit reached",
					detail: `Back on ${resetDay(included.resetsAt)}.`,
					urgent: false,
				}
			: isDown(included)
				? { label: "Unavailable", detail: "Ditto keeps checking.", urgent: false }
				: undefined,
	};
	return [group, ...own];
}

export function ModelConnections({
	connections,
	included,
	defaultModel,
	onDefaultModelChange,
	onCheckKey,
	onConnect,
	onListModels,
	onSave,
	onCheck,
	onDisconnect,
	initialConnect,
	initialEdit,
	initialLeaving,
	initialSelectOpen,
}: ModelConnectionsProps) {
	const id = useId();
	const connectButton = useRef<HTMLButtonElement>(null);
	const [connecting, setConnecting] = useState({
		open: initialConnect !== undefined,
		visit: 0,
		start: initialConnect,
	});
	const [editing, setEditing] = useState(() => {
		const connection = connections.find((each) => each.id === initialEdit?.id);
		return (
			connection && {
				open: true,
				visit: 0,
				connection,
				start: initialEdit,
				listed: initialEdit?.listed ?? "none",
			}
		);
	});
	const [leaving, setLeaving] = useState(() => {
		const connection = connections.find((each) => each.id === initialLeaving);
		return connection && { open: true, connection };
	});
	const groups = modelGroups(connections, included);
	const removed =
		defaultModel?.connectionId === INCLUDED &&
		!included?.models.some((each) => each.id === defaultModel.model);
	const menuId = (connection: string) => `${id}-more-${connection}`;
	const edit = async (connection: ModelConnection) => {
		const visit = (editing?.visit ?? 0) + 1;
		setEditing({ open: true, visit, connection, start: undefined, listed: "loading" });
		const listed = await onListModels(connection.id);
		setEditing((now) => (now?.visit === visit ? { ...now, listed } : now));
	};
	const focusRow = (connection: string) => () =>
		document.getElementById(menuId(connection)) ?? connectButton.current ?? true;

	return (
		<section className="@container flex flex-col gap-6" aria-labelledby={`${id}-heading`}>
			<div className="flex flex-col gap-1">
				<h2 id={`${id}-heading`}>Model access</h2>
				<p className="text-pretty text-ink/70">
					Your bots think with these. Connecting one never changes how you sign in.
				</p>
			</div>
			{(groups.length > 0 || defaultModel) && (
				<Rows>
					<CardPanel className="grid gap-x-6 gap-y-2 px-4 @md:grid-cols-[8rem_minmax(0,1fr)] @md:items-center">
						<Label id={`${id}-default`} className="text-ink/70">
							Default model
						</Label>
						<ModelSelect
							groups={groups}
							value={defaultModel}
							onValueChange={onDefaultModelChange}
							defaultOpen={initialSelectOpen}
							invalid={removed}
							aria-labelledby={`${id}-default`}
							aria-describedby={removed ? `${id}-removed` : undefined}
						/>
						{removed && defaultModel && (
							<FieldNote
								id={`${id}-removed`}
								error={removedModel(chosenName(groups, defaultModel))}
								className="@md:col-start-2"
							/>
						)}
					</CardPanel>
				</Rows>
			)}
			{included && <IncludedModels month={included} ownModels={connections.length > 0} />}
			<div className="flex flex-col gap-3">
				{connections.length > 0 && (
					<Rows>
						{connections.map((connection) => (
							<ConnectionRow
								key={connection.id}
								connection={connection}
								menuId={menuId(connection.id)}
								onCheck={() => onCheck(connection.id)}
								onEdit={() => void edit(connection)}
								onLeave={() => setLeaving({ open: true, connection })}
							/>
						))}
					</Rows>
				)}
				<div>
					<Button
						ref={connectButton}
						variant={connections.length === 0 ? "default" : "outline"}
						className="max-md:h-10 max-md:w-full"
						onClick={() =>
							setConnecting(({ visit }) => ({ open: true, visit: visit + 1, start: undefined }))
						}
					>
						Connect a provider
					</Button>
				</div>
			</div>
			<ConnectProviderSheet
				key={`connect-${connecting.visit}`}
				open={connecting.open}
				onOpenChange={(open) => setConnecting((now) => ({ ...now, open }))}
				finalFocus={() => connectButton.current ?? true}
				start={connecting.start}
				onCheckKey={onCheckKey}
				onConnect={onConnect}
			/>
			{editing && (
				<EditConnectionSheet
					key={`edit-${editing.visit}`}
					connection={editing.connection}
					start={editing.start}
					listed={editing.listed}
					open={editing.open}
					onOpenChange={(open) => setEditing((now) => now && { ...now, open })}
					finalFocus={focusRow(editing.connection.id)}
					onSave={onSave}
				/>
			)}
			{leaving && (
				<DisconnectSheet
					name={leaving.connection.name}
					open={leaving.open}
					onOpenChange={(open) => setLeaving((now) => now && { ...now, open })}
					finalFocus={focusRow(leaving.connection.id)}
					onDisconnect={() => onDisconnect(leaving.connection.id)}
				/>
			)}
		</section>
	);
}

function ConnectionRow({
	connection,
	menuId,
	onCheck,
	onEdit,
	onLeave,
}: {
	connection: ModelConnection;
	menuId: string;
	onCheck: () => Promise<void>;
	onEdit: () => void;
	onLeave: () => void;
}) {
	const [checking, setChecking] = useState(false);
	const { kind, name, models, trouble, resetsAt } = connection;
	const view = trouble && troubleView({ name, trouble, resetsAt });
	const check = async (button: HTMLButtonElement) => {
		setChecking(true);
		try {
			await onCheck();
		} finally {
			if (document.activeElement === button) document.getElementById(menuId)?.focus();
			setChecking(false);
		}
	};
	return (
		<CardPanel className="grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 @lg:grid-cols-[2rem_minmax(0,1fr)_auto_auto]">
			<ProviderTile source={kind} />
			<div className="flex min-w-0 flex-col">
				<span className="flex flex-wrap items-center gap-x-2">
					<span className="min-w-0 font-medium">{name}</span>
					{view && (
						<Badge variant={view.urgent ? "destructive" : "secondary"}>
							{view.urgent && <HugeiconsIcon icon={Alert02Icon} data-icon="inline-start" />}
							{view.label}
						</Badge>
					)}
				</span>
				<span className="text-caption text-pretty text-ink/70">
					{view?.detail ?? nameList(models.map((each) => each.id))}
				</span>
			</div>
			{view?.fix && (
				<Button
					size="sm"
					variant={view.fix.kind === "reconnect" ? "default" : "outline"}
					className="max-md:h-10 @max-lg:col-start-2 @max-lg:row-start-2 @max-lg:justify-self-start"
					loading={checking}
					onClick={(event) =>
						view.fix?.kind === "reconnect" ? onEdit() : void check(event.currentTarget)
					}
				>
					{view.fix.label}
					<span className="sr-only"> {name}</span>
				</Button>
			)}
			<DropdownMenu>
				<DropdownMenuTrigger
					render={
						<Button
							id={menuId}
							variant="ghost"
							size="icon"
							className="col-start-3 row-start-1 -me-1 text-ink/70 max-md:size-10 @lg:col-start-4"
							aria-label={`More for ${name}`}
						/>
					}
				>
					<HugeiconsIcon icon={MoreHorizontalIcon} />
				</DropdownMenuTrigger>
				<DropdownMenuContent align="end" className="w-auto min-w-36">
					<DropdownMenuItem className="max-md:h-11" onClick={onEdit}>
						<HugeiconsIcon icon={PencilEdit02Icon} />
						Edit…
					</DropdownMenuItem>
					<DropdownMenuItem variant="destructive" className="max-md:h-11" onClick={onLeave}>
						<HugeiconsIcon icon={Delete02Icon} />
						Disconnect…
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
		</CardPanel>
	);
}

function EditConnectionSheet({
	connection,
	start,
	listed,
	open,
	onOpenChange,
	finalFocus,
	onSave,
}: {
	connection: ModelConnection;
	start?: EditStart;
	listed: ModelListing;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	finalFocus: () => HTMLElement | true;
	onSave: ModelConnectionsProps["onSave"];
}) {
	const id = useId();
	const body = useRef<HTMLFormElement>(null);
	const [name, setName] = useState(connection.name);
	const [url, setUrl] = useState(start?.url ?? connection.url);
	const [key, setKey] = useState("");
	const [models, setModels] = useState(start?.models ?? connection.models);
	const [errors, setErrors] = useState<FieldErrors>(() =>
		start?.failure ? failedAs(start.failure, connection.name, true) : {},
	);
	const [pending, setPending] = useState(false);
	const moved = url.trim() !== connection.url;
	const [keyRefused, setKeyRefused] = useState(
		connection.trouble === "ReconnectNeeded" || start?.failure === "KeyRefused",
	);
	const needsKey = moved || keyRefused;

	const refuse = (found: FieldErrors) => {
		flushSync(() => setErrors(found));
		focusInvalid(body.current);
	};
	const clear = (field: keyof FieldErrors) => setErrors((now) => ({ ...now, [field]: undefined }));
	const save = async () => {
		const missing: FieldErrors = {
			...(!url.trim() && failedAs("AddressRefused", connection.name, true)),
			...(needsKey &&
				!key.trim() && { key: moved ? "Enter the key for this address." : MISSING.key }),
			...(models.length === 0 && { model: "Keep at least one model." }),
		};
		if (Object.keys(missing).length > 0) return refuse(missing);
		setPending(true);
		try {
			const failure = await onSave({
				id: connection.id,
				name: name.trim() || connection.name,
				url: url.trim(),
				...(needsKey && { key: key.trim() }),
				models,
			});
			if (failure) {
				if (failure === "KeyRefused") setKeyRefused(true);
				return refuse(failedAs(failure, connection.name, true));
			}
			onOpenChange(false);
		} finally {
			setPending(false);
		}
	};
	return (
		<TaskSheet
			open={open}
			onOpenChange={(next) => (next || !pending) && onOpenChange(next)}
			finalFocus={finalFocus}
			initialFocus={() =>
				(needsKey && body.current?.querySelector<HTMLElement>('[type="password"]')) || true
			}
			title={`Edit ${connection.name}`}
			actions={
				<>
					<Button loading={pending} onClick={() => void save()}>
						Save
					</Button>
					<Button variant="ghost" disabled={pending} onClick={() => onOpenChange(false)}>
						Cancel
					</Button>
				</>
			}
		>
			<form
				ref={body}
				noValidate
				className="flex flex-col gap-4"
				onSubmit={(event) => {
					event.preventDefault();
					if (!pending) void save();
				}}
			>
				<div className="flex flex-col gap-2">
					<Label htmlFor={`${id}-name`}>Name</Label>
					<Input
						id={`${id}-name`}
						value={name}
						autoComplete="off"
						enterKeyHint="next"
						onChange={(event) => setName(event.target.value)}
						className="max-md:h-10"
					/>
				</div>
				<AddressField
					value={url}
					onChange={(next) => {
						setUrl(next);
						clear("url");
					}}
					error={errors.url}
				/>
				<div
					inert={!needsKey}
					className={cn(
						"-mx-1 grid transition-[grid-template-rows,opacity,margin] ease-out-strong motion-reduce:transition-none",
						needsKey
							? "-my-1 grid-rows-[1fr] duration-250"
							: "-mb-4 grid-rows-[0fr] opacity-0 duration-150",
					)}
				>
					<div className="min-h-0 overflow-hidden px-1">
						<div className="py-1">
							<KeyField
								label={moved ? "Enter the key again" : "New API key"}
								value={key}
								onChange={(next) => {
									setKey(next);
									clear("key");
								}}
								error={errors.key}
							>
								{moved
									? "Ditto only sends a key to the address you saved it for."
									: `${connection.name} no longer accepts the old one.`}
							</KeyField>
						</div>
					</div>
				</div>
				<ModelChecklist
					value={models}
					onChange={(next) => {
						setModels(next);
						clear("model");
					}}
					listed={listed}
					error={errors.model}
				/>
				<button type="submit" hidden />
			</form>
		</TaskSheet>
	);
}

function DisconnectSheet({
	name,
	open,
	onOpenChange,
	finalFocus,
	onDisconnect,
}: {
	name: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
	finalFocus: () => HTMLElement | true;
	onDisconnect: () => Promise<void>;
}) {
	const cancel = useRef<HTMLButtonElement>(null);
	const [pending, setPending] = useState(false);
	const disconnect = async () => {
		setPending(true);
		try {
			await onDisconnect();
			onOpenChange(false);
		} finally {
			setPending(false);
		}
	};
	return (
		<TaskSheet
			open={open}
			onOpenChange={(next) => (next || !pending) && onOpenChange(next)}
			finalFocus={finalFocus}
			initialFocus={() => cancel.current ?? true}
			title={`Disconnect ${name}?`}
			description="Ditto forgets this key. Bots that use it stop until you choose another model. Your other connections keep working."
			actions={
				<>
					<Button variant="destructive" loading={pending} onClick={() => void disconnect()}>
						Disconnect
					</Button>
					<Button
						ref={cancel}
						variant="ghost"
						disabled={pending}
						onClick={() => onOpenChange(false)}
					>
						Cancel
					</Button>
				</>
			}
		/>
	);
}
