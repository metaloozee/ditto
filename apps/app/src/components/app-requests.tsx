import { Alert02Icon, Cancel01Icon, Delete02Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { cn } from "cn";
import { type ReactNode, useState } from "react";

import { AppTile } from "#/components/app-tile.tsx";
import { settled } from "#/components/approval-request.tsx";
import { Actions, Morph, Step } from "#/components/site-request.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Card, CardPanel } from "#/components/ui/card.tsx";
import { ConversationBubble } from "#/components/ui/conversation.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";
import type { Decision } from "#/lib/approvals.ts";
import {
	accountName,
	type AppApproval,
	type AppChange,
	type ChangeContent,
	type Field,
	type FieldValue,
	type ReconnectRequestState,
	type UncertainAppChange,
	lowerFirst,
	type ShownApp,
} from "#/lib/apps.ts";
import type { UncertainAnswer } from "#/lib/tasks.ts";
import type { TooLate } from "#/workspace-rpc.ts";

type Answer<T> = (answer: T) => Promise<string | undefined>;

function useAnswer<T>(onAnswer: Answer<T>) {
	const [busy, setBusy] = useState<T>();
	const answer = async (given: T) => {
		setBusy(given);
		const refused = await onAnswer(given);
		setBusy(undefined);
		if (refused) {
			toast({
				id: "notice-app-request",
				state: "error",
				message: "Nothing changed",
				description: refused,
			});
		}
	};
	const button = (given: T) => ({
		loading: busy === given,
		disabled: busy !== undefined,
		onClick: () => void answer(given),
	});
	return button;
}

function RequestCard({
	label,
	step,
	bare = false,
	children,
}: {
	label: string;
	step: string;
	bare?: boolean;
	children: ReactNode;
}) {
	const card = (
		<Card className="w-full" role="region" aria-label={label}>
			<CardPanel className="gap-0 py-0">
				<Morph id={step}>{children}</Morph>
			</CardPanel>
		</Card>
	);
	if (bare) return card;
	return <ConversationBubble className="w-full max-w-md">{card}</ConversationBubble>;
}

function Head({
	mark,
	title,
	detail,
	waiting = false,
}: {
	mark: ReactNode;
	title: string;
	detail: ReactNode;
	waiting?: boolean;
}) {
	return (
		<div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
			<div className="flex min-w-0 flex-1 basis-48 items-start gap-3">
				{mark}
				<div className="flex min-w-0 flex-col">
					<span className="font-medium text-pretty">{title}</span>
					<span className="text-caption text-pretty wrap-anywhere text-muted-foreground">
						{detail}
					</span>
				</div>
			</div>
			{waiting && (
				<span className="flex items-center gap-1.5 text-caption text-muted-foreground">
					<span aria-hidden className="size-1.5 rounded-full bg-signal" />
					Waiting for you
				</span>
			)}
		</div>
	);
}

function Outcome({ good, title, detail }: { good: boolean; title: string; detail: string }) {
	return (
		<div className="flex items-start gap-3">
			<span
				aria-hidden
				className={cn(
					"grid size-8 shrink-0 place-items-center rounded-full",
					good ? "bg-success/15 text-success" : "bg-muted text-muted-foreground",
				)}
			>
				<HugeiconsIcon icon={good ? Tick02Icon : Cancel01Icon} className="size-4" />
			</span>
			<div className="flex min-w-0 flex-1 flex-col gap-0.5" role="status">
				<p className="font-medium text-balance">{title}</p>
				<p className="text-caption text-pretty wrap-anywhere text-muted-foreground">{detail}</p>
			</div>
		</div>
	);
}

const AlertMark = ({ icon, bad }: { icon: typeof Alert02Icon; bad?: boolean }) => (
	<span
		aria-hidden
		className={cn(
			"grid size-8 shrink-0 place-items-center rounded-lg",
			bad ? "bg-destructive/15 text-destructive" : "bg-muted text-muted-foreground",
		)}
	>
		<HugeiconsIcon icon={icon} className="size-4" />
	</span>
);

const Note = ({ children }: { children: ReactNode }) => (
	<p className="flex items-start gap-1.5 text-caption text-pretty text-muted-foreground">
		<HugeiconsIcon icon={Alert02Icon} aria-hidden className="mt-0.5 size-3.5 shrink-0" />
		{children}
	</p>
);

const Muted = ({ children }: { children: ReactNode }) => (
	<p className="text-pretty text-muted-foreground">{children}</p>
);

export type ReconnectAnswer = "reconnect" | "not-now";

export function ReconnectRequest({
	request: { app, who, status, signedInAs },
	bot,
	bare,
	onAnswer,
	onOpenApps,
}: {
	request: ReconnectRequestState;
	bot: string;
	bare?: boolean;
	onAnswer: Answer<ReconnectAnswer>;
	onOpenApps?: () => void;
}) {
	const button = useAnswer(onAnswer);
	const narrow = useIsMobile();
	const account = who ?? `your ${app.name} account`;
	const outcomes = {
		reconnected: {
			good: true,
			title: `${app.name} is reconnected`,
			detail: `${account} · ${bot} is carrying on`,
		},
		different: {
			good: false,
			title: "That’s a different account",
			detail: `You signed in as ${signedInAs ?? "another account"}, not ${account}. It’s connected, and off for every bot. Switch it on in ${bot}’s settings to use it.`,
		},
		declined: { good: false, title: "Not now", detail: `${bot} carries on without ${app.name}` },
	};
	return (
		<RequestCard label={`Sign in to ${app.name} again`} step={status} bare={bare}>
			<Step
				head={
					status === "waiting" ? (
						<Head
							waiting
							mark={<AppTile app={app} />}
							title={`Sign in to ${app.name} again`}
							detail={account}
						/>
					) : (
						<Outcome {...outcomes[status]} />
					)
				}
				actions={
					status === "waiting" ? (
						<Actions narrow={narrow}>
							<Button {...button("reconnect")}>Reconnect</Button>
							<Button variant="ghost" className={cn(!narrow && "ms-auto")} {...button("not-now")}>
								Not now
							</Button>
						</Actions>
					) : (
						status === "different" &&
						onOpenApps && (
							<Actions narrow={narrow}>
								<Button variant="outline" onClick={onOpenApps}>
									Open {bot}’s apps
								</Button>
							</Actions>
						)
					)
				}
			>
				{status === "waiting" && (
					<Muted>
						{app.name} stopped accepting Ditto’s access. {bot} waits here and carries on once you’re
						back. Reconnecting doesn’t approve anything else.
					</Muted>
				)}
			</Step>
		</RequestCard>
	);
}

export function MissingApp({
	app,
	bot,
	accounts,
	onOpen,
}: {
	app: ShownApp;
	bot: string;
	accounts: number;
	onOpen: () => void;
}) {
	const narrow = useIsMobile();
	return (
		<RequestCard label={`${bot} doesn’t have ${app.name}`} step="missing">
			<Step
				head={
					<Head
						mark={<AppTile app={app} />}
						title={`${bot} doesn’t have ${app.name}`}
						detail={
							accounts === 0
								? "You haven’t connected it"
								: `You have ${accounts} ${app.name} ${accounts === 1 ? "account" : "accounts"} connected`
						}
					/>
				}
				actions={
					<Actions narrow={narrow}>
						<Button variant="outline" onClick={onOpen}>
							{accounts === 0 ? `Connect ${app.name}` : `Open ${bot}’s apps`}
						</Button>
					</Actions>
				}
			>
				<Muted>
					{accounts === 0
						? `Connect it, switch it on for ${bot}, then ask again.`
						: `Switch one on for ${bot}, then ask again.`}
				</Muted>
			</Step>
		</RequestCard>
	);
}

export function ModelWithoutApps({
	model,
	app,
	bot,
	onChoose,
}: {
	model: string;
	app: ShownApp;
	bot: string;
	onChoose: () => void;
}) {
	const narrow = useIsMobile();
	return (
		<RequestCard label={`${model} can’t use apps`} step="model">
			<Step
				head={
					<Head
						mark={<AlertMark icon={Alert02Icon} />}
						title={`${model} can’t use apps`}
						detail={`${bot}’s model`}
					/>
				}
				actions={
					<Actions narrow={narrow}>
						<Button variant="outline" onClick={onChoose}>
							Choose another model
						</Button>
					</Actions>
				}
			>
				<Muted>
					{bot} needs a model that can work with apps to use {app.name}.
				</Muted>
			</Step>
		</RequestCard>
	);
}

const WHY_IT_ASKS: Record<AppChange["effect"], string | undefined> = {
	change: undefined,
	unmarked: "Ditto can’t tell how risky this action is, so it asks every time.",
	delete: "This can’t be undone from Ditto. Deleting asks every time.",
};

const using = ({ app, who }: AppChange) => (who ? `${app.name}, ${who}` : accountName({ app }));

const NOT_SENT: Record<TooLate, (bot: string) => string> = {
	"turn-over": (bot) => `${bot}’s reply had already ended`,
	"access-ended": (bot) => `${bot} lost its access first`,
};

export function AppApprovalRequest({
	approval,
	bot,
	bare,
	onAnswer,
}: {
	approval: AppApproval;
	bot: string;
	bare?: boolean;
	onAnswer: Answer<Decision>;
}) {
	const { change, status, always, tooLate } = approval;
	const { app, action, effect } = change;
	const button = useAnswer(onAnswer);
	const narrow = useIsMobile();
	const pending = status === "pending";
	const outcome = tooLate
		? { title: "Not sent", detail: NOT_SENT[tooLate](bot), tone: "declined" }
		: settled({ status, always });
	return (
		<RequestCard label={`Approval request: ${action}`} step={tooLate ?? status} bare={bare}>
			<Step
				head={
					pending ? (
						<Head
							waiting
							mark={
								effect === "delete" ? <AlertMark bad icon={Delete02Icon} /> : <AppTile app={app} />
							}
							title={action}
							detail={using(change)}
						/>
					) : (
						<Outcome
							good={outcome.tone === "allowed"}
							title={`${outcome.title}: ${lowerFirst(action)}`}
							detail={
								outcome.tone === "declined"
									? `${outcome.detail}. Nothing changed in ${app.name}.${tooLate ? " Ask again if you still want it." : ""}${always ? " You also chose to always allow it. See Apps." : ""}`
									: always
										? change.content.kind === "email"
											? "After reading an app, a bot still asks before it sends one. Change that under Apps."
											: "Ditto asks again only when something looks off. Change that under Apps."
										: `${using(change)} · ${bot} is carrying on`
							}
						/>
					)
				}
				actions={
					pending && (
						<Actions narrow={narrow}>
							<Button {...button("approve")}>Allow once</Button>
							{effect === "change" && (
								<Button variant="outline" {...button("always")}>
									Always allow
								</Button>
							)}
							<Button variant="ghost" className={cn(!narrow && "ms-auto")} {...button("decline")}>
								Deny
							</Button>
						</Actions>
					)
				}
			>
				<Content app={app} content={change.content} />
				{pending && WHY_IT_ASKS[effect] && <Note>{WHY_IT_ASKS[effect]}</Note>}
			</Step>
		</RequestCard>
	);
}

const TRIED = {
	once: "You allowed one more try",
	declined: "You chose not to try again",
	expired: "Nobody answered in time, so it wasn’t tried again",
	"turn-over": "It wasn’t tried again, because the reply had already ended",
	"access-ended": "It wasn’t tried again, because access ended first",
};

export function UncertainAppRequest({
	uncertain: { change, sentAt, risk, status },
	bare,
	onAnswer,
}: {
	uncertain: UncertainAppChange;
	bare?: boolean;
	onAnswer: Answer<UncertainAnswer>;
}) {
	const { app, action } = change;
	const button = useAnswer(onAnswer);
	const narrow = useIsMobile();
	const waiting = status === "waiting";
	return (
		<RequestCard label={`Uncertain: ${action}`} step={status} bare={bare}>
			<Step
				head={
					waiting ? (
						<Head
							waiting
							mark={<AppTile app={app} />}
							title={`${action}: did it happen?`}
							detail={using(change)}
						/>
					) : (
						<Outcome good={status === "once"} title={TRIED[status]} detail={using(change)} />
					)
				}
				actions={
					waiting && (
						<Actions narrow={narrow}>
							<Button variant="secondary" {...button("once")}>
								Try once more
							</Button>
							<Button variant="outline" {...button("declined")}>
								Don’t try again
							</Button>
						</Actions>
					)
				}
			>
				<p className="text-pretty">
					Ditto sent this at <span className="tabular-nums">{sentAt}</span> and {app.name} never
					answered. It may already have happened.
				</p>
				<Content app={app} content={change.content} />
				{waiting && (
					<p className="font-medium text-pretty">
						Check in {app.name} first. Ditto can’t look it up, and {risk}
					</p>
				)}
			</Step>
		</RequestCard>
	);
}

export function Content({ app, content }: { app: ShownApp; content: ChangeContent }) {
	if (content.kind === "email") return <Email app={app} email={content} />;
	return <Record app={app} record={content} />;
}

const MayAddMore = ({ app }: { app: ShownApp }) => (
	<Note>{app.name} may add settings of its own that Ditto can’t show.</Note>
);

const SentEmpty = ({ names }: { names: readonly string[] }) => (
	<p className="text-caption text-pretty text-muted-foreground">Sent empty: {names.join(", ")}</p>
);

const EmptyByDefault = ({ names }: { names: readonly string[] }) => (
	<p className="text-caption text-pretty text-muted-foreground">
		Not set, and empty by default: {names.join(", ")}
	</p>
);

function Email({
	app,
	email,
}: {
	app: ShownApp;
	email: Extract<ChangeContent, { kind: "email" }>;
}) {
	return (
		<div className="flex flex-col gap-3 rounded-lg bg-muted p-3">
			<div className="flex flex-col gap-1">
				<p className="font-semibold text-pretty whitespace-pre-wrap wrap-anywhere">
					{email.subject}
				</p>
				<p className="text-caption wrap-anywhere text-muted-foreground">
					To {email.to}
					{email.cc && (
						<>
							<br />
							Cc {email.cc}
						</>
					)}
					{email.bcc && (
						<>
							<br />
							Bcc {email.bcc}
						</>
					)}
				</p>
			</div>
			<LongText>{email.body}</LongText>
			{email.others && email.others.length > 0 && <Fields fields={email.others} />}
			{email.empty && <SentEmpty names={email.empty} />}
			{email.emptyDefaults && <EmptyByDefault names={email.emptyDefaults} />}
			{email.mayAddMore && <MayAddMore app={app} />}
		</div>
	);
}

const FOLDED_FROM = 90;

function LongText({ children }: { children: string }) {
	const [open, setOpen] = useState(false);
	const words = children.trim().split(/\s+/).length;
	const text = <p className="text-pretty whitespace-pre-wrap wrap-anywhere">{children}</p>;
	if (words < FOLDED_FROM) return text;
	return (
		<div className="flex flex-col items-start gap-1">
			<div
				className={cn(
					"w-full",
					!open &&
						"max-h-36 overflow-hidden mask-[linear-gradient(black_calc(100%-3rem),transparent)]",
				)}
			>
				{text}
			</div>
			<Button
				variant="link"
				size="xs"
				className="min-h-9 w-fit px-0 max-md:min-h-11"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
			>
				{open ? "Show less" : `Show all ${words} words`}
			</Button>
		</div>
	);
}

function Shown({ value }: { value: FieldValue }) {
	if (typeof value === "boolean") {
		return (
			<span className="inline-flex items-center gap-1">
				<HugeiconsIcon
					icon={value ? Tick02Icon : Cancel01Icon}
					aria-hidden
					className="size-3.5 text-muted-foreground"
				/>
				{value ? "Yes" : "No"}
			</span>
		);
	}
	if (typeof value === "string" || typeof value === "number") {
		return <span className="whitespace-pre-wrap wrap-anywhere tabular-nums">{value}</span>;
	}
	return (
		<span className="flex flex-wrap gap-1">
			{value.map((each, index) => (
				<span
					key={`${index} ${each}`}
					className="rounded-md bg-foreground/8 px-1.5 py-0.5 font-mono text-[0.75rem] font-normal whitespace-pre-wrap wrap-anywhere"
				>
					{each}
				</span>
			))}
		</span>
	);
}

function Fields({ fields }: { fields: readonly Field[] }) {
	return (
		<dl className="flex flex-col gap-1.5">
			{fields.map(([name, value]) => (
				<div key={name} className="flex flex-wrap items-baseline justify-between gap-x-4">
					<dt>{name}</dt>
					<dd className="font-medium">
						<Shown value={value} />
					</dd>
				</div>
			))}
		</dl>
	);
}

function Record({
	app,
	record: { place, object, body, groups = [], empty = [], emptyDefaults = [], mayAddMore },
}: {
	app: ShownApp;
	record: Extract<ChangeContent, { kind: "record" }>;
}) {
	return (
		<div className="flex flex-col divide-y divide-panel-border overflow-hidden rounded-lg border border-panel-border">
			<p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 bg-muted px-3 py-2">
				<AppTile app={app} size={20} className="me-0.5" />
				<span className="wrap-anywhere text-muted-foreground">{place}</span>
				{object && (
					<>
						<span aria-hidden className="text-muted-foreground">
							/
						</span>
						<span className="font-medium wrap-anywhere">{object}</span>
					</>
				)}
			</p>
			{body && (
				<div className="p-3">
					<LongText>{body}</LongText>
				</div>
			)}
			{groups.map(({ title, fields }) => (
				<section key={title} aria-label={title} className="flex flex-col gap-1.5 p-3">
					<h4 className="text-caption font-medium text-muted-foreground">{title}</h4>
					<Fields fields={fields} />
				</section>
			))}
			{empty.length > 0 && (
				<div className="px-3 py-2">
					<SentEmpty names={empty} />
				</div>
			)}
			{emptyDefaults.length > 0 && (
				<div className="px-3 py-2">
					<EmptyByDefault names={emptyDefaults} />
				</div>
			)}
			{mayAddMore && (
				<div className="px-3 py-2">
					<MayAddMore app={app} />
				</div>
			)}
		</div>
	);
}
