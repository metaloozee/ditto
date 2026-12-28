import {
	Alert02Icon,
	ArrowDown01Icon,
	ArrowRight02Icon,
	GitPullRequestIcon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { type ReactNode, useId, useState } from "react";

import {
	type Answer,
	Head,
	LongText,
	Outcome,
	RequestCard,
	TRIED,
	useAnswer,
} from "#/components/app-requests.tsx";
import { AppTile } from "#/components/app-tile.tsx";
import { PublishedFiles } from "#/components/published-files.tsx";
import { Actions, Step } from "#/components/site-request.tsx";
import { Button, buttonVariants } from "#/components/ui/button.tsx";
import { useIsMobile } from "#/hooks/use-mobile.ts";
import { visible } from "#/lib/app-changes.ts";
import type { Decision } from "#/lib/approvals.ts";
import type { ShownApp } from "#/lib/apps.ts";
import { cn } from "#/lib/cn.ts";
import type {
	ChangedFile,
	OpenedPullRequest,
	ProposedPush,
	PushApproval,
	UncertainPush,
	WorkflowPush,
} from "#/lib/pushes.ts";
import type { UncertainAnswer } from "#/lib/tasks.ts";

const shortCommit = (commit: string) => commit.slice(0, 7);

const Mono = ({ children }: { children: ReactNode }) => (
	<span className="font-mono text-caption wrap-anywhere">{children}</span>
);

const LineCounts = ({ added, removed }: Pick<ChangedFile, "added" | "removed">) => (
	<span className="shrink-0 text-caption font-normal tabular-nums">
		<span aria-hidden>
			+{added} −{removed}
		</span>
		<span className="sr-only">
			, lines added: {added}, removed: {removed}
		</span>
	</span>
);

const FILES_SHOWN = 6;

const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

function ChangedFiles({ files }: { files: readonly ChangedFile[] }) {
	const [all, setAll] = useState(false);
	const shown = all ? files : files.slice(0, FILES_SHOWN);
	const folders = [...new Set(shown.map(({ path }) => folderOf(path)))];
	return (
		<div className="flex flex-col gap-1">
			<ul aria-label="Changed files" className="flex flex-col gap-3">
				{folders.map((folder) => (
					<li key={folder} className="flex flex-col gap-1">
						{folder && (
							<span className="font-mono text-caption wrap-anywhere text-ink/70">
								{visible(folder)}
							</span>
						)}
						<ul className={cn("flex flex-col gap-1", folder && "ps-3")}>
							{shown
								.filter(({ path }) => folderOf(path) === folder)
								.map((file) => (
									<li key={file.path} className="flex items-baseline justify-between gap-3">
										<span className="min-w-0 font-mono text-caption wrap-anywhere">
											{visible(file.path.slice(folder.length))}
										</span>
										<LineCounts {...file} />
									</li>
								))}
						</ul>
					</li>
				))}
			</ul>
			{files.length > FILES_SHOWN && (
				<Button
					variant="link"
					size="xs"
					className="min-h-9 w-fit px-0 max-md:min-h-11"
					aria-expanded={all}
					onClick={() => setAll(!all)}
				>
					{all ? "Show fewer files" : `Show all ${files.length} files`}
				</Button>
			)}
		</div>
	);
}

function Fold({ label, end, children }: { label: string; end?: ReactNode; children: ReactNode }) {
	const [open, setOpen] = useState(false);
	const id = useId();
	return (
		<div className="flex flex-col gap-1">
			<button
				type="button"
				aria-expanded={open}
				aria-controls={id}
				onClick={() => setOpen(!open)}
				className="-mx-2 flex min-h-9 cursor-pointer touch-manipulation items-center gap-2 rounded-lg px-2 text-start font-medium transition-[background-color] duration-150 ease-out outline-none select-none focus-visible:ring-3 focus-visible:ring-accent/50 max-md:min-h-11 [@media(hover:hover)_and_(pointer:fine)]:hover:bg-ink/6"
			>
				<span className="min-w-0 flex-1 wrap-anywhere">{label}</span>
				{end}
				<HugeiconsIcon
					icon={ArrowDown01Icon}
					aria-hidden
					className={cn(
						"size-4 shrink-0 text-ink/70 transition-[rotate] duration-200 ease-out-strong motion-reduce:transition-none",
						open && "rotate-180",
					)}
				/>
			</button>
			<div id={id} hidden={!open}>
				{open && children}
			</div>
		</div>
	);
}

const sum = (files: readonly ChangedFile[], side: "added" | "removed") =>
	files.reduce((total, file) => total + file[side], 0);

const Contents = ({ push }: { push: ProposedPush }) => (
	<>
		<div className="flex flex-col gap-2 rounded-lg bg-ink/6 p-3">
			<p className="font-semibold text-pretty wrap-anywhere">{visible(push.title)}</p>
			{push.body && <LongText>{visible(push.body)}</LongText>}
		</div>
		<div className="flex flex-col gap-1">
			<p className="flex flex-wrap items-center gap-x-2 gap-y-1">
				<span className="sr-only">From the branch</span>
				<Mono>{visible(push.branch)}</Mono>
				<HugeiconsIcon
					icon={ArrowRight02Icon}
					aria-hidden
					className="size-4 shrink-0 text-ink/70 rtl:rotate-180"
				/>
				<span className="sr-only">into</span>
				<Mono>{visible(push.into)}</Mono>
				<span className="ms-auto" title={push.commit}>
					<span className="sr-only">Commit </span>
					<Mono>{shortCommit(push.commit)}</Mono>
				</span>
			</p>
			<Fold
				label={push.files.length === 1 ? "1 changed file" : `${push.files.length} changed files`}
				end={<LineCounts added={sum(push.files, "added")} removed={sum(push.files, "removed")} />}
			>
				<ChangedFiles files={push.files} />
			</Fold>
		</div>
	</>
);

const SETTLED: Record<
	Exclude<PushApproval["status"], "pending">,
	{ title: string; detail: (bot: string, push: ProposedPush) => string }
> = {
	approved: {
		title: "Allowed once",
		detail: (bot) => `${bot} is pushing the branch and opening the pull request`,
	},
	used: { title: "Allowed once", detail: (_, { repository }) => repository },
	declined: {
		title: "Denied",
		detail: () => "Nothing was pushed. The work stays in the thread.",
	},
	expired: {
		title: "Expired",
		detail: () => "Nobody answered in time, so nothing was pushed. The work stays in the thread.",
	},
	withdrawn: {
		title: "Withdrawn",
		detail: () => "The thread was stopped, so nothing was pushed",
	},
	"turn-over": {
		title: "Not pushed",
		detail: () => "The thread had already ended. The work stays in the thread.",
	},
	"access-ended": {
		title: "Not pushed",
		detail: () => "Access to the repository ended first. The work stays in the thread.",
	},
	replaced: {
		title: "Replaced by a newer commit",
		detail: (_, { commit }) =>
			`The thread changed its work after asking, so ${shortCommit(commit)} can’t be pushed`,
	},
};

export function PushApprovalRequest({
	approval: { push, status },
	app,
	bot,
	bare,
	onAnswer,
}: {
	approval: PushApproval;
	app: ShownApp;
	bot: string;
	bare?: boolean;
	onAnswer: Answer<Exclude<Decision, "always">>;
}) {
	const button = useAnswer(onAnswer);
	const narrow = useIsMobile();
	const pending = status === "pending";
	return (
		<RequestCard
			label={`Approval request: ${visible(push.title)}`}
			step={pending ? "pending" : "settled"}
			bare={bare}
		>
			<Step
				head={
					pending ? (
						<Head
							mark={<AppTile app={app} />}
							title="Push and open a pull request"
							detail={push.repository}
						/>
					) : (
						<Outcome
							good={status === "approved" || status === "used"}
							title={SETTLED[status].title}
							detail={SETTLED[status].detail(bot, push)}
						/>
					)
				}
				actions={
					pending && (
						<Actions narrow={narrow}>
							<Button {...button("approve")}>Allow once</Button>
							<Button variant="ghost" className={cn(!narrow && "ms-auto")} {...button("decline")}>
								Deny
							</Button>
						</Actions>
					)
				}
			>
				{pending ? (
					<Contents push={push} />
				) : (
					status !== "replaced" && (
						<Fold label={visible(push.title)}>
							<div className="flex flex-col gap-3 pt-1">
								<Contents push={push} />
							</div>
						</Fold>
					)
				)}
			</Step>
		</RequestCard>
	);
}

export function UncertainPushRequest({
	uncertain: { push, sentAt, status },
	app,
	bare,
	onAnswer,
}: {
	uncertain: UncertainPush;
	app: ShownApp;
	bare?: boolean;
	onAnswer: Answer<UncertainAnswer>;
}) {
	const button = useAnswer(onAnswer);
	const narrow = useIsMobile();
	const isOpen = status === "checking" || status === "missing";
	return (
		<RequestCard
			label={`Uncertain push: ${visible(push.title)}`}
			step={isOpen ? "open" : status}
			bare={bare}
		>
			<Step
				head={
					isOpen ? (
						<Head
							mark={<AppTile app={app} />}
							title={status === "checking" ? "Did the push arrive?" : "The push didn’t arrive"}
							detail={push.repository}
						/>
					) : (
						<Outcome
							good={status === "once"}
							title={TRIED[status]}
							detail={
								status === "once"
									? `The same commit, ${shortCommit(push.commit)}`
									: "The work stays in the thread"
							}
						/>
					)
				}
				actions={
					status === "missing" && (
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
				{isOpen && (
					<p className="text-pretty" role="status">
						Ditto pushed at <span className="tabular-nums">{sentAt}</span> and GitHub never
						answered.{" "}
						{status === "checking"
							? "Ditto is looking for the branch on GitHub, and won’t push again until it knows."
							: "Ditto then looked on GitHub, and the branch isn’t there."}
					</p>
				)}
				<Contents push={push} />
			</Step>
		</RequestCard>
	);
}

export const WorkflowPushRefused = ({
	refused: { workflowFiles, patch },
	bot,
	bare,
}: {
	refused: WorkflowPush;
	bot: string;
	bare?: boolean;
}) => (
	<RequestCard label="Not pushed" step="refused" bare={bare}>
		<Step
			head={
				<div className="flex items-start gap-3">
					<HugeiconsIcon
						icon={Alert02Icon}
						aria-hidden
						className="relative top-0.5 size-4 shrink-0 text-danger"
					/>
					<p className="min-w-0 flex-1 font-medium text-balance">Ditto can’t push workflow files</p>
				</div>
			}
			actions={null}
		>
			<ul aria-label="Workflow files" className="flex flex-col gap-1 rounded-lg bg-ink/6 p-3">
				{workflowFiles.map((path) => (
					<li key={path}>
						<Mono>{visible(path)}</Mono>
					</li>
				))}
			</ul>
			<p className="text-pretty">
				The work is kept. Apply the patch yourself, or ask {bot} to leave{" "}
				{workflowFiles.length === 1 ? "that file" : "those files"} out.
			</p>
			<PublishedFiles files={[patch]} />
		</Step>
	</RequestCard>
);

export const PullRequestLink = ({
	pull: { repository, number, title, url },
}: {
	pull: OpenedPullRequest;
}) => (
	<a
		href={url}
		target="_blank"
		rel="noopener"
		title={title}
		className={cn(
			buttonVariants({ variant: "outline", size: "sm" }),
			"max-w-full min-w-0 gap-2 self-start rounded-full px-2 text-caption font-medium max-md:h-11 max-md:px-3",
		)}
	>
		<HugeiconsIcon icon={GitPullRequestIcon} aria-hidden className="size-3.5 text-ink/70" />
		<span className="truncate">{visible(title)}</span>
		<span className="flex max-w-1/2 shrink-0 pe-1 text-ink/70 tabular-nums">
			<span className="truncate">{` · ${repository}`}</span>
			<span className="shrink-0 whitespace-pre">{` #${number}`}</span>
		</span>
	</a>
);

export const PullRequestLinks = ({ pulls }: { pulls: readonly OpenedPullRequest[] | undefined }) =>
	pulls?.map((pull) => <PullRequestLink key={pull.url} pull={pull} />);
