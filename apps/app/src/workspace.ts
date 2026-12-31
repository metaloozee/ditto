import { Container } from "@cloudflare/containers";
import { env as deployment } from "cloudflare:workers";
import { and, eq, ne, notInArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as z from "zod/mini";

import {
	AppAccess,
	type ChosenRepository,
	type EndedAccess,
	sameName as isSameRepository,
} from "./app-access.ts";
import { appNamed, isActionName } from "./app-actions.ts";
import { AppCalls, type ProposedChange } from "./app-calls.ts";
import { AppReconnects } from "./app-reconnects.ts";
import { partOf } from "./app-results.ts";
import type {
	AppOrder,
	AppRead,
	AppRefusal,
	BotApps,
	FoundActions,
	MissingApp,
	UsableApp,
} from "./app-rpc.ts";
import { BOT_ERASED } from "./bot-rpc.ts";
import type { Fact, FactChange, FactEdit, MovedFact, ScheduleView, Turn } from "./bot-rpc.ts";
import { CodeOnComputer } from "./code-on-computer.ts";
import { type CommandWait, CommandWaits, type OwedCommandEnd } from "./command-waits.ts";
import { ComputerLifetime } from "./computer-lifetime.ts";
import { workspaceBot } from "./db/workspace-schema.ts";
import { approvalAsShown, DeskFeed, siteAsShown } from "./desk-feed.ts";
import { sha256Hex } from "./digest.ts";
import {
	type AppDispatch,
	type Dispatch,
	Dispatches,
	effectOf,
	isAppDispatch,
	isPushDispatch,
	isShellDispatch,
	type PushDispatch,
	type ShellDispatch,
} from "./dispatches.ts";
import { gitHubWeb, hasGitHubApp } from "./github-app.ts";
import {
	alwaysAsksAfterReading,
	identityOf,
	isActionKind,
	isInAccount,
	isRuledKind,
	mayBeAlwaysAllowed,
	readAnswer,
	sameArguments,
	type StoredAnswer,
	unhandledKind,
} from "./lib/actions.ts";
import { argumentsOf, labelOf } from "./lib/apps.ts";
import type { AuthEnv } from "./lib/auth.ts";
import { isNewsAfter } from "./lib/bot-activity.ts";
import { exactHost } from "./lib/hosts.ts";
import { argumentsAsSent } from "./lib/outgoing-mail.ts";
import { timeZoneNamed } from "./lib/schedule-times.ts";
import { SITE_SETS, siteSetHosts } from "./lib/site-sets.ts";
import { type LostAck, testStageOnly } from "./lib/test-stage.ts";
import { publishedObjects } from "./lib/workspace-files.server.ts";
import { fileKey, publishedLink, requestedFileKey } from "./lib/workspace-files.ts";
import {
	type ApprovedPush,
	type GitAnswer,
	type GitAsk,
	type GitRefusal,
	INTERCEPTED_ADDRESS,
	isWhatWasApproved,
	passGitRequest,
	PRIVATE_GIT_HOST,
	whyGitRefused,
} from "./private-git.ts";
import {
	inspectionCommand,
	patchCommand,
	patchName,
	type PullRequestAsked,
	pushCommand,
	readInspection,
	readPullRequestAsked,
	refusalIn,
} from "./pull-requests.ts";
import { MAX_SCHEDULES } from "./schedules.ts";
import { SharedProfile } from "./shared-profile.ts";
import { type FileText, stillRequired, unmet, unproven } from "./task-check.ts";
import {
	type Delivery,
	type Draft,
	isFinal,
	STOPPED_BY_OWNER,
	Tasks,
	type Watched,
} from "./tasks.ts";
import { Threads } from "./threads.ts";
import { Timeline } from "./timeline.ts";
import { type WorkThreadFolder, WorkThreads } from "./work-threads.ts";
import {
	type ActedOnScreen,
	answeredViaSchema,
	BOT_NAME_LENGTH,
	THREAD_NAME_LENGTH,
	BOT_ROLE_LENGTH,
	type BotOrder,
	COMMAND_SECONDS,
	MAX_REVIVALS,
	MAX_TASK_DEPTH,
	MAX_SPECIALISTS,
	MISSING_LENGTH,
	oneLine,
	READ_LENGTH,
	SCREEN_KEYS,
	SCREEN_LIMITS,
	SCREEN_SIZE,
	TASK_QUIET_MS,
	type ScreenAction,
	WORK_THREAD_NAME,
} from "./workspace-rpc.ts";
import type {
	ActionApproval,
	ActionRule,
	AnsweredAction,
	AppAction,
	AppCallCheck,
	AppChangeAction,
	ApprovedSites,
	SiteChoice,
	AskedToReconnect,
	AssignOrder,
	BlockedKind,
	BlockedSite,
	BlockedSource,
	CheckOutcome,
	ChangeOutcome,
	ChangeStanding,
	ChiefOfStaff,
	CommandEnd,
	ComputerBusy,
	ComputerPolicy,
	ComputerStatus,
	DelegatedTask,
	EndedTurn,
	FilesBackup,
	FilesRestore,
	FilesUnsaved,
	Finding,
	GatedAction,
	GatedOutcome,
	HeldScreen,
	InstructionOrder,
	ScreenWait,
	IsolationCheck,
	IsolationReport,
	Judgement,
	Member,
	NewRule,
	NotRun,
	OpenedPage,
	OpenFaults,
	OpenedWorkspace,
	OrderingTurn,
	OwnerWait,
	ProposedResult,
	SaidToBot,
	GroupThreadRecord,
	ThreadEntry,
	ThreadRefused,
	ThreadReply,
	ThreadRead,
	ThreadView,
	TimelineRead,
	IsolationFailure,
	NetworkStatus,
	PublishOutcome,
	PushAction,
	PushOutcome,
	ReadPart,
	ReviewNeeded,
	ReconnectRequest,
	Reconnected,
	ReadSiteList,
	RuledKind,
	TooLate,
	AccountAction,
	ActionOf,
	RuleTarget,
	Deletion,
	SentAction,
	ShellAction,
	ShellJob,
	SiteAnswer,
	SitesAdded,
	TaskAction,
	TaskFile,
	TaskView,
	TeamSchedules,
	WorkThreadView,
	Team,
	StopLoss,
	BotActivity,
	HandedOn,
	HeldSchedules,
	SchedulesOfBot,
	DeskSchedule,
	ReadPosition,
	UnfinishedTask,
	Verdict,
	WorkThreadOrder,
	WorkspaceRpc,
} from "./workspace-rpc.ts";

const CONTROL_PORT = 8081;
const POLICY_PORT = 8083;
const VIEW_PORT = 6081;
const MOST_SCREENS = 8;
const SCREEN_IDLE_MS = 5 * 60_000;
const SCREEN_WAIT_SILENT_MS = 15_000;
const SHELL_PORT = 8085;
const READY_TIMEOUT_MS = 180_000;
const IDLE_SECONDS = 5 * 60;
const CHECKPOINT_SECONDS = 60;
const FILES_KEPT = "filesBackup:";
const FILES_UNSAVED = "filesUnsaved";
const DELETED = "deletedBot:";
const ACTIVITY = "activity:";
const READ_POSITION = "readPosition:";
const SCHEDULES = "schedules:";
const isUnread = ({ wrote, read }: ReadPosition) => wrote > read;
const hasEnded = ({ status }: BotActivity) =>
	status === "completed" || status === "failed" || status === "stopped";
const REMOVE_FOLDER_MS = 30_000;
const RESTORE_ATTEMPTS = 2;
const BACKUPS_BEFORE_STOP = 2;
const MAX_PUBLISHED_PATH = 1_000;
const MAX_PUBLISHED_BYTES = 100 * 1024 ** 2;
const MAX_CHECKED_BYTES = 2 * 1024 ** 2;
const MAX_EVIDENCE_BYTES = 8 * 1024 ** 2;

const NOT_A_MEMBER = "This bot is not a member of the workspace.";
const TURN_WAS_STOPPED = "The owner stopped this turn, so nothing more is handed on.";
const NO_RESULT = "There is no result to check in this turn.";

const MAX_BACKUP_BYTES = 4 * 1024 ** 3;
const PUBLISHED_TYPES: Record<string, string> = {
	csv: "text/csv",
	html: "text/html",
	json: "application/json",
	md: "text/markdown",
	pdf: "application/pdf",
	png: "image/png",
	jpg: "image/jpeg",
	jpeg: "image/jpeg",
	txt: "text/plain",
};
const contentTypeOf = (name: string) =>
	PUBLISHED_TYPES[name.split(".").at(-1)?.toLowerCase() ?? ""] ?? "application/octet-stream";
const MAX_HOSTS = 200;
const FINISHED_FOLDER_MS = 7 * 24 * 60 * 60_000;
const REMOVE_AGAIN_MS = 60 * 60_000;
const ISOLATION_ATTEMPTS = 3;
const ISOLATION_RETRY_MS = 1_000;

export interface Instance {
	readonly running: boolean;
	start(policy: ComputerPolicy): Promise<void>;
	destroy(): Promise<void>;
	control(path: string, init?: RequestInit): Promise<Response>;
	shell(path: string, init?: RequestInit): Promise<Response>;
	policy(policy: ComputerPolicy): Promise<Response>;
	blocked(started: string | null, after: number): Promise<Response>;
	reached(started: string | null, after: number): Promise<Response>;
	busy(): Promise<boolean>;
	view(screen: number): Promise<Response>;
	files(bot: string, since: string | null, signal: AbortSignal): Promise<WorkingFiles | null>;
	restoreFiles(bot: string, archive: ReadableStream<Uint8Array>, bytes: number): Promise<void>;
	removeFiles(bot: string): Promise<void>;
}

type BarredFromComputer = { refused: "not-a-member" | "cancelled" } | ComputerBusy;

type Cleanup = "commands" | "list" | "object" | "threads" | "files";

interface DeletedBot extends Member {
	deletedAt: string;
	left: Cleanup[];
	workThreads?: string[];
}

interface WorkingFiles {
	fingerprint: string;
	archive: { body: ReadableStream<Uint8Array>; bytes: number } | null;
}

interface KeptFiles extends Omit<FilesBackup, "bot"> {
	fingerprint: string;
}

function sized(
	body: ReadableStream<Uint8Array>,
	bytes: number,
	signal?: AbortSignal,
): ReadableStream<Uint8Array> {
	const { readable, writable } = new FixedLengthStream(bytes);
	body.pipeTo(writable, { signal }).catch(() => {});
	return readable;
}

function relay(upgraded: Response): Response {
	const upstream = upgraded.webSocket;
	if (!upstream) return new Response("The screen refused the upgrade", { status: 502 });
	const { 0: client, 1: server } = new WebSocketPair();
	upstream.accept();
	server.accept();
	const end = (socket: WebSocket, code: number, reason: string) => {
		try {
			socket.close(code, reason);
		} catch {}
	};
	const pipe = (from: WebSocket, to: WebSocket) => {
		let sending = Promise.resolve();
		from.addEventListener("message", ({ data }) => {
			sending = sending.then(async () => {
				try {
					to.send(data instanceof Blob ? await data.arrayBuffer() : data);
				} catch {
					end(from, 1011, "The other side closed");
				}
			});
		});
		from.addEventListener("close", ({ code, reason }) => {
			end(to, UNSENDABLE_CLOSE_CODES.has(code) ? 1000 : code, reason);
		});
		from.addEventListener("error", () => end(to, 1011, "The other side failed"));
	};
	pipe(upstream, server);
	pipe(server, upstream);
	return new Response(null, { status: 101, webSocket: client });
}

const UNSENDABLE_CLOSE_CODES = new Set([1005, 1006]);

interface Refusal {
	seq: number;
	host: string;
	kind: BlockedKind;
	at: string;
	screen: BlockedSource;
	job?: string;
}

interface Refusals {
	started: string;
	blocked: Refusal[];
}

interface RefusalCursor {
	started: string;
	seq: number;
}

type SyntheticBlock = Pick<Refusal, "host" | "kind"> & { screen?: BlockedSource; job?: "another" };

const hostSchema = z.object({ host: z.unknown() });

const textByPath = z.record(z.string(), z.string());

const syntheticSchema = z.object({
	isolation: z.nullable(z.object({ status: z.number(), body: z.string() })),
	unreachable: z.optional(z.number()),
	ignoresPolicy: z.optional(z.boolean()),
	blocks: z.optional(
		z.array(
			z.object({
				host: z.string(),
				kind: z.enum(["navigation", "subresource"]),
				screen: z.optional(z.union([z.literal("load"), z.literal("shell"), z.number()])),
				job: z.optional(z.literal("another")),
			}),
		),
	),
	holdsPolicy: z.optional(z.boolean()),
	jobResponse: z.optional(
		z.object({
			method: z.optional(z.enum(["POST", "GET", "DELETE"])),
			status: z.number(),
			body: z.unknown(),
		}),
	),
	losesReply: z.optional(z.enum(["recorded", "unrecorded", "held"])),
	runsOn: z.optional(z.boolean()),
	holdsAnswer: z.optional(z.boolean()),
	failedStarts: z.optional(z.number()),
	probes: z.optional(z.unknown()),
	workingFiles: z.optional(textByPath),
	failsRestores: z.optional(z.record(z.string(), z.number())),
	failsBackups: z.optional(z.array(z.string())),
	holdsBackups: z.optional(z.boolean()),
	holdsRestores: z.optional(z.boolean()),
	onDisk: z.optional(textByPath),
	keptRunning: z.optional(z.boolean()),
});

interface Loading {
	bot: string;
	task: string;
	url?: string;
}

const LOADING = "loading";

const REFUSALS_TRIES = 3;
const REFUSALS_RETRY_MS = 300;

const isKind = (kind: unknown): kind is BlockedKind =>
	kind === "navigation" || kind === "subresource";

function readRefusals(answer: unknown): Refusals | null {
	if (typeof answer !== "object" || answer === null) return null;
	const { started, blocked } = answer as Record<string, unknown>;
	if (typeof started !== "string" || !Array.isArray(blocked)) return null;
	const refusals: Refusal[] = [];
	for (const each of blocked) {
		if (typeof each !== "object" || each === null) return null;
		const { seq, host, kind, at, screen, job } = each as Record<string, unknown>;
		if (
			typeof seq !== "number" ||
			typeof host !== "string" ||
			exactHost(host) !== host ||
			!isKind(kind)
		)
			return null;
		if (typeof at !== "string") return null;
		const source =
			screen === "load" || screen === "shell" || typeof screen === "number" ? screen : 0;
		refusals.push({
			seq,
			host,
			kind,
			at,
			screen: source,
			...(typeof job === "string" ? { job } : {}),
		});
	}
	return { started, blocked: refusals };
}

function pageToLoad(url: string): { host: string; url: string } | null {
	if (!URL.canParse(url)) return null;
	const page = new URL(url);
	const host = exactHost(page.hostname);
	if ((page.protocol !== "https:" && page.protocol !== "http:") || host === null) return null;
	if (page.port !== "") return null;
	return { host, url: `https://${host}${page.pathname}${page.search}` };
}

type Sites = Pick<ComputerPolicy, "hosts" | "everySite">;

const FENCED = "filter-user-only";

const PROBED_USERS = ["browser", "shell"] as const;

function judgeBypass(bypass: unknown): "missing" | "open" | "closed" {
	const probes = (bypass ?? {}) as Record<string, unknown>;
	let open = false;
	for (const user of PROBED_USERS) {
		const probe = probes[user];
		if (typeof probe !== "object" || probe === null) return "missing";
		const { dns, direct, direct6 } = probe as Record<string, unknown>;
		const found = [dns, direct, direct6];
		if (!found.every((each) => typeof each === "string")) return "missing";
		if (found.some((each) => each !== "failed")) open = true;
	}
	return open ? "open" : "closed";
}

const sameHosts = (a: string[], b: string[]) =>
	new Set(a).size === new Set(b).size && a.every((host) => b.includes(host));

const sameSites = (a: Sites, b: Sites) =>
	sameHosts(a.hosts, b.hosts) && (a.everySite === true) === (b.everySite === true);

const describeSites = ({ hosts, everySite }: Sites) =>
	everySite ? `every site (keeping ${JSON.stringify(hosts)})` : JSON.stringify(hosts);

function checkIsolation(policy: ComputerPolicy, answer: IsolationReport): IsolationCheck {
	const checkedAt = new Date().toISOString();
	const failed = (reason: IsolationFailure, detail: string): IsolationCheck => ({
		checkedAt,
		policy: false,
		fence: false,
		bypass: false,
		problem: { reason, detail },
	});
	if (answer === null || answer.status === 404) {
		return failed("report-missing", "The computer did not report its isolation.");
	}
	if (answer.status !== 200) {
		return failed("report-unreadable", `The isolation report answered ${answer.status}.`);
	}
	let report: unknown;
	try {
		report = JSON.parse(answer.body);
	} catch {
		return failed("report-unreadable", "The isolation report is not JSON.");
	}
	const { workspace, isolation, hosts, everySite, bypass } = (report ?? {}) as Record<
		string,
		unknown
	>;
	if (
		typeof workspace !== "string" ||
		typeof isolation !== "string" ||
		!Array.isArray(hosts) ||
		!hosts.every((host) => typeof host === "string")
	) {
		return failed("report-unreadable", "The isolation report lacks its workspace, fence or hosts.");
	}
	const enforced: Sites = { hosts, everySite: everySite === true };
	const policyHolds = workspace === policy.workspaceId && sameSites(enforced, policy);
	const fence = isolation === FENCED;
	const probed = judgeBypass(bypass);
	const verified = { checkedAt, policy: policyHolds, fence, bypass: probed === "closed" };
	if (!policyHolds) {
		const detail =
			workspace === policy.workspaceId
				? `The computer enforces ${describeSites(enforced)}, not the ${describeSites(policy)} it was sent.`
				: `The computer runs as workspace ${JSON.stringify(workspace)}, not this one.`;
		return { ...verified, problem: { reason: "policy-mismatch", detail } };
	}
	if (!fence) {
		const detail = `The computer reports isolation ${JSON.stringify(isolation)}: something besides the filter has a route out.`;
		return { ...verified, problem: { reason: "fence-absent", detail } };
	}
	if (probed === "missing") {
		const detail =
			"The computer did not show that its browser and shell users have no route out but the filter.";
		return { ...verified, problem: { reason: "evidence-missing", detail } };
	}
	if (probed === "open") {
		const detail = `The computer's browser or shell user reached out without the filter: ${JSON.stringify(bypass)}.`;
		return { ...verified, problem: { reason: "route-around-filter", detail } };
	}
	return { ...verified, problem: null };
}

class SyntheticInstance implements Instance {
	running = false;
	holdsPolicy = false;
	#started = crypto.randomUUID();
	#refusals: Refusal[] = [];
	#reachedHosts: { seq: number; host: string }[] = [];
	#seq = 0;
	#sites: Sites = { hosts: [], everySite: false };
	#loads: string[] = [];
	#shells: string[] = [];
	failedStarts = 0;
	jobResponse?: { method?: "POST" | "GET" | "DELETE"; status: number; body: unknown };
	losesReply?: "recorded" | "unrecorded" | "held";
	runsOn?: boolean;
	holdsAnswer?: boolean;
	#releaseAnswer: (() => void) | undefined;
	releaseAnswer(): void {
		this.#releaseAnswer?.();
		this.#releaseAnswer = undefined;
	}
	probes: unknown = undefined;
	#jobs = new Map<string, ShellJob>();
	#operations = new Map<string, string>();
	#timeouts: unknown[] = [];
	#releasePolicyAck: (() => void) | undefined;
	constructor(
		public report: IsolationReport,
		public unreachable = 0,
		public ignoresPolicy = false,
		public blocks: SyntheticBlock[] = [],
	) {}
	async start({ hosts, everySite }: ComputerPolicy): Promise<void> {
		if (this.failedStarts > 0) {
			this.failedStarts--;
			throw new Error("Container failed to start");
		}
		this.running = true;
		this.#started = crypto.randomUUID();
		this.#refusals = [];
		this.#reachedHosts = [];
		this.#seq = 0;
		this.#sites = { hosts, everySite };
		this.workingFiles = {};
		this.#jobs.clear();
		this.#operations.clear();
	}
	async destroy(): Promise<void> {
		this.running = false;
		this.#releasePolicyAck?.();
	}
	async control(path: string, init?: RequestInit): Promise<Response> {
		this.#reach();
		if (path === "/loads") return Response.json(this.#loads);
		if (path === "/shells") return Response.json(this.#shells);
		if (path === "/jobs") return Response.json([...this.#jobs.values()]);
		if (path === "/timeouts") return Response.json(this.#timeouts);
		const ending = /^\/jobs\/([0-9a-f]{32})\/end$/.exec(path)?.[1];
		const ended = ending && this.#jobs.get(ending);
		if (ended && init?.method === "POST") {
			Object.assign(ended, { state: "exited", exit: 0 });
			return Response.json(ended);
		}
		if (path === "/working-files") return Response.json(this.workingFiles);
		if (path === "/policy-ack") {
			if (init?.method === "DELETE") this.holdsPolicy = false;
			if (init?.method === "POST" || init?.method === "DELETE") this.#releasePolicyAck?.();
			return Response.json(this.#releasePolicyAck !== undefined);
		}
		const asked = new URL(path, "http://instance");
		const page = asked.searchParams.get("url");
		const reached = page ? new URL(page).hostname : (asked.searchParams.get("host") ?? undefined);
		if (asked.pathname === "/reach" && reached !== undefined) {
			this.#loads.push(page ?? `https://${reached}/`);
			const at = new Date().toISOString();
			const { hosts, everySite } = this.#sites;
			const blocks = this.blocks.filter((block) => !everySite && !hosts.includes(block.host));
			for (const { screen = "load", ...block } of blocks) {
				this.#refusals.push({ ...block, screen, seq: ++this.#seq, at });
			}
			const refused = blocks.some(
				(block) =>
					block.host === reached &&
					block.kind === "navigation" &&
					(block.screen ?? "load") === "load",
			);
			return Response.json({
				host: reached,
				status: refused ? 403 : 200,
				decision: refused ? "deny" : "allow",
			});
		}
		if (asked.pathname === "/screens") return Response.json({ started: false });
		if (asked.pathname === "/act") return Response.json({ url: "about:blank", title: "" });
		if (path !== "/isolation" || this.report === null) return new Response(null, { status: 404 });
		return new Response(this.report.body, { status: this.report.status });
	}
	onDisk: Record<string, string> = {};
	async shell(path: string, init?: RequestInit): Promise<Response> {
		if (path.startsWith("/files/")) {
			const wanted = new URL(path, "http://instance").searchParams.get("path") ?? "";
			const found = Object.hasOwn(this.onDisk, wanted) ? this.onDisk[wanted] : undefined;
			if (found === undefined) return Response.json({ error: "No such file" }, { status: 404 });
			const bytes = new TextEncoder().encode(found);
			return new Response(bytes, { headers: { "content-length": String(bytes.length) } });
		}
		if (path === "/probe") {
			if (this.probes !== undefined) return Response.json(this.probes);
			const report: unknown = JSON.parse(this.report?.body ?? "null");
			return Response.json((report as { bypass?: unknown } | null)?.bypass ?? {});
		}
		this.#reach();
		if (
			this.jobResponse &&
			path.startsWith("/jobs") &&
			(this.jobResponse.method ?? "POST") === (init?.method ?? "GET")
		) {
			const { status, body } = this.jobResponse;
			this.jobResponse = undefined;
			return Response.json(body, { status });
		}
		if (path === "/jobs" && init?.method === "POST" && typeof init.body === "string") {
			const sent: unknown = JSON.parse(init.body);
			const command = String((sent as { command?: unknown } | null)?.command);
			this.#shells.push(command);
			this.#timeouts.push((sent as { timeout?: unknown }).timeout ?? null);
			const at = new Date().toISOString();
			const id = crypto.randomUUID().replaceAll("-", "");
			for (const [, host = ""] of command.matchAll(/https:\/\/([a-z0-9.-]+)/g)) {
				const block = this.blocks.find((each) => each.host === host);
				if (block) {
					const { screen = "shell", job: of, ...refused } = block;
					const job = screen !== "shell" ? {} : { job: of === "another" ? "0".repeat(32) : id };
					this.#refusals.push({ ...refused, screen, ...job, seq: ++this.#seq, at });
				} else this.#reachedHosts.push({ seq: ++this.#seq, host });
			}
			const job: ShellJob = {
				job: id,
				...(this.runsOn ? { state: "running", exit: null } : { state: "exited", exit: 0 }),
				output: `ran: ${String((sent as { command?: unknown } | null)?.command)}\n`,
				truncated: false,
			};
			this.runsOn = false;
			const lost = this.losesReply;
			this.losesReply = undefined;
			if (lost !== "unrecorded") {
				this.#jobs.set(job.job, job);
				const { operation } = sent as { operation?: unknown };
				if (typeof operation === "string") this.#operations.set(operation, job.job);
			}
			if (lost === "held") await new Promise(() => {});
			if (this.holdsAnswer) {
				this.holdsAnswer = false;
				await new Promise<void>((resolve) => (this.#releaseAnswer = resolve));
			}
			if (lost) throw new Error("The synthetic instance dropped the answer");
			return Response.json(job, { status: 201 });
		}
		const operation = /^\/jobs\?operation=([a-z0-9-]+)$/.exec(path)?.[1];
		if (operation) {
			const found = this.#jobs.get(this.#operations.get(operation) ?? "");
			return Response.json(found ?? { error: "No such job" }, { status: found ? 200 : 404 });
		}
		const job = this.#jobs.get(/^\/jobs\/([0-9a-f]{32})/.exec(path)?.[1] ?? "");
		if (job?.state === "running" && init?.method === "DELETE") job.state = "killed";
		return job ? Response.json(job) : Response.json({ error: "No such job" }, { status: 404 });
	}
	async busy(): Promise<boolean> {
		return false;
	}
	async view(): Promise<Response> {
		return Response.json({ error: "The synthetic computer has no screen" }, { status: 501 });
	}
	workingFiles: Record<string, string> = {};
	failsRestores: Record<string, number> = {};
	failsBackups: string[] = [];
	holdsBackups = false;
	holdsRestores = false;
	async files(
		bot: string,
		since: string | null,
		signal: AbortSignal,
	): Promise<WorkingFiles | null> {
		while (this.holdsBackups) {
			if (signal.aborted) throw new Error("Given up on");
			await scheduler.wait(50);
		}
		if (this.failsBackups.includes(bot)) throw new Error("The synthetic folder can't be read");
		const files = this.workingFiles[bot];
		if (files === undefined) return null;
		const fingerprint = `synthetic:${files}`;
		if (since === fingerprint) return { fingerprint, archive: null };
		const archive = new TextEncoder().encode(files);
		return { fingerprint, archive: { body: new Blob([archive]).stream(), bytes: archive.length } };
	}
	async restoreFiles(bot: string, archive: ReadableStream<Uint8Array>): Promise<void> {
		const restored = await new Response(archive).text();
		while (this.holdsRestores) await scheduler.wait(50);
		const fails = this.failsRestores[bot] ?? 0;
		if (fails > 0) {
			this.failsRestores[bot] = fails - 1;
			throw new Error("The synthetic instance refused the restore");
		}
		this.workingFiles[bot] = restored;
	}
	async removeFiles(bot: string): Promise<void> {
		delete this.workingFiles[bot];
	}
	async blocked(started: string | null, after: number): Promise<Response> {
		this.#reach();
		const from = started === this.#started ? after : 0;
		return Response.json({
			started: this.#started,
			blocked: this.#refusals.filter((refusal) => refusal.seq > from),
		});
	}
	async reached(started: string | null, after: number): Promise<Response> {
		this.#reach();
		const from = started === this.#started ? after : 0;
		return Response.json({
			started: this.#started,
			latest: this.#seq,
			reached: this.#reachedHosts.filter((each) => each.seq > from),
		});
	}
	async policy({ hosts, everySite }: ComputerPolicy): Promise<Response> {
		this.#reach();
		if (this.report === null) return new Response(null, { status: 404 });
		if (!this.ignoresPolicy) this.#sites = { hosts, everySite };
		if (!this.ignoresPolicy && this.report.status === 200) {
			try {
				const report: unknown = JSON.parse(this.report.body);
				if (report !== null && typeof report === "object") {
					this.report = { ...this.report, body: JSON.stringify({ ...report, hosts, everySite }) };
				}
			} catch {}
		}
		const response = new Response(this.report.body, { status: this.report.status });
		if (this.holdsPolicy) {
			await new Promise<void>((resolve) => {
				this.#releasePolicyAck = resolve;
			});
			this.#releasePolicyAck = undefined;
		}
		return response;
	}
	#reach(): void {
		if (this.unreachable > 0) {
			this.unreachable--;
			throw new Error("The synthetic instance dropped the connection");
		}
	}
}

const { typed: MAX_TYPED, scroll: MAX_SCROLL } = SCREEN_LIMITS;

const isWhole = (value: unknown): value is number => Number.isInteger(value);

function parseScreenAction(sent: unknown): ScreenAction | string {
	const action = (sent ?? {}) as Record<string, unknown>;
	switch (action.kind) {
		case "navigate": {
			if (typeof action.url !== "string" || !URL.canParse(action.url)) return "Invalid page URL";
			const url = new URL(action.url);
			if (url.username || url.password) return "Screen addresses cannot contain credentials";
			if (url.hostname === "localhost" || url.hostname === "127.0.0.1") {
				const port = Number(url.port);
				if (url.protocol !== "http:" || port < 1024) return "Use a local HTTP development port";
				return { kind: "navigate", url: url.href };
			}
			const page = pageToLoad(action.url);
			return page ? { kind: "navigate", url: page.url } : "navigate takes an http or https page";
		}
		case "click": {
			const { x, y } = action;
			const { width, height } = SCREEN_SIZE;
			return isWhole(x) && isWhole(y) && x >= 0 && x < width && y >= 0 && y < height
				? { kind: "click", x, y }
				: `click takes whole x and y on the ${width}×${height} screen`;
		}
		case "type": {
			const { text } = action;
			return typeof text === "string" &&
				text.length > 0 &&
				text.length <= MAX_TYPED &&
				!/\p{Cc}/u.test(text)
				? { kind: "type", text }
				: `type takes up to ${MAX_TYPED} printable characters`;
		}
		case "key": {
			const key = SCREEN_KEYS.find((each) => each === action.key);
			return key ? { kind: "key", key } : `key takes one of ${SCREEN_KEYS.join(", ")}`;
		}
		case "scroll": {
			const { direction, amount = 3 } = action;
			return (direction === "up" || direction === "down") &&
				isWhole(amount) &&
				amount >= 1 &&
				amount <= MAX_SCROLL
				? { kind: "scroll", direction, amount }
				: `scroll takes up or down, and an amount from 1 to ${MAX_SCROLL}`;
		}
		case "read":
			return { kind: "read" };
		default:
			return "No such action: send navigate, click, type, key, scroll or read";
	}
}

function screenError(answer: unknown, status: number): Error {
	const why = (answer as { error?: unknown } | null)?.error;
	return new Error(typeof why === "string" ? why : `The screen answered ${status}`);
}

function readActed(answer: unknown): Exclude<ActedOnScreen, { refused: unknown }> | null {
	if (typeof answer !== "object" || answer === null) return null;
	const { url, title, text, decision, error } = answer as Record<string, unknown>;
	if (typeof url !== "string" || typeof title !== "string") return null;
	return {
		url,
		title,
		...(typeof text === "string" ? { text } : {}),
		...(decision === "allow" || decision === "deny" || decision === null ? { decision } : {}),
		...(typeof error === "string" ? { error } : {}),
	};
}

function parseEverySite(body: unknown): boolean | string {
	const everySite = (body as { everySite?: unknown } | null)?.everySite;
	return typeof everySite === "boolean" ? everySite : "Send { everySite: boolean }";
}

function parseHosts(body: unknown): string[] | string {
	const hosts = (body as { hosts?: unknown } | null)?.hosts;
	if (!Array.isArray(hosts)) return "Send { hosts: string[] }";
	if (hosts.length > MAX_HOSTS) return `At most ${MAX_HOSTS} hosts`;
	const normalized = new Set<string>();
	for (const host of hosts) {
		const name = exactHost(host);
		if (name === null) return `Not an exact host name: ${JSON.stringify(host)}`;
		normalized.add(name);
	}
	return [...normalized];
}

function parseAnswer(body: unknown): SiteAnswer | string {
	const sent = (body ?? {}) as Record<string, unknown>;
	const { kind } = sent;
	if (kind === "site" || kind === "all" || kind === "not-now") return { kind };
	if (kind === "set") {
		const { set } = sent;
		return typeof set === "string" && SITE_SETS.some(({ id }) => id === set)
			? { kind, set }
			: "No such site set";
	}
	if (kind === "list") {
		const hosts = parseHosts(sent);
		if (typeof hosts === "string") return hosts;
		return hosts.length > 0 ? { kind, hosts } : "Send at least one site";
	}
	return "Send { kind: site | set | list | all | not-now }";
}

const PASTED_LIMIT = 4_000;

function askedBy(host: string, answer: SiteAnswer | undefined): SiteChoice {
	const asked: SiteChoice = { hosts: [], sets: [], everySite: false };
	if (answer?.kind === "site") asked.hosts.push(host);
	if (answer?.kind === "list") asked.hosts.push(...answer.hosts);
	if (answer?.kind === "all") asked.everySite = true;
	if (answer?.kind === "set") {
		asked.sets.push(answer.set);
		if (!siteSetHosts([answer.set]).includes(host)) asked.hosts.push(host);
	}
	return asked;
}

const joined = (a: SiteChoice, b: SiteChoice): SiteChoice => ({
	hosts: [...new Set([...a.hosts, ...b.hosts])],
	sets: [...new Set([...a.sets, ...b.sets])],
	everySite: a.everySite || b.everySite,
});

const without = <T extends SiteChoice>(from: T, taken: SiteChoice): T => ({
	...from,
	hosts: from.hosts.filter((each) => !taken.hosts.includes(each)),
	sets: from.sets.filter((each) => !taken.sets.includes(each)),
	everySite: from.everySite && !taken.everySite,
});

const NO_SITES: SiteChoice = { hosts: [], sets: [], everySite: false };

const stillAskedBy = ({ host, answer, overruledInSettings = NO_SITES }: BlockedSite) =>
	without(askedBy(host, answer), overruledInSettings);

const overruledBy = (change: SiteChoice, request: BlockedSite): BlockedSite => ({
	...request,
	...(request.added ? { added: without(request.added, change) } : {}),
	overruledInSettings: joined(request.overruledInSettings ?? NO_SITES, change),
});

function waitingAgain(request: BlockedSite): BlockedSite {
	const {
		answer: _,
		added: __,
		settledBy: ___,
		answeredAt: ____,
		answeredVia: _____,
		overruledInSettings: ______,
		...asked
	} = request;
	return { ...asked, status: "pending" };
}

const covers = ({ hosts, sets, everySite }: SiteChoice, host: string) =>
	everySite || hosts.includes(host) || siteSetHosts(sets).includes(host);

const settles = (allowed: SiteChoice, { kind, status, host }: BlockedSite) =>
	kind === "navigation" && status === "pending" && covers(allowed, host);

const isRestriction = (answer: SiteAnswer | undefined) =>
	answer?.kind === "set" || answer?.kind === "list";

function allowedAgain(restricted: string[], standing: Map<string, BlockedSite>) {
	return (
		restricted.length === 0 ||
		restricted.some((key) => {
			const other = standing.get(key);
			return other?.status === "allowed" && stillAskedBy(other).everySite;
		})
	);
}

function nextRestriction(standing: Map<string, BlockedSite>, revision: number) {
	let next: { key: string; request: BlockedSite; revision: number } | undefined;
	for (const [key, request] of standing) {
		if (request.status !== "allowed" || !isRestriction(request.answer)) continue;
		if (request.settledBy) continue;
		const order = request.added?.restrictionRevision ?? 0;
		if (order < revision || (next && order >= next.revision)) continue;
		next = { key, request, revision: order };
	}
	return next;
}

const blockedKey = ({ task, host, bot }: Pick<BlockedSite, "task" | "host" | "bot">) =>
	`blocked:${task}:${host}:${bot}`;

const tellKey = ({ task, host, bot }: Pick<BlockedSite, "task" | "host" | "bot">) =>
	`tell:${task}:${host}:${bot}`;

const TELL_AGAIN_MS = 30_000;

const TELL_AGAIN_TEST_MS = 2_000;

const WATCH_COMMANDS_MS = 10_000;

const WATCH_COMMANDS_TEST_MS = 1_000;

const COMMAND_LOOKUP_MS = 30_000;
const SCHEDULE_LIST_WAIT_MS = 3_000;

const LOOK_AT_PUSHES_MS = 10_000;

const LOOK_AT_PUSHES_TEST_MS = 1_000;

const DITTOS_COMMAND_SECONDS = 600;

const READ_WAIT_SECONDS = 50;

const LIFETIME_STEP_MS = 15 * 60_000;

const SAVING_BEFORE_STOP_MS = 5 * 60_000;

const SAVING_BEFORE_STOP_TEST_MS = 10_000;

const STOP_AGAIN_MS = 10_000;

const APPROVAL_MS = 15 * 60_000;

function repositoryOf(action: AccountAction): string {
	if (action.kind === "push") return action.repository;
	const { owner, repo } = argumentsOf(action.args);
	return `${String(owner)}/${String(repo)}`;
}

const retryAllowed = (sent: Dispatch) =>
	sent.answer === "once" &&
	!("tooLate" in sent && sent.tooLate) &&
	Date.parse(sent.answeredAt ?? "") + APPROVAL_MS > Date.now();
const MAX_COMMAND = 2_000;
const APPROVAL = /^\/approvals\/(approval-[a-f0-9-]+)$/;
const RECONNECT = /^\/reconnects\/(reconnect-[a-f0-9-]+)$/;
const declineSchema = z.object({ answer: z.literal("not-now"), via: answeredViaSchema });
const TASK_CANCEL = /^\/tasks\/(task-[a-f0-9-]+)\/cancel$/;
const WORK_THREAD_STOP = /^\/work-threads\/(task-[a-f0-9-]+)\/stop$/;
const TASK_ACTION = /^\/tasks\/([^/]+)\/actions\/(dispatch-[a-f0-9-]+)$/;

type Parsers<Read extends Record<RuledKind, unknown>> = {
	[K in RuledKind]: (sent: Record<string, unknown>) => Read[K] | string;
};

function parseShellAction(sent: unknown): ShellAction | string {
	const { kind, command } = (sent ?? {}) as Record<string, unknown>;
	if (kind !== "shell") return "Only shell commands can be reviewed";
	return typeof command === "string" &&
		command.trim().length > 0 &&
		command.length <= MAX_COMMAND &&
		!command.includes("\0")
		? { kind, command }
		: `shell takes a command of up to ${MAX_COMMAND} characters`;
}

async function digestOf(bot: string, task: string, action: GatedAction): Promise<string> {
	const owned = JSON.stringify([bot, task]).slice(0, -1);
	return sha256Hex(`${owned},${identityOf(action)}]`);
}

function asOfNow(approval: ActionApproval): ActionApproval {
	return approval.status === "approved" &&
		!approval.tooLate &&
		approval.expiresAt !== undefined &&
		Date.parse(approval.expiresAt) <= Date.now()
		? { ...approval, status: "expired" }
		: approval;
}

const MAX_RULES = 100;
const RULE = /^\/rules\/(rule-[a-z0-9-]+)$/;
function matches(pattern: string, text: string): boolean {
	const parts = pattern.split(/(\\\*|\*)/).map((part) => {
		if (part === "*") return "[\\s\\S]*";
		if (part === "\\*") return "\\*";
		return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	});
	return new RegExp(`^${parts.join("")}$`).test(text);
}

function decidedBy(rule: RuleTarget, action: GatedAction): boolean {
	switch (rule.kind) {
		case "shell":
			return action.kind === rule.kind && matches(rule.pattern, action.command);
		case "app":
			return (
				action.kind === rule.kind &&
				action.connection === rule.connection &&
				action.action === rule.action
			);
	}
}

function targetOf(action: ActionOf<RuledKind>): RuleTarget {
	switch (action.kind) {
		case "shell":
			return { kind: action.kind, pattern: action.command.replaceAll("*", "\\*") };
		case "app":
			return { kind: action.kind, connection: action.connection, action: action.action };
	}
}

function sameTarget(a: RuleTarget, b: RuleTarget): boolean {
	switch (a.kind) {
		case "shell":
			return b.kind === a.kind && b.pattern === a.pattern;
		case "app":
			return b.kind === a.kind && b.connection === a.connection && b.action === a.action;
	}
}

function ruleFor(rules: ActionRule[], action: GatedAction): ActionRule | undefined {
	const matching = rules.filter(
		(rule) => decidedBy(rule, action) && (rule.effect !== "allow" || mayBeAlwaysAllowed(action)),
	);
	for (const effect of ["deny", "ask", "allow"] as const) {
		const rule = matching.find((each) => each.effect === effect);
		if (rule) return rule;
	}
	return undefined;
}

const listedAs = (members: readonly Member[]) => members.map(({ id }) => id).join(" ");

const allUnder = <T>(kv: SyncKvStorage, prefix: string): [string, T][] => [
	...kv.list<T>({ prefix }),
];

interface ScreenUse {
	bot: string;
	turn: string;
	held: boolean;
	superseded?: string[];
	usedAt: number;
	unread: boolean;
	after?: HeldScreen["after"];
}

const SCREEN_ORDER = { held: 0, ownPage: 1, givenBack: 2, unused: 3, leftIdle: 4 } as const;

interface KeptScreenWait {
	turn: string;
	holders: string[];
	since: number;
	askedAt: number;
	gaveUp: boolean;
}

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const PARSE_TARGET: Parsers<{ [K in RuledKind]: RuleTarget<K> }> = {
	shell: ({ pattern }) =>
		typeof pattern === "string" && pattern.trim() !== "" && pattern.length <= MAX_COMMAND
			? { kind: "shell", pattern }
			: `pattern takes up to ${MAX_COMMAND} characters`,
	app: ({ connection, action }) =>
		typeof connection === "string" && typeof action === "string" && isActionName(action)
			? { kind: "app", connection, action }
			: "app takes a connection and the exact name of an action",
};

function parseRule(sent: unknown): NewRule | string {
	const rule = (sent ?? {}) as Record<string, unknown>;
	const { effect, kind } = rule;
	if (effect !== "ask" && effect !== "allow" && effect !== "deny") {
		return "effect takes ask, allow or deny";
	}
	if (!isRuledKind(kind)) return "Only rules for shell commands and app actions are supported";
	if (kind === "app" && effect === "allow") {
		return "Always allow an app's action by answering its approval request";
	}
	const target = PARSE_TARGET[kind](rule);
	return typeof target === "string" ? target : { ...target, effect };
}

const isCommandLimit = (seconds: number) =>
	Number.isInteger(seconds) && seconds > 0 && seconds <= COMMAND_SECONDS.most;

const endOf = ({ exit, state }: ShellJob): Partial<ShellDispatch> => ({
	exit,
	...(state === "killed" ? { stopped: true } : {}),
});

type Proposed<A extends GatedAction> = Pick<
	Dispatch,
	"bot" | "task" | "turn" | "call" | "digest"
> & { action: A; timeout?: number };

interface Permit {
	approval?: ActionApproval;
	rule?: ActionRule;
	retry?: Dispatch;
}

const named = ({ id, task, action }: Dispatch): SentAction => ({ ...action, id, task });

interface DittosCommand {
	job?: string;
	bot: string;
	turn: string;
	push?: ApprovedPush & { repository: string; isSpent: boolean };
}

interface PlannedPush extends Proposed<PushAction> {
	folder: string;
	branchCommit: string | null;
}

type PushStanding = "arrived" | "absent" | "no-access" | "unavailable";

const isLookedFor = (sent: PushDispatch) =>
	sent.status === "unknown" && !sent.missing && !sent.answer;

const uncertainWait = (sent: Dispatch): OwnerWait => ({
	kind: "uncertain",
	id: sent.id,
	...(isPushDispatch(sent) && isLookedFor(sent) && { checking: true }),
});

interface KeptJob {
	bot: string;
	dispatch?: { task: string; id: string };
	cursor: { started: string; after: number } | null;
	reached?: string[] | null;
	blocked?: string[];
	awaited?: ShellJob;
}

function readJob(answer: unknown): ShellJob | null {
	const { job, state, exit, output, truncated } = (answer ?? {}) as Record<string, unknown>;
	const states = ["running", "exited", "killed", "timed-out"];
	if (
		typeof job !== "string" ||
		!/^[0-9a-f]{32}$/.test(job) ||
		typeof state !== "string" ||
		!states.includes(state)
	)
		return null;
	if (typeof output !== "string" || (exit !== null && typeof exit !== "number")) return null;
	return {
		job,
		state: state as ShellJob["state"],
		exit,
		output,
		truncated: truncated === true,
	};
}

const SITE_REQUEST = /^\/site-requests\/([a-z0-9-]+)\/([a-z0-9.-]+)(\/undo|\/read-list)?$/;

export class Workspace extends Container<AuthEnv> implements WorkspaceRpc {
	readonly #container: Instance;
	#synthetic: SyntheticInstance | undefined;
	#tellFails = 0;
	#listingFails = 0;
	#uploadFails = 0;
	#starting: Promise<void> | undefined;
	#requests = 0;
	#sending: Promise<void> = Promise.resolve();
	readonly #commandsBeingSent = new Set<Promise<unknown>>();
	readonly #dittosCommands = new Set<DittosCommand>();
	readonly #codeOnComputer = new CodeOnComputer(this.ctx.storage.kv);
	#ended = 0;
	#inFlight = 0;
	#browsing: Promise<unknown> = Promise.resolve();
	#acting: Promise<unknown> = Promise.resolve();
	readonly #screenLines = new Map<number, Promise<unknown>>();
	readonly #screenActions = new Set<{ screen: number; bot: string }>();
	readonly #screenWaits = new Map<string, KeptScreenWait>();
	readonly #profile: SharedProfile;
	readonly #unsharing = new Set<string>();
	readonly #tasks: Tasks;
	readonly #timeline: Timeline;
	readonly #threads: Threads;
	readonly #workThreads: WorkThreads;
	#posting: Promise<unknown> = Promise.resolve();
	readonly #dispatches: Dispatches;
	readonly #commandWaits: CommandWaits;
	readonly #savingBeforeStopMs: number;
	readonly #lifetime: ComputerLifetime;
	readonly #desk: DeskFeed;
	readonly #appAccess: AppAccess;
	readonly #appCalls: AppCalls;
	readonly #reconnects: AppReconnects;
	#delivering: Promise<unknown> = Promise.resolve();
	#listing: Promise<unknown> = Promise.resolve();
	#files: Promise<unknown> = Promise.resolve();
	readonly #cleaning = new Map<string, Promise<void>>();
	readonly #changing = new Map<string, Promise<void>>();
	#lostAcks = new Set<LostAck>();

	constructor(ctx: DurableObjectState<{}>, env: AuthEnv) {
		super(ctx, env);
		this.#profile = new SharedProfile(ctx.storage.sql);
		this.#timeline = new Timeline(ctx.storage);
		this.#tasks = new Tasks(ctx.storage, this.#timeline);
		this.#threads = new Threads(
			ctx.storage,
			this.#timeline,
			(bot) => ctx.storage.kv.get<ChiefOfStaff>("chiefOfStaff")?.id === bot,
		);
		this.#workThreads = new WorkThreads(ctx.storage);
		this.#dispatches = new Dispatches(ctx.storage);
		this.#commandWaits = new CommandWaits(ctx.storage, this.#tasks);
		this.#savingBeforeStopMs =
			env.TEST_HOOKS === "on" ? SAVING_BEFORE_STOP_TEST_MS : SAVING_BEFORE_STOP_MS;
		this.#lifetime = new ComputerLifetime(ctx.storage.kv, {
			normalMs: Number(env.COMPUTER_LIFETIME_SECONDS) * 1000,
			hardLimitMs: Number(env.COMPUTER_MAX_LIFETIME_SECONDS) * 1000,
			stepMs: LIFETIME_STEP_MS,
			savingMs: this.#savingBeforeStopMs,
		});
		this.#reconnects = new AppReconnects(ctx.storage, this.#tasks);
		this.#desk = new DeskFeed(ctx, env.BOT, {
			reconnects: () => this.#reconnects.all(),
			deletedBots: () => this.deletedBots(),
			approvals: () => this.#approvals(),
			sites: () =>
				[...ctx.storage.kv.list<BlockedSite>({ prefix: "blocked:" })].flatMap(([, site]) =>
					site.kind === "navigation" && this.#worker(site.bot) ? [site] : [],
				),
			tasks: () => {
				const chiefOfStaff = ctx.storage.kv.get<ChiefOfStaff>("chiefOfStaff");
				if (!chiefOfStaff) return [];
				const withdrawn = ({ id, task, outcome }: TaskAction) =>
					outcome === "unknown" && !this.#member(this.#dispatches.get(task, id)?.bot ?? "");
				return this.tasksOf(chiefOfStaff.id)
					.map((view) => ({ ...view, actions: view.actions.filter((each) => !withdrawn(each)) }))
					.filter(({ actions }) => actions.some(({ outcome }) => outcome === "unknown"));
			},
			actionsOutsideTasks: () =>
				this.#dispatches.uncertain().flatMap((sent) => {
					const task = this.#tasks.get(sent.task);
					if (!this.#worker(sent.bot) || (task && !task.workThread)) return [];
					const isOver = task !== undefined && isFinal(task);
					return [{ bot: sent.bot, action: effectOf(sent), ...(isOver && { isOver }) }];
				}),
			taskTitle: (task) => this.#tasks.get(task)?.title,
			turnTitle: (bot, turn) => this.#tasks.ofTurn(bot, turn)?.title,
			botBehind: (worker) => this.#botBehind(worker),
			workThread: (worker) =>
				this.#workThreads.botOf(worker) && this.#tasks.workThreadOf(worker)?.id,
			schedules: () => this.#pausedThemselves(),
			activity: () => this.#activity(),
			unread: () => this.#unread(),
			recheckActivity: () => this.#recheckActivity(),
		});
		const credentials = () => this.#credentials();
		this.#appAccess = new AppAccess(ctx.storage.kv, {
			isMember: (bot) => this.#member(bot) !== undefined,
			botWhoseAccessIsUsedBy: (worker) => this.#member(this.#botBehind(worker))?.id,
			connectedApps: () => credentials().connectedApps(),
			repositories: (connection) => credentials().appRepositories(connection),
			written: (change) => ctx.storage.transactionSync(change),
			accessEnded: (ended) => this.#endPermits(ended),
		});
		this.#appCalls = new AppCalls(ctx.storage.kv, {
			access: this.#appAccess,
			barred: (worker, turn) => this.#barred(worker, turn),
			beforeAsking: (bot) => this.#tellLaterFor(bot),
			askToReconnect: (bot, turn, connected) => {
				const asked = this.#reconnects.ask(bot, turn, connected);
				this.#spread();
				return asked;
			},
			credentials,
		});
		this.sleepAfter = Number(env.COMPUTER_IDLE_SECONDS ?? IDLE_SECONDS);
		const container = () => {
			if (!this.ctx.container) throw new Error("This Durable Object has no container");
			return this.ctx.container;
		};
		const used = async (port: number, path: string, init?: RequestInit) => {
			if (!container().running) return Response.json({ error: "Stopped" }, { status: 409 });
			this.#inFlight++;
			this.renewActivityTimeout();
			try {
				return await container().getTcpPort(port).fetch(`http://instance${path}`, init);
			} finally {
				this.#inFlight--;
				this.renewActivityTimeout();
			}
		};
		this.#container = {
			get running() {
				return container().running;
			},
			start: ({ workspaceId, hosts, everySite }) =>
				this.startAndWaitForPorts({
					startOptions: {
						envVars: {
							WORKSPACE_ID: workspaceId,
							APPROVED_HOSTS: hosts.join(","),
							...(everySite ? { EVERY_SITE: "on" } : {}),
							...(hasGitHubApp(env) ? { PRIVATE_GIT_HOST } : {}),
						},
						enableInternet: true,
					},
					ports: [CONTROL_PORT],
					cancellationOptions: { portReadyTimeoutMS: READY_TIMEOUT_MS },
				}),
			destroy: () => this.destroy(),
			control: (path, init) => used(CONTROL_PORT, path, init),
			shell: (path, init) => used(SHELL_PORT, path, init),
			policy: ({ workspaceId, hosts, everySite }) =>
				container()
					.getTcpPort(POLICY_PORT)
					.fetch("http://instance/policy", {
						method: "PUT",
						headers: { "content-type": "application/json" },
						body: JSON.stringify({ workspace: workspaceId, hosts, everySite }),
					}),
			blocked: (started, after) => {
				const cursor = new URLSearchParams({ after: String(after) });
				if (started) cursor.set("started", started);
				return container()
					.getTcpPort(POLICY_PORT)
					.fetch(`http://instance/blocked?${cursor.toString()}`);
			},
			reached: (started, after) => {
				const cursor = new URLSearchParams({ after: String(after) });
				if (started) cursor.set("started", started);
				return container()
					.getTcpPort(POLICY_PORT)
					.fetch(`http://instance/reached?${cursor.toString()}`);
			},
			busy: async () => {
				const response = await container()
					.getTcpPort(SHELL_PORT)
					.fetch("http://instance/jobs", { signal: AbortSignal.timeout(2000) });
				if (!response.ok) return false;
				const answer: unknown = await response.json();
				return (
					typeof answer === "object" &&
					answer !== null &&
					"running" in answer &&
					answer.running === true
				);
			},
			view: async (screen) =>
				relay(
					await container()
						.getTcpPort(VIEW_PORT + screen)
						.fetch("http://instance/websockify", {
							headers: { Upgrade: "websocket" },
						}),
				),
			files: async (bot, since, signal) => {
				const asked = since ? `?since=${encodeURIComponent(since)}` : "";
				const answer = await container()
					.getTcpPort(SHELL_PORT)
					.fetch(`http://instance/home/${bot}${asked}`, { signal });
				if (answer.status === 204) return null;
				const fingerprint = answer.headers.get("x-fingerprint");
				const bytes = Number(answer.headers.get("content-length"));
				if (answer.status === 304 && since && fingerprint === since)
					return { fingerprint, archive: null };
				if (
					answer.status !== 200 ||
					!fingerprint ||
					!/^[a-f0-9]{64}$/.test(fingerprint) ||
					!answer.body ||
					!Number.isSafeInteger(bytes) ||
					bytes <= 0 ||
					bytes > MAX_BACKUP_BYTES
				) {
					await answer.body?.cancel();
					throw new Error(`Invalid working files response (HTTP ${answer.status})`);
				}
				return { fingerprint, archive: { body: answer.body, bytes } };
			},
			restoreFiles: async (bot, archive, bytes) => {
				const answer = await container()
					.getTcpPort(SHELL_PORT)
					.fetch(`http://instance/home/${bot}`, {
						method: "PUT",
						headers: { "content-type": "application/gzip" },
						body: sized(archive, bytes),
					});
				if (!answer.ok) {
					const why = await answer.text().catch(() => "");
					throw new Error(`Restoring the folder answered ${answer.status}: ${why}`);
				}
			},
			removeFiles: async (bot) => {
				const answer = await container()
					.getTcpPort(SHELL_PORT)
					.fetch(`http://instance/home/${bot}`, {
						method: "DELETE",
						signal: AbortSignal.timeout(REMOVE_FOLDER_MS),
					});
				if (!answer.ok) throw new Error(`Removing the folder answered ${answer.status}`);
			},
		};
	}

	get #instance(): Instance {
		return this.#synthetic ?? this.#container;
	}

	async open(
		workspaceId: string,
		accountId: string,
		faults: OpenFaults = {},
	): Promise<OpenedWorkspace> {
		const owner = await this.ctx.storage.get<string>("owner");
		if (owner !== undefined && owner !== accountId) return { refused: "not the owner" };
		if (owner === undefined) await this.ctx.storage.put("owner", accountId);
		await this.ctx.storage.put("workspaceId", workspaceId);

		let chiefOfStaff = await this.ctx.storage.get<ChiefOfStaff>("chiefOfStaff");
		if (!chiefOfStaff) {
			chiefOfStaff = { id: `bot-${crypto.randomUUID()}`, name: "Ditto" };
			await this.ctx.storage.put("chiefOfStaff", chiefOfStaff);
		}

		const isListed = this.#recordedAsListed();
		const repaired = this.#repairOnOpen(faults).catch((error: unknown) => {
			console.error("The bot-list projection update failed", error);
		});
		if (isListed) this.ctx.waitUntil(repaired);
		else await repaired;
		const isUntold = ["tell:", "tellApproval:", "tellUncertain:", "tellReconnect:"].some(
			(prefix) => [...this.ctx.storage.kv.list({ prefix, limit: 1 })].length > 0,
		);
		if (isUntold || this.#tasks.deliveries().length > 0 || this.#threads.outgoing().length > 0) {
			await this.#tellLater();
		}
		if (this.#toCleanUp().length > 0) await this.cleanUpDeleted();
		await this.#watch();
		await this.#watchCommands();

		return {
			workspaceId,
			chiefOfStaff,
			computer: (await this.#status()).computer,
		};
	}

	async members(): Promise<Member[]> {
		return this.#members();
	}

	#members(): Member[] {
		const { kv } = this.ctx.storage;
		const chiefOfStaff = kv.get<ChiefOfStaff>("chiefOfStaff");
		const specialists = kv.get<Member[]>("specialists") ?? [];
		return chiefOfStaff ? [chiefOfStaff, ...specialists] : specialists;
	}

	#member(id: string): Member | undefined {
		return this.#members().find((member) => member.id === id);
	}

	#worker(id: string): Member | undefined {
		const bot = this.#workThreads.botOf(id);
		if (bot === undefined) return this.#member(id);
		return this.#member(bot) && { id, name: WORK_THREAD_NAME };
	}

	#botBehind(worker: string): string {
		return this.#workThreads.botOf(worker) ?? worker;
	}

	readonly #stoppedTurns = new Set<string>();

	#barred(worker: string, turn: string): { refused: "not-a-member" | "cancelled" } | undefined {
		return this.#worker(worker) ? this.#cancelled(worker, turn) : { refused: "not-a-member" };
	}

	async #barredFromComputer(worker: string, turn: string): Promise<BarredFromComputer | undefined> {
		await this.#tellLaterFor(worker);
		const barred = this.#barred(worker, turn);
		if (barred || !this.#isWorkThread(worker)) return barred;
		const answer = this.#tasks.takeComputer(worker, turn);
		if (answer === "taken") return undefined;
		if (answer === "over") return { refused: "cancelled" };
		this.#spread();
		return { refused: "computer-busy", wait: answer.wait };
	}

	#isWorkThread(worker: string): boolean {
		return this.#workThreads.botOf(worker) !== undefined;
	}

	async #tellLaterFor(worker: string): Promise<void> {
		if (this.#isWorkThread(worker)) await this.#tellLater();
	}

	#cancelled(bot: string, turn: string): { refused: "cancelled" } | undefined {
		return this.#stoppedTurns.has(turn) || this.#tasks.isCancelled(bot, turn)
			? { refused: "cancelled" }
			: undefined;
	}

	#deletedRecords(): DeletedBot[] {
		return [...this.ctx.storage.kv.list<DeletedBot>({ prefix: DELETED })].map(([, each]) => each);
	}

	async deletedBots(): Promise<Member[]> {
		return this.#deletedRecords().map(({ id, name, role }) => ({
			id,
			name,
			...(role && { role }),
		}));
	}

	async deletion(id: string): Promise<Deletion | null> {
		const [chiefOfStaff] = this.#members();
		if (!this.#member(id) || id === chiefOfStaff?.id) return null;
		return { files: await this.#publishedBy(id), work: this.#unfinishedWork(id) };
	}

	async deleteBot(
		id: string,
		shown: readonly string[],
	): Promise<{ deleted: Member } | { refused: string; work?: UnfinishedTask[] } | null> {
		const { kv } = this.ctx.storage;
		const before = kv.get<DeletedBot>(DELETED + id);
		if (before) {
			if (before.left.length) await this.cleanUpDeleted();
			return { deleted: { id, name: before.name } };
		}
		const member = this.#member(id);
		if (!member) return null;
		if (member.id === this.#members()[0]?.id)
			return { refused: `${member.name} can't be deleted.` };
		await this.#cleanUpLater();
		await this.#tellLater();
		if (!this.#member(id)) return this.deleteBot(id, shown);
		const work = this.#unfinishedWork(id);
		if (work.some((each) => !shown.includes(each.id))) {
			return { refused: `${member.name} has new work.`, work };
		}
		const withdrawn = this.ctx.storage.transactionSync(() => {
			const specialists = kv.get<Member[]>("specialists") ?? [];
			kv.put(
				"specialists",
				specialists.filter((each) => each.id !== id),
			);
			const workThreads = this.#workThreads.forgetAllOf(id);
			kv.put<DeletedBot>(DELETED + id, {
				...member,
				deletedAt: new Date().toISOString(),
				left: [
					"commands",
					"list",
					"object",
					...(workThreads.length ? ["threads" as const] : []),
					"files",
				],
				...(workThreads.length ? { workThreads } : {}),
			});
			const cancelled = work.flatMap((each) => this.#cancelTree(each.id));
			this.#tasks.forgetWorkThreadsOf(id);
			this.#forget(id);
			for (const workThread of workThreads) this.#forgetRequestsOf(workThread);
			return cancelled.filter(({ bot }) => bot !== id);
		});
		this.#spread(member);
		this.ctx.waitUntil(Promise.all(withdrawn.map((each) => this.#toldApproval(each))));
		this.ctx.waitUntil(this.#cleanUpAll(id));
		await Promise.all([this.#cleanUp(id, "list"), this.#cleanUp(id, "object")]);
		return { deleted: { id, name: member.name } };
	}

	#unfinishedWork(bot: string): UnfinishedTask[] {
		return this.#tasks.unfinishedWith(bot).map(({ id, title }) => ({
			id,
			title,
			others: this.#tasks
				.openIn(id)
				.map(({ workThread, requester, bot: worker, title }) => ({
					by: workThread ? requester : worker,
					title,
				}))
				.filter(({ by }) => by.id !== bot)
				.map(({ by, title }) => ({ bot: by.name, title })),
		}));
	}

	async #publishedBy(bot: string): Promise<number> {
		const stored = await publishedObjects(await this.#workspaceId());
		return stored.filter(({ customMetadata }) => customMetadata?.bot === bot).length;
	}

	#credentials() {
		const owner = this.ctx.storage.kv.get<string>("owner");
		if (!owner) throw new Error("This workspace hasn't been opened yet.");
		return this.env.CREDENTIALS.getByName(owner);
	}

	#forget(id: string): void {
		const { kv } = this.ctx.storage;
		for (const thread of this.#threads.list()) this.#threads.remove(thread.id, id, true);
		this.#timeline.forget(id);
		kv.delete(ACTIVITY + id);
		kv.delete(READ_POSITION + id);
		kv.delete(SCHEDULES + id);
		this.#forgetRequestsOf(id);
		this.#appAccess.forgetBot(id);
		this.#appCalls.forgetBot(id);
	}

	#forgetRequestsOf(id: string): void {
		const { kv } = this.ctx.storage;
		for (const [key, approval] of allUnder<ActionApproval>(kv, "approval:")) {
			if (approval.bot !== id) continue;
			if (!this.#tasks.get(approval.task)) kv.delete(key);
			else if (["pending", "approved"].includes(approval.status)) {
				kv.put<ActionApproval>(key, { ...approval, status: "withdrawn" });
			}
		}
		for (const [key, site] of allUnder<BlockedSite>(kv, "blocked:")) {
			if (site.bot === id && site.status === "pending") kv.delete(key);
		}
		for (const prefix of ["tell:", "tellApproval:", "tellUncertain:"]) {
			for (const [key, { bot }] of allUnder<{ bot: string }>(kv, prefix)) {
				if (bot === id) kv.delete(key);
			}
		}
		this.#reconnects.drop(({ bot }) => bot === id);
		this.#commandWaits.drop(({ bot }) => bot === id);
		if (kv.get<Loading>(LOADING)?.bot === id) kv.delete(LOADING);
		this.#releaseScreensOf(id);
	}

	#releaseScreensOf(id: string): void {
		for (const screen of this.#screens()) {
			const use = this.#screenUse(screen);
			if (use?.held && use.bot === id) this.#useScreen(screen, { ...use, held: false });
		}
		this.#screenWaits.delete(id);
	}

	checkAppCall(
		bot: string,
		connection: string,
		action: AppAction,
		args: Record<string, unknown>,
	): AppCallCheck {
		return this.#appAccess.check(bot, connection, action, args);
	}

	usableApps(bot: string): Promise<UsableApp[]> {
		return this.#appCalls.usable(bot);
	}

	async appsOfOthers(bot: string): Promise<BotApps[]> {
		return this.#member(bot) ? this.#appCalls.heldBy(this.#specialistsBeside(bot)) : [];
	}

	async missingApp(worker: string, asked: string): Promise<MissingApp> {
		const bot = this.#botBehind(worker);
		if (!this.#member(bot)) return { unknown: "unavailable" };
		return this.#appCalls.missing(bot, this.#specialistsBeside(bot), asked);
	}

	#specialistsBeside(bot: string): Member[] {
		const specialists = this.ctx.storage.kv.get<Member[]>("specialists") ?? [];
		return specialists.filter(({ id }) => id !== bot);
	}

	findAppActions(
		bot: string,
		turn: string,
		app: string,
		query: string,
	): Promise<FoundActions | AppRefusal> {
		return this.#appCalls.find(bot, turn, app, query);
	}

	async runAppAction(
		bot: string,
		turn: string,
		order: AppOrder,
		call: string,
		standing?: ChangeStanding,
	): Promise<AppRead | AppRefusal | { gated: ChangeOutcome } | ReviewNeeded> {
		const sent = this.#sentBy(bot, turn, call, order);
		if (sent) {
			const outcome = await this.#inChangeLine(bot, async () =>
				this.#settledChange(this.#sentBy(bot, turn, call, order)),
			);
			if (outcome) return this.#changeOrReconnect(bot, turn, sent.action.connection, outcome);
		}
		const answered = await this.#appCalls.run(bot, turn, order);
		if ("part" in answered || "nothing" in answered) await this.#noteAppRead(bot, turn, order.app);
		if (!("proposes" in answered)) return answered;
		const outcome = await this.#gatedChange(bot, turn, answered, order, call, standing);
		if ("needsReview" in outcome) return outcome;
		return this.#changeOrReconnect(bot, turn, answered.proposes.connection, outcome);
	}

	async #noteAppRead(bot: string, turn: string, asked: string): Promise<void> {
		if (this.#workThreads.botOf(bot) === undefined) return;
		const read = appNamed(await this.#appCalls.usable(bot), asked);
		if (read) this.#tasks.readApp(bot, turn, read.app);
	}

	async openGit(ask: GitAsk): Promise<GitAnswer> {
		const command = await this.#runningCommand(ask.job);
		if (!command) return { refused: "no-command" };
		const { bot: worker, turn, push } = command;
		const isWriting = ask.direction === "write";
		await this.#sending;
		const allowed = () => this.#mayUseGit(command, ask);
		const before = allowed();
		if ("refused" in before) return before;
		const { connection, repository } = before;
		const opened = await this.#credentials().openPrivateRepository(
			connection,
			repository,
			isWriting ? "push" : "read",
		);
		if ("refused" in opened) return opened;
		const app = (await this.#appCalls.usable(worker)).find(
			(each) => each.connection === connection,
		);
		const after = allowed();
		if ("refused" in after) return after;
		if (after.repository.id !== repository.id || !app) return { refused: "not-switched-on" };
		if (opened.isPrivate) {
			this.#codeOnComputer.add(worker, labelOf(app), repository.name);
			this.#tasks.readApp(worker, turn, app.app);
		}
		if (push && isWriting && ask.step === "exchange") push.isSpent = true;
		return { token: opened.token };
	}

	async #runningCommand(job: string): Promise<DittosCommand | undefined> {
		const dittos = () => [...this.#dittosCommands].find((each) => each.job === job);
		const kept = dittos() ? undefined : await this.#commandBehind(job);
		if (!kept?.dispatch) return dittos();
		const sent = this.#dispatches.get(kept.dispatch.task, kept.dispatch.id);
		if (!sent || !isShellDispatch(sent)) return undefined;
		const live = await this.#jobOf(sent).catch(() => null);
		return live?.state === "running" ? { bot: kept.bot, turn: sent.turn } : undefined;
	}

	#mayUseGit(
		{ bot: worker, turn, push: approved }: DittosCommand,
		{ repository: name, direction, step, push }: GitAsk,
	): ChosenRepository | Extract<GitAnswer, { refused: unknown }> {
		if (this.#barred(worker, turn)) return { refused: "no-command" };
		if (!this.#isFenced(this.#network())) return { refused: "network" };
		if (!this.#isWorkThread(worker)) return { refused: "not-a-thread" };
		const chosen = this.#appAccess.repositoryNamed(worker, name);
		if (!chosen) return { refused: "not-switched-on" };
		if (direction === "read") return chosen;
		const mayPush =
			approved &&
			!approved.isSpent &&
			isSameRepository(approved.repository, name) &&
			(step === "list" || (push !== undefined && isWhatWasApproved(push, approved)));
		return mayPush ? chosen : { refused: "push" };
	}

	async #commandBehind(job: string): Promise<KeptJob | undefined> {
		const read = () => this.ctx.storage.kv.get<KeptJob>(`job:${job}`);
		if (!read() && this.#commandsBeingSent.size > 0) {
			await Promise.race([
				Promise.allSettled(this.#commandsBeingSent),
				scheduler.wait(COMMAND_LOOKUP_MS),
			]);
		}
		return read();
	}

	async privateCodeReadBy(worker: string): Promise<string | null> {
		return this.#codeOnComputer.of(worker) ?? null;
	}

	async #privateCodeAtRisk(): Promise<string[]> {
		const inUse = this.#appAccess.repositoriesInUse();
		const added = inUse.length > 0 ? await this.#credentials().privateRepositories() : [];
		const reachable = added.filter((name) => inUse.some((each) => isSameRepository(each, name)));
		return [...new Set([...this.#codeOnComputer.repositories(), ...reachable])].sort();
	}

	whyNotReopen(
		bot: string,
		turn: string,
		connection: string,
		repository?: string,
	): Promise<Extract<AppRefusal, { refused: unknown }> | null> {
		return this.#appCalls.whyNotReopen(bot, turn, connection, repository);
	}

	async #changeOrReconnect(
		bot: string,
		turn: string,
		connection: string,
		outcome: ChangeOutcome,
	): Promise<{ gated: ChangeOutcome }> {
		if (!("why" in outcome)) return { gated: outcome };
		const why = await this.#appCalls.orAskToReconnect(bot, turn, connection, outcome.why);
		return { gated: { ...outcome, why } };
	}

	stopAppWork(turn: string): void {
		this.#stoppedTurns.add(turn);
	}

	async stopTurn(bot: string, turn: string): Promise<void> {
		this.#stoppedTurns.add(turn);
		await this.#inLine(async () => {
			const isOfTurn = (each: { bot: string; turn: string }) =>
				each.bot === bot && each.turn === turn;
			for (const { job } of this.#commandWaits.running().filter(isOfTurn)) {
				const sent = this.#commandOf(job);
				if (sent) await this.#stopSent(sent);
			}
			this.#commandWaits.drop(isOfTurn);
		});
	}

	appTurnOver(bot: string, turn: string): ActionApproval[] {
		const isLeftWaiting = this.#reconnects.waiting().some((each) => each.turn === turn);
		if (isLeftWaiting) {
			this.#reconnects.drop((each) => each.status === "waiting" && each.turn === turn);
			this.#spread();
		}
		return this.ctx.storage.transactionSync(() =>
			this.#endAllowedChanges([bot], "turn-over", (each) => each.turn === turn),
		);
	}

	#endAllowedChanges(
		workers: readonly string[],
		tooLate: TooLate,
		isEnded: (allowed: { action: AccountAction; turn?: string }) => boolean,
	): ActionApproval[] {
		const late = this.#approvals()
			.filter(({ status, tooLate: was, ...each }) => {
				if (!workers.includes(each.bot) || status !== "approved" || was) return false;
				const { action, turn } = each;
				return isInAccount(action) && isEnded({ action, turn });
			})
			.map((approval): ActionApproval => ({ ...approval, tooLate }));
		const unretried = workers
			.flatMap((worker) => this.#dispatches.by(worker))
			.filter((sent) => isAppDispatch(sent) || isPushDispatch(sent))
			.filter(
				(sent) =>
					sent.status === "unknown" &&
					sent.answer === "once" &&
					!sent.tooLate &&
					isEnded(sent) &&
					this.#dispatches.latest(sent.task, sent.digest)?.id === sent.id,
			);
		if (late.length + unretried.length === 0) return [];
		for (const each of late) this.ctx.storage.kv.put(`approval:${each.id}`, each);
		for (const sent of unretried) this.#dispatches.update(sent, { tooLate });
		for (const { task } of [...late, ...unretried]) {
			if (this.#tasks.get(task)) this.#tasks.changed(task);
		}
		this.#desk.changed();
		this.#spread();
		return late;
	}

	#endPermits({ bot, connection, repositories }: EndedAccess): void {
		if (!repositories) this.#settleWithoutAccess();
		const ended = this.#endAllowedChanges(
			[bot, ...this.#workThreads.of(bot)],
			"access-ended",
			({ action }) =>
				action.connection === connection &&
				(repositories?.some((each) => isSameRepository(each, repositoryOf(action))) ?? true),
		);
		if (ended.length === 0) return;
		for (const each of ended) this.ctx.storage.kv.put(`tellApproval:${each.id}`, each);
		this.ctx.waitUntil(
			this.#tellLater()
				.then(() => Promise.all(ended.map((each) => this.#toldApproval(each))))
				.catch(console.error),
		);
	}

	#hasAccessFor(bot: string, action: GatedAction): boolean {
		return (
			!isInAccount(action) || this.#appAccess.reaches(bot, action.connection, repositoryOf(action))
		);
	}

	#forgetApp(connection: string): void {
		this.ctx.storage.transactionSync(() => {
			this.#appAccess.forgetConnection(connection);
			for (const rule of this.#rules()) {
				if (rule.kind !== "app" || rule.connection !== connection) continue;
				this.ctx.storage.kv.delete(`rule:${rule.id}`);
			}
		});
	}

	async endAppAccess(connection: string): Promise<void> {
		await this.#tellLater();
		this.#forgetApp(connection);
	}

	reconnectsOf(bot: string): ReconnectRequest[] {
		return this.#worker(bot) ? this.#reconnects.all().filter((each) => each.bot === bot) : [];
	}

	askedToReconnect(id: string): AskedToReconnect | null {
		const request = this.#reconnects.get(id);
		if (request?.status !== "waiting" || !this.#hasAppFor(request)) return null;
		const workThread = this.#tasks.workThreadOf(request.bot)?.id;
		return {
			bot: this.#botBehind(request.bot),
			connection: request.connection,
			...(workThread && { workThread }),
		};
	}

	async appReconnected(done: Reconnected): Promise<void> {
		const { connection, request, via, isSameAccount, signedInAs } = done;
		await this.#tellLater();
		this.ctx.storage.transactionSync(() => {
			const answered = request ? this.#reconnects.get(request) : undefined;
			const answeredFrom = answered && this.#botBehind(answered.bot);
			this.#reconnects.settle(
				this.#reconnects.waiting().filter((each) => each.connection === connection),
				{
					status: isSameAccount ? "reconnected" : "different",
					answeredVia: via,
					...(answeredFrom && { answeredFrom }),
					...(signedInAs && { signedInAs }),
				},
			);
			if (!isSameAccount) this.#forgetApp(connection);
		});
		this.#spreadReconnects();
		this.#acknowledge("reconnect");
	}

	#hasAppFor({ bot, connection }: ReconnectRequest): boolean {
		return this.#appAccess.switchedOn(bot).includes(connection);
	}

	#settleWithoutAccess(): void {
		const pointless = this.#reconnects.waiting().filter((each) => !this.#hasAppFor(each));
		if (pointless.length === 0) return;
		this.#reconnects.settle(pointless, { status: "declined", answeredVia: "settings" });
		this.#spreadReconnects();
	}

	#spreadReconnects(): void {
		this.#spread();
		this.ctx.waitUntil(this.#toldReconnects());
	}

	async #toldReconnects(): Promise<boolean> {
		const all = await Promise.all(
			this.#reconnects.untold().map((each) => this.#toldReconnect(each)),
		);
		return all.every(Boolean);
	}

	async #toldReconnect(request: ReconnectRequest): Promise<boolean> {
		await this.#waitOnNext(request.bot, request.turn);
		if (this.#tasks.waitsToGoOn(request.bot, request.turn)) return true;
		const owner = this.ctx.storage.kv.get<string>("owner");
		if (owner && this.#worker(request.bot)) {
			try {
				if (this.#tellFails > 0) {
					this.#tellFails--;
					throw new Error("The test stage made the bot unreachable");
				}
				await this.env.BOT.getByName(request.bot).reconnectAnswered(owner, request);
			} catch (error) {
				console.error("The bot wasn't told about its request to reconnect an app:", error);
				return false;
			}
		}
		this.#reconnects.told(request);
		return true;
	}

	async #declineReconnect(id: string, body: unknown): Promise<Response> {
		const sent = declineSchema.safeParse(body).data;
		if (!sent) {
			return Response.json(
				{ error: "Send { answer: not-now, via: desk | conversation }" },
				{ status: 400 },
			);
		}
		await this.#tellLater();
		const request = this.#reconnects.get(id);
		if (!request) return Response.json({ error: "No such request" }, { status: 404 });
		const shown = { bot: this.#botBehind(request.bot) };
		if (request.status !== "waiting") {
			const error = "This was already answered";
			return Response.json({ error, request: { ...request, ...shown } }, { status: 409 });
		}
		this.#reconnects.settle([request], { status: "declined", answeredVia: sent.via });
		this.#spreadReconnects();
		return Response.json({ ...this.#reconnects.get(id), ...shown });
	}

	#toCleanUp(): DeletedBot[] {
		return this.#deletedRecords().filter(({ left }) => left.length > 0);
	}

	async cleanUpDeleted(): Promise<void> {
		const unclean = this.#toCleanUp();
		for (const { id } of unclean) this.ctx.waitUntil(this.#cleanUpAll(id));
		if (unclean.length === 0) return;
		this.deleteSchedules("cleanUpDeleted");
		await this.#scheduleCleanUp();
	}

	async #cleanUpLater(): Promise<void> {
		if ((await this.listSchedules("cleanUpDeleted")).length === 0) await this.#scheduleCleanUp();
	}

	#scheduleCleanUp(): Promise<unknown> {
		const wait = this.env.TEST_HOOKS === "on" ? TELL_AGAIN_TEST_MS : TELL_AGAIN_MS;
		return this.schedule(new Date(Date.now() + wait), "cleanUpDeleted");
	}

	async #cleanUpAll(id: string): Promise<void> {
		const left = () => this.ctx.storage.kv.get<DeletedBot>(DELETED + id)?.left ?? [];
		await Promise.all(
			left()
				.filter((part) => part !== "files")
				.map((part) => this.#cleanUp(id, part)),
		);
		if (left().includes("files") && !left().includes("commands")) await this.#cleanUp(id, "files");
	}

	#cleanUp(id: string, part: Cleanup): Promise<void> {
		const key = `${id}:${part}`;
		const under = this.#cleaning.get(key);
		if (under) return under;
		const work = {
			commands: () => this.#stopCommands(id),
			list: () => this.reconcileBotList(),
			object: () => this.#eraseBot(id),
			threads: () => this.#eraseWorkThreadsOf(id),
			files: () => this.#deleteFiles(id),
		};
		const cleaned = work[part]()
			.then(() => {
				const { kv } = this.ctx.storage;
				const record = kv.get<DeletedBot>(DELETED + id);
				if (!record) return;
				const left = record.left.filter((each) => each !== part);
				kv.put<DeletedBot>(DELETED + id, { ...record, left });
			})
			.catch((error: unknown) => {
				console.error(`The ${part} of deleted bot ${id} wasn't cleaned up:`, error);
			})
			.finally(() => this.#cleaning.delete(key));
		this.#cleaning.set(key, cleaned);
		return cleaned;
	}

	async #stopCommands(id: string): Promise<void> {
		const stopAll = async () => {
			for (const sent of this.#dispatches.by(id)) {
				if (sent.status === "sent") continue;
				await this.#stopSent(sent);
			}
		};
		await stopAll();
		await this.#inChangeLine(id, async () => {});
		await this.#inLine(async () => {
			await stopAll();
			const { kv } = this.ctx.storage;
			this.ctx.storage.transactionSync(() => {
				this.#dispatches.forget(id, (task) => this.#tasks.get(task) !== undefined);
				for (const [key, job] of allUnder<KeptJob>(kv, "job:")) {
					if (job.bot === id) kv.delete(key);
				}
			});
		});
	}

	async #eraseBot(id: string): Promise<void> {
		if (this.#tellFails > 0) {
			this.#tellFails--;
			throw new Error("The test stage made the bot unreachable");
		}
		try {
			await this.env.BOT.getByName(id).erase();
		} catch (error) {
			if (!(error instanceof Error && error.message.includes(BOT_ERASED))) throw error;
		}
	}

	async #eraseWorkThreadsOf(id: string): Promise<void> {
		const { kv } = this.ctx.storage;
		const failures: unknown[] = [];
		for (const thread of kv.get<DeletedBot>(DELETED + id)?.workThreads ?? []) {
			try {
				await this.#eraseBot(thread);
				await this.#stopCommands(thread);
				await this.#deleteFiles(thread);
			} catch (error) {
				failures.push(error);
				continue;
			}
			await this.#tellLater();
			this.#tasks.giveBackComputer(thread);
			this.#spread();
			const record = kv.get<DeletedBot>(DELETED + id);
			if (!record) return;
			const workThreads = record.workThreads?.filter((each) => each !== thread) ?? [];
			kv.put<DeletedBot>(DELETED + id, { ...record, workThreads });
		}
		if (failures.length) {
			throw new AggregateError(failures, `${failures.length} work threads weren't erased`);
		}
	}

	async #deleteFiles(id: string): Promise<void> {
		const deleted = this.#files.then(async () => {
			await this.env.FILES.delete(await this.#filesKey(id));
			this.ctx.storage.kv.delete(FILES_KEPT + id);
			if (this.#instance.running) await this.#instance.removeFiles(id);
			this.#codeOnComputer.forget(id);
		});
		this.#files = deleted.catch(() => {});
		await deleted;
	}

	async addSpecialist(member: Member): Promise<boolean> {
		testStageOnly(this.env);
		if (!(await this.#admitMember(member))) return false;
		await this.reconcileBotList();
		return true;
	}

	async #admitMember(member: Member, also: Record<string, unknown> = {}): Promise<boolean> {
		if (this.#member(member.id) || this.ctx.storage.kv.get(DELETED + member.id)) return false;
		const specialists = (await this.ctx.storage.get<Member[]>("specialists")) ?? [];
		await this.ctx.storage.put({ ...also, specialists: [...specialists, member] });
		return true;
	}

	async team(bot: string): Promise<Team | null> {
		const { kv } = this.ctx.storage;
		const self = this.#member(bot);
		const chiefOfStaff = kv.get<ChiefOfStaff>("chiefOfStaff");
		if (!chiefOfStaff || !self) return null;
		const specialists = kv.get<Member[]>("specialists") ?? [];
		const deleted = await this.deletedBots();
		return {
			self,
			chiefOfStaff,
			specialists,
			deleted,
			tasks: this.#tasks.openFrom(bot),
			stoppedThreads: this.#tasks.threadsStoppedUnheard(bot),
		};
	}

	async createBot(
		by: "owner" | { bot: string; turn: OrderingTurn },
		sent: BotOrder,
	): Promise<{ created: Member } | { refused: string }> {
		const [chiefOfStaff, ...specialists] = this.#members();
		if (!chiefOfStaff) return { refused: "This workspace hasn't been opened yet." };
		if (by !== "owner") {
			if (chiefOfStaff.id !== by.bot) return { refused: "Only Ditto creates bots." };
			if (!("message" in by.turn)) {
				return { refused: "A bot is only created when the owner's own message asks for it." };
			}
		}
		const name = oneLine(sent.name);
		const role = oneLine(sent.role ?? "");
		if (!name || name.length > BOT_NAME_LENGTH) {
			return { refused: `Give the bot a name of up to ${BOT_NAME_LENGTH} characters.` };
		}
		if (role.length > BOT_ROLE_LENGTH) {
			return { refused: `Give the bot a role of up to ${BOT_ROLE_LENGTH} characters.` };
		}
		const order = `createdBot:${by === "owner" ? "owner:" : ""}${sent.operation}`;
		const before = await this.ctx.storage.get<Member>(order);
		if (before) {
			return this.#member(before.id)
				? { created: before }
				: { refused: `${before.name} was deleted.` };
		}
		const taken = [chiefOfStaff, ...specialists].find((member) => sameName(member.name, name));
		if (taken) {
			return {
				refused:
					by === "owner"
						? `You already have a bot named ${taken.name}.`
						: `There is already a bot named ${taken.name} on the team.`,
			};
		}
		if (specialists.length >= MAX_SPECIALISTS) {
			return { refused: `The team already has ${MAX_SPECIALISTS} specialists, the most it can.` };
		}
		const created: Member = { id: `bot-${crypto.randomUUID()}`, name, ...(role && { role }) };
		await this.#admitMember(created, { [order]: created });
		await this.reconcileBotList().catch((error: unknown) => {
			console.error("The bot-list projection update failed", error);
		});
		return { created };
	}

	async assign(
		requester: string,
		order: AssignOrder,
		turn: OrderingTurn,
	): Promise<{ assigned: DelegatedTask } | { refused: string }> {
		const team = await this.team(requester);
		const before = team && this.#tasks.ordered(requester, order.operation);
		if (before) return { assigned: before };
		const owner = await this.ctx.storage.get<string>("owner");
		if (!team || !owner) return { refused: NOT_A_MEMBER };
		const { self, specialists, chiefOfStaff } = team;
		const draft: Draft = {
			order,
			requester: self,
			bot: [...specialists, chiefOfStaff].find(({ name }) => sameName(name, order.bot)),
			chiefOfStaff: chiefOfStaff.id,
			turn,
		};
		const why =
			this.#tasks.whyNot(draft) ?? (draft.bot && (await this.#whyNoTasks(draft.bot.id, owner)));
		if (why) {
			this.#stopTooDeep(self, order, turn);
			return { refused: why };
		}
		if (this.#stoppedTurns.has(turn.id)) return { refused: TURN_WAS_STOPPED };
		return this.#deliverAfter(() =>
			!this.#member(requester) || (draft.bot && !this.#member(draft.bot.id))
				? { refused: `${order.bot} is no longer on the team.` }
				: this.#tasks.assign(draft),
		);
	}

	async startWorkThread(
		bot: string,
		order: WorkThreadOrder,
		turn: OrderingTurn,
	): Promise<{ assigned: DelegatedTask } | { refused: string }> {
		const chiefOfStaff = this.ctx.storage.kv.get<ChiefOfStaff>("chiefOfStaff");
		return this.#deliverAfter(() => {
			const requester = this.#member(bot);
			if (!requester || !chiefOfStaff) return { refused: NOT_A_MEMBER };
			if (this.#stoppedTurns.has(turn.id)) return { refused: TURN_WAS_STOPPED };
			return this.ctx.storage.transactionSync(() => {
				const started = this.#tasks.assign({
					order: { ...order, bot: WORK_THREAD_NAME },
					requester,
					bot: { id: `work-${crypto.randomUUID()}`, name: WORK_THREAD_NAME },
					workThread: true,
					chiefOfStaff: chiefOfStaff.id,
					turn,
				});
				if ("assigned" in started) this.#workThreads.add(started.assigned.bot.id, bot);
				return started;
			});
		});
	}

	async messageWorkThread(
		bot: string,
		order: InstructionOrder,
	): Promise<{ instructed: DelegatedTask } | { refused: string }> {
		return this.#deliverAfter(() =>
			this.#member(bot) ? this.#tasks.instruct(bot, order) : { refused: NOT_A_MEMBER },
		);
	}

	async stopWorkThread(
		bot: string,
		task: string,
		turn: string,
	): Promise<{ stopped: DelegatedTask } | { refused: string }> {
		return this.#deliverAfter(() => {
			if (!this.#member(bot)) return { refused: NOT_A_MEMBER };
			const answer = this.ctx.storage.transactionSync(() => {
				const ended = this.#tasks.stopWorkThread(bot, task, turn);
				return "refused" in ended ? ended : { withdrawn: this.#withdrawApprovalsOf(ended) };
			});
			if ("refused" in answer) return answer;
			this.ctx.waitUntil(Promise.all(answer.withdrawn.map((each) => this.#toldApproval(each))));
			const stopped = this.#tasks.get(task);
			return stopped ? { stopped } : { refused: "That work thread is gone." };
		});
	}

	workThreadsOf(bot: string): WorkThreadView[] {
		if (!this.#member(bot)) return [];
		const { kv } = this.ctx.storage;
		const unsaved = kv.get<FilesUnsaved>(FILES_UNSAVED);
		return this.#tasks.workThreadViews(bot, (thread) => {
			const worker = thread.bot.id;
			const latest = this.#workThreads.latestOf(worker);
			const savedAt = kv.get<KeptFiles>(FILES_KEPT + worker)?.savedAt;
			const lostFiles = !isFinal(thread) && unsaved?.bots.includes(worker);
			const isSavedSince = unsaved && savedAt !== undefined && savedAt > unsaved.stoppedAt;
			return {
				...(latest ? { latest } : {}),
				...(lostFiles && !isSavedSince ? { filesUnsaved: savedAt ? { savedAt } : {} } : {}),
			};
		});
	}

	workThread(id: string): { worker: string; view: WorkThreadView } | null {
		const task = this.#tasks.get(id);
		if (!task?.workThread) return null;
		const view = this.workThreadsOf(task.requester.id).find((each) => each.id === id);
		return view ? { worker: task.bot.id, view } : null;
	}

	async workThreadSaid(thread: string, turn: string, text: string): Promise<void> {
		await this.#tellLater();
		const task = this.#tasks.ofTurn(thread, turn);
		if (!task || isFinal(task) || !this.#workThreads.said(thread, text)) return;
		this.#tasks.changed(task.id);
		this.#spread();
	}

	async #stopForOwner(id: string): Promise<Response> {
		const missing = () => Response.json({ error: "No such work thread" }, { status: 404 });
		const thread = this.workThread(id);
		if (!thread) return missing();
		const answer = await this.stopWorkThread(thread.view.bot, id, STOPPED_BY_OWNER);
		if ("refused" in answer) return Response.json({ error: answer.refused }, { status: 409 });
		const stopped = this.workThread(id);
		return stopped ? Response.json(stopped.view) : missing();
	}

	#tellOfFilesIn(workers: string[]): void {
		for (const worker of new Set(workers)) {
			const thread = this.#tasks.workThreadOf(worker);
			if (thread) this.#tasks.changed(thread.id);
		}
	}

	#stopTooDeep(requester: Member, order: AssignOrder, turn: OrderingTurn): void {
		if (!("task" in turn)) return;
		const parent = this.#tasks.ofTurn(requester.id, turn.id);
		if (!parent || parent.id !== turn.task || parent.depth < MAX_TASK_DEPTH) return;
		const { bot, turn: started } = parent.authority;
		const thread = this.#threads.threadOf(bot, started);
		if (!thread) return;
		const { id, name } = requester;
		this.#threads.stop(thread, {
			kind: "depth",
			bot: { id, name },
			task: order.title.trim(),
			max: MAX_TASK_DEPTH,
			at: new Date().toISOString(),
		});
	}

	async retryTask(
		requester: string,
		task: string,
	): Promise<{ retried: DelegatedTask } | { refused: string }> {
		const owner = await this.ctx.storage.get<string>("owner");
		const team = await this.team(requester);
		if (!team) return { refused: NOT_A_MEMBER };
		const kept = this.#tasks.get(task);
		const restarts = kept?.state === "stalled";
		const answers = kept?.workThread ? requester : kept?.bot.id;
		const why = owner && restarts && answers && (await this.#whyNoTasks(answers, owner));
		if (why) return { refused: why };
		return this.#deliverAfter(() =>
			this.#member(requester)
				? this.#tasks.retry(requester, task, team.chiefOfStaff.id)
				: { refused: NOT_A_MEMBER },
		);
	}

	#whyNoTasks(id: string, owner: string) {
		return this.env.BOT.getByName(id).whyNoTasks(owner);
	}

	async #deliverAfter<T>(change: () => T): Promise<T> {
		await this.#tellLater();
		const changed = change();
		this.#spread();
		return changed;
	}

	async readsTogether(bot: string, turn: string, joined: string[]): Promise<void> {
		if (this.#worker(bot)) this.#tasks.readsTogether(turn, joined);
	}

	async taskStarted(bot: string, turn: string): Promise<void> {
		if (!this.#worker(bot)) return;
		this.#tasks.started(bot, turn);
		this.#spread();
	}

	async proposeResult(bot: string, result: ProposedResult): Promise<void> {
		if (!this.#worker(bot)) return;
		await this.#deliverAfter(() => this.#tasks.proposeResult(bot, result));
		this.#acknowledge("proposal");
	}

	async recordMessage(bot: string, said: SaidToBot): Promise<void> {
		const member = this.#member(bot);
		if (member) this.#timeline.said(member, said);
	}

	async holdSchedules(bot: string, schedules: SchedulesOfBot): Promise<HeldSchedules> {
		if (!this.#member(bot)) return "not-a-member";
		const { kv } = this.ctx.storage;
		const { ids, pausedThemselves } = schedules;
		const was = kv.get<SchedulesOfBot>(SCHEDULES + bot);
		const before = was?.ids.length ?? 0;
		const all = [...kv.list<SchedulesOfBot>({ prefix: SCHEDULES })];
		const total = all.reduce((sum, [, held]) => sum + held.ids.length, ids.length - before);
		if (ids.length > before && total > MAX_SCHEDULES) return "full";
		if (ids.length) kv.put(SCHEDULES + bot, schedules);
		else kv.delete(SCHEDULES + bot);
		const isDeskAsBefore =
			JSON.stringify(was?.pausedThemselves ?? []) === JSON.stringify(pausedThemselves);
		if (!isDeskAsBefore) this.#desk.changed();
		return "held";
	}

	#pausedThemselves(): DeskSchedule[] {
		return [...this.ctx.storage.kv.list<SchedulesOfBot>({ prefix: SCHEDULES })].flatMap(
			([key, { pausedThemselves }]) => {
				const bot = key.slice(SCHEDULES.length);
				return this.#member(bot) ? pausedThemselves.map((schedule) => ({ schedule, bot })) : [];
			},
		);
	}

	async #schedulesOf(bot: string): Promise<ScheduleView[] | undefined> {
		const answered = new AbortController();
		const { signal } = answered;
		const tooLate = scheduler
			.wait(SCHEDULE_LIST_WAIT_MS, { signal })
			.then(() => undefined)
			.catch(() => undefined);
		const asked: Promise<ScheduleView[]> = this.env.BOT.getByName(bot).schedules();
		const list = asked.catch((error: unknown) => {
			console.error("A bot's schedules weren't read:", error);
			return undefined;
		});
		return Promise.race([list, tooLate]).finally(() => answered.abort());
	}

	async schedules(): Promise<TeamSchedules> {
		const lists = await Promise.all(
			this.#members().map(async (bot) => ({ bot, listed: await this.#schedulesOf(bot.id) })),
		);
		const left = lists.filter(({ bot }) => this.#member(bot.id));
		return {
			schedules: left.flatMap(({ bot, listed = [] }) => listed.map((each) => ({ ...each, bot }))),
			missing: left.flatMap(({ bot, listed }) => (listed ? [] : [bot])),
		};
	}

	handedOnIn(bot: string, turn: string): HandedOn {
		return this.#member(bot) ? this.#tasks.handedOnIn(bot, turn) : { reports: [] };
	}

	async stopHandedOn(bot: string, turn: string): Promise<string[]> {
		if (!this.#member(bot)) return [];
		this.#stoppedTurns.add(turn);
		return this.#deliverAfter(() => {
			const { cancelled, reports, withdrawn } = this.ctx.storage.transactionSync(() => {
				const stopped = this.#tasks.stopHandedOn(bot, turn);
				return { ...stopped, withdrawn: this.#withdrawApprovalsOf(stopped.cancelled) };
			});
			if (cancelled.length) this.#desk.changed();
			this.ctx.waitUntil(Promise.all(withdrawn.map((each) => this.#toldApproval(each))));
			return reports;
		});
	}

	async withdrawRequestsOf(bot: string, turns: string[]): Promise<void> {
		if (!this.#member(bot)) return;
		await this.#tellLater();
		const { kv } = this.ctx.storage;
		const withdrawn = this.ctx.storage.transactionSync(() => {
			for (const [key, site] of allUnder<BlockedSite>(kv, "blocked:")) {
				if (site.bot === bot && turns.includes(site.task) && site.status === "pending") {
					kv.delete(key);
				}
			}
			return this.#withdrawApprovals(
				(each) => each.bot === bot && turns.includes(each.turn ?? each.task),
			);
		});
		this.#desk.changed();
		this.ctx.waitUntil(Promise.all(withdrawn.map((each) => this.#toldApproval(each))));
	}

	turnMoved(bot: string, activity: BotActivity): void {
		if (!this.#member(bot)) return;
		const { kv } = this.ctx.storage;
		const was = kv.get<BotActivity>(ACTIVITY + bot);
		if (was && !isNewsAfter(was, activity)) return;
		kv.put<BotActivity>(ACTIVITY + bot, activity);
		this.#desk.changed();
	}

	turnSeen(bot: string, turn: string): boolean {
		const { kv } = this.ctx.storage;
		const activity = kv.get<BotActivity>(ACTIVITY + bot);
		if (activity?.turn !== turn || !hasEnded(activity)) return false;
		if (activity.seen) return true;
		kv.put<BotActivity>(ACTIVITY + bot, { ...activity, seen: true });
		this.#desk.changed();
		return true;
	}

	botWrote(bot: string, position: number): void {
		this.#moveReadPosition(bot, { wrote: position });
	}

	conversationRead(bot: string, position: number): boolean {
		return this.#moveReadPosition(bot, { read: position });
	}

	#moveReadPosition(bot: string, { wrote = 0, read = 0 }: Partial<ReadPosition>): boolean {
		if (!this.#member(bot)) return false;
		const { kv } = this.ctx.storage;
		const was = kv.get<ReadPosition>(READ_POSITION + bot) ?? { wrote: 0, read: 0 };
		const now = { wrote: Math.max(was.wrote, wrote), read: Math.max(was.read, read) };
		if (now.wrote === was.wrote && now.read === was.read) return true;
		kv.put<ReadPosition>(READ_POSITION + bot, now);
		if (isUnread(now) !== isUnread(was)) this.#desk.changed();
		return true;
	}

	#unread(): string[] {
		return [...this.ctx.storage.kv.list<ReadPosition>({ prefix: READ_POSITION })]
			.filter(([, position]) => isUnread(position))
			.map(([key]) => key.slice(READ_POSITION.length))
			.filter((bot) => this.#member(bot));
	}

	#activity(): Record<string, BotActivity> {
		return Object.fromEntries(
			[...this.ctx.storage.kv.list<BotActivity>({ prefix: ACTIVITY })]
				.map(([key, activity]) => [key.slice(ACTIVITY.length), activity] as const)
				.filter(([bot]) => this.#member(bot)),
		);
	}

	async #recheckActivity(): Promise<boolean> {
		const { kv } = this.ctx.storage;
		const rechecked = await Promise.all(
			Object.entries(this.#activity()).map(async ([bot, was]) => {
				if (hasEnded(was)) return false;
				const read = await this.env.BOT.getByName(bot)
					.pending([was.turn])
					.catch((error: unknown) => {
						console.error("What a bot is doing wasn't read again:", error);
						return null;
					});
				if (!read) return false;
				const turns: Pick<Turn, "id" | "status">[] = read.turns;
				const status = turns.find(({ id }) => id === was.turn)?.status ?? "stopped";
				const now = kv.get<BotActivity>(ACTIVITY + bot);
				if (now?.turn !== was.turn || now.status !== was.status || status === was.status) {
					return false;
				}
				kv.put<BotActivity>(ACTIVITY + bot, { ...now, status });
				return true;
			}),
		);
		return rechecked.includes(true);
	}

	async timeline(knownRevision?: string): Promise<TimelineRead> {
		return this.#timeline.read(knownRevision);
	}

	async threads(): Promise<GroupThreadRecord[]> {
		return this.#threads.list();
	}

	async thread(id: string, after?: number): Promise<ThreadRead | null> {
		const read = this.#threads.read(id, after);
		if (!read) return null;
		const running = Object.entries(this.#activity()).flatMap(([bot, { status, turn }]) =>
			status === "running" ? [[bot, turn]] : [],
		);
		return { ...read, answering: this.#threads.answering(id, Object.fromEntries(running)) };
	}

	async startThread(order: {
		operation: string;
		members: string[];
		name?: string;
	}): Promise<{ started: GroupThreadRecord } | { refused: string }> {
		const members = this.#members().filter(({ id }) => order.members.includes(id));
		if (members.length === 0 || members.length !== new Set(order.members).size) {
			return { refused: "Pick at least one bot from your team." };
		}
		const name = oneLine(order.name ?? "");
		if (name.length > THREAD_NAME_LENGTH) {
			return { refused: `Give the thread a name of up to ${THREAD_NAME_LENGTH} characters.` };
		}
		return { started: this.#threads.start(order.operation, members, name || undefined) };
	}

	async sayInThread(
		id: string,
		{ operation, text, zone }: { operation: string; text: string; zone?: string },
	): Promise<{ said: ThreadEntry } | ThreadRefused> {
		if (!text.trim()) return { refused: "Write something to send." };
		const said = await this.#postAfter(() =>
			this.#threads.say(id, "owner", operation, text, { zone: timeZoneNamed(zone) }),
		);
		return said ? { said } : { missing: true };
	}

	async changeThread(
		id: string,
		change: { add: string } | { remove: string },
	): Promise<{ changed: ThreadView } | ThreadRefused> {
		const thread = this.#threads.get(id);
		if (!thread) return { missing: true };
		if ("remove" in change) {
			const only = thread.members.length === 1 && thread.members[0]?.id === change.remove;
			if (only) return { refused: "A thread needs at least one bot." };
			const changed = this.#threads.remove(id, change.remove);
			return changed ? { changed } : { missing: true };
		}
		const bot = this.#member(change.add);
		if (!bot) return { refused: "That bot isn't on your team." };
		const changed = this.#threads.add(id, bot);
		return changed ? { changed } : { missing: true };
	}

	async replyInThread(
		bot: string,
		{ thread, turn, text, failure, appsRead }: ThreadReply,
	): Promise<void> {
		const from = this.#member(bot);
		if (!from) return;
		await this.#postAfter(() => {
			if (text.trim()) this.#threads.say(thread, from, turn, text, { appsRead });
			if (failure) this.#threads.failed(thread, from, turn, failure);
		});
		this.#acknowledge("thread");
	}

	async threadPostLive(bot: string, post: string): Promise<boolean> {
		return this.#member(bot) !== undefined && this.#threads.live(bot, post);
	}

	async threadPostStarted(bot: string, post: string): Promise<boolean> {
		return this.#member(bot) !== undefined && this.#threads.started(bot, post);
	}

	async threadPostReleased(bot: string, post: string): Promise<void> {
		if (this.#member(bot)) this.#threads.released(bot, post);
	}

	async #postAfter<T>(change: () => T): Promise<T> {
		await this.#tellLater();
		const changed = change();
		this.ctx.waitUntil(
			this.#post().then((all) => (all ? undefined : this.#tellLater()), console.error),
		);
		return changed;
	}

	#post(): Promise<boolean> {
		const sent = this.#posting.then(async () => {
			const owner = await this.ctx.storage.get<string>("owner");
			const missed = new Set<string>();
			for (const { key, bot, posts } of this.#threads.stopping()) {
				try {
					if (this.#member(bot)) await this.env.BOT.getByName(bot).withdraw(posts);
					this.#threads.delivered(key);
				} catch (error) {
					console.error("A bot wasn't told to stop its work in a thread:", error);
					missed.add(bot);
				}
			}
			for (const { key, bot, delivery } of this.#threads.outgoing()) {
				if (missed.has(bot)) continue;
				try {
					await this.#repairBotList();
					if (
						!owner ||
						!this.#threads.waiting(key) ||
						!this.#threads.isIn(delivery.thread.id, bot)
					) {
						this.#threads.delivered(key);
						continue;
					}
					if (this.#tellFails > 0) {
						this.#tellFails--;
						throw new Error("The test stage made the bot unreachable");
					}
					await this.env.BOT.getByName(bot).threadMessage(owner, delivery);
					this.#acknowledge("thread");
					this.#threads.accepted(key, bot);
				} catch (error) {
					console.error("A bot wasn't told a thread message:", error);
					missed.add(bot);
				}
			}
			return missed.size === 0;
		});
		this.#posting = sent.catch(() => {});
		return sent;
	}

	async endedWithoutResult(bot: string, turn: string, had?: EndedTurn): Promise<void> {
		if (!this.#worker(bot)) return;
		await this.#deliverAfter(() => this.#tasks.endedWithoutResult(bot, turn, had));
	}

	async endedUnread(bot: string, turn: string): Promise<void> {
		if (!this.#worker(bot)) return;
		await this.#deliverAfter(() => this.#tasks.endedUnread(bot, turn));
	}

	async readResultFile(
		bot: string,
		turn: string,
		name: string,
		from = 0,
	): Promise<ReadPart | { refused: string }> {
		if (!this.#member(bot)) return { refused: NOT_A_MEMBER };
		const task = this.#tasks.readIn(bot, turn);
		if (!task) return { refused: NO_RESULT };
		const text = await this.#textOf(task, name);
		if (text === "missing") return { refused: "No file of that name came with the result." };
		if (text === "too-large") return { refused: "That file is too large to read here." };
		if (text === "not-text") return { refused: "That file isn't text, so it can't be read here." };
		const start = Math.max(0, Math.trunc(from));
		const next = start + READ_LENGTH;
		return { text: text.text.slice(start, next), ...(next < text.text.length ? { next } : {}) };
	}

	async judge(
		bot: string,
		{ turn, accept, missing = "", findings = [], changed = [], appsRead }: Judgement,
	): Promise<{ outcome: CheckOutcome } | { refused: string }> {
		if (!this.#member(bot)) return { refused: NOT_A_MEMBER };
		const task = this.#tasks.readIn(bot, turn);
		if (!task?.result) return { refused: NO_RESULT };
		if (task.verdict?.delivery === turn) return { outcome: task.verdict.outcome };
		const over = {
			refused:
				task.state === "cancelled"
					? "The owner cancelled this task, so its result isn't checked. Say so, and end your reply."
					: "That result no longer waits to be checked.",
		};
		if (!accept) {
			const lacking = missing.trim().slice(0, MISSING_LENGTH);
			if (!lacking) return { refused: "Say exactly what the result is missing." };
			const outcome = await this.#deliverAfter(() =>
				this.#tasks.giveBack(task.id, turn, [lacking], { appsRead }),
			);
			return outcome ? { outcome } : over;
		}
		const steers = (task.result.steered ?? []).map(({ message }) => message);
		const standing = stillRequired(task.requires, changed, steers);
		if ("refused" in standing) return standing;
		const { requires } = standing;
		const lacking = await this.#unmet({ ...task, requires });
		if (lacking.length) {
			const unlessChanged = steers.length
				? ", unless the owner's later words to the thread changed exactly that: then name the file and that part in changed, with those words as the quote"
				: "";
			return {
				refused: `The result can't be accepted: ${lacking.join(" ")} Return it for that${unlessChanged}.`,
			};
		}
		const evidence = await this.#evidenceIn(task.result.files, findings);
		if ("refused" in evidence) return evidence;
		const why = unproven(
			requires,
			findings,
			[task.result.text, ...steers, ...evidence.texts],
			evidence.cited,
		);
		if (why) return { refused: `The result can't be accepted: ${why}` };
		if (!(await this.#deliverAfter(() => this.#tasks.accept(task.id, turn, findings)))) return over;
		return { outcome: "accepted" };
	}

	#unmet(task: DelegatedTask): Promise<string[]> {
		return unmet(task.requires, (name) => this.#textOf(task, name));
	}

	async #evidenceIn(
		files: TaskFile[],
		findings: readonly Finding[],
	): Promise<{ texts: string[]; cited: Map<string, string> } | { refused: string }> {
		const texts: string[] = [];
		const cited = new Map<string, string>();
		const read = new Map<TaskFile, string>();
		let left = MAX_EVIDENCE_BYTES;
		for (const name of new Set(findings.flatMap(({ file }) => (file ? [file] : [])))) {
			const file = files.filter((each) => sameName(each.name, name)).at(-1);
			if (!file) return { refused: `No file named ${name} came with the result.` };
			let text = read.get(file);
			if (text === undefined) {
				left -= file.bytes;
				if (left < 0) {
					return { refused: "The files your findings name are too large to check together." };
				}
				const found = await this.#textIn(file);
				if (found === "too-large") return { refused: `${name} is too large to check.` };
				if (found === "missing") return { refused: `${name} can't be read any more.` };
				if (found === "not-text") {
					return { refused: `${name} isn't text, so it can't hold a quote.` };
				}
				text = found.text;
				read.set(file, text);
				texts.push(text);
			}
			cited.set(name, text);
		}
		for (const file of [...files].reverse()) {
			if (read.has(file) || file.bytes > MAX_CHECKED_BYTES) continue;
			left -= file.bytes;
			if (left < 0) break;
			const found = await this.#textIn(file);
			if (typeof found !== "string") texts.push(found.text);
		}
		return { texts, cited };
	}

	#textOf({ result }: DelegatedTask, name: string): Promise<FileText> {
		return this.#textIn(result?.files.filter((each) => sameName(each.name, name)).at(-1));
	}

	async #textIn(file: TaskFile | undefined): Promise<FileText> {
		const path = file?.link.split("/files/")[1];
		const key = path && requestedFileKey(await this.#workspaceId(), path);
		const stored = key ? await this.env.FILES.get(key) : null;
		if (!stored) return "missing";
		if (stored.size > MAX_CHECKED_BYTES) {
			await stored.body.cancel();
			return "too-large";
		}
		try {
			const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false });
			return { text: decoder.decode(await stored.arrayBuffer()) };
		} catch (error) {
			if (error instanceof TypeError) return "not-text";
			throw error;
		}
	}

	tasksOf(bot: string): TaskView[] {
		if (!this.#member(bot)) return [];
		return this.#tasks.views(bot, this.#approvals(), (task) => this.#dispatches.effects(task));
	}

	#spread(deleted?: Member): void {
		this.#desk.changed(deleted);
		this.ctx.waitUntil(
			this.#deliver().then((all) => (all ? undefined : this.#tellLater()), console.error),
		);
		this.ctx.waitUntil(this.#watch().catch(console.error));
	}

	#quietMs(): number {
		const set =
			this.env.TEST_HOOKS === "on" ? this.ctx.storage.kv.get<number>("watchQuietMs") : undefined;
		return set ?? TASK_QUIET_MS;
	}

	async #watch(): Promise<void> {
		if ((await this.listSchedules("lookAfterTasks")).length === 0) await this.#watchNext();
	}

	async #watchNext(): Promise<void> {
		this.deleteSchedules("lookAfterTasks");
		const since = this.#tasks.watched().map((each) => each.since);
		if (since.length === 0) return;
		const due = Math.max(Math.min(...since) + this.#quietMs(), Date.now()) + 1_000;
		await this.schedule(new Date(due), "lookAfterTasks");
	}

	async lookAfterTasks(): Promise<void> {
		const quiet = this.#quietMs();
		for (const watched of this.#tasks.watched()) {
			if (Date.now() - watched.since < quiet) continue;
			if (this.#commandWaits.keepsMoving(watched)) {
				this.#tasks.looked(watched, Date.now(), false);
				continue;
			}
			try {
				await this.#lookAfter(watched, quiet);
			} catch (error) {
				console.error("A quiet task wasn't looked after:", error);
				await this.#tellLaterFor(watched.bot);
				if (watched.nudges < MAX_REVIVALS) this.#tasks.looked(watched, Date.now(), true);
				else this.#tasks.giveUp(watched);
			}
		}
		if (this.#tasks.deliveries().length > 0) await this.#tellLater();
		await this.#watchNext();
		this.#spread();
	}

	async #lookAfter(watched: Watched, quietMs: number): Promise<void> {
		const { bot, turn, checks } = watched;
		const owner = await this.ctx.storage.get<string>("owner");
		if (!owner) return;
		const giveUp = watched.nudges >= MAX_REVIVALS;
		const standing = turn
			? await this.env.BOT.getByName(bot).lookAfter(owner, turn, { quietMs, giveUp })
			: "quiet";
		await this.#tellLaterFor(bot);
		const now = this.#tasks.watched().find(({ task }) => task === watched.task);
		if (now?.turn !== turn || now?.since !== watched.since) return;
		if (typeof standing === "object") return this.#tasks.looked(watched, standing.movedAt, false);
		if (standing === "paused" && (await this.#waitsForOwner(watched))) return;
		if (giveUp) return this.#tasks.giveUp(watched);
		if (standing === "over" && checks) this.#tasks.checkAgain(watched);
		this.#tasks.looked(watched, Date.now(), true);
	}

	async #askedOfOwner(task: string, bot: string, turn: string) {
		const approvals = this.#approvals().filter((each) => each.bot === bot && each.turn === turn);
		const sites = (await this.siteRequests(bot)).filter((each) => each.task === turn);
		const reconnects = this.reconnectsOf(bot).filter((each) => each.turn === turn);
		const reconnect = reconnects.find(({ status }) => status === "waiting");
		const approval = approvals.find(({ status }) => status === "pending");
		const site = sites.find(({ status }) => status === "pending");
		const lost = this.#dispatches
			.of(task)
			.filter((each) => each.bot === bot && each.turn === turn && each.status === "unknown");
		const uncertain = lost.find(({ answer }) => !answer);
		let waitsFor: OwnerWait | undefined;
		if (uncertain) waitsFor = uncertainWait(uncertain);
		else if (approval) waitsFor = { kind: "approval", id: approval.id };
		else if (site) waitsFor = { kind: "site", host: site.host };
		else if (reconnect) {
			waitsFor = { kind: "reconnect", id: reconnect.id, app: reconnect.app.name };
		}
		return { approvals, sites, reconnects, lost, waitsFor };
	}

	async #waitOnNext(bot: string, turn: string): Promise<void> {
		const delegated = this.#tasks.ofTurn(bot, turn);
		const goesOn = () =>
			this.#tasks.ofTurn(bot, turn)?.state === "running" || this.#tasks.waitsToGoOn(bot, turn);
		if (!delegated || !goesOn()) return;
		await this.#tellLaterFor(bot);
		const { waitsFor } = await this.#askedOfOwner(delegated.id, bot, turn);
		if (!waitsFor || !goesOn()) return;
		this.#tasks.waitOnOwner(delegated.id, turn, waitsFor);
		this.#spread();
	}

	async #waitsForOwner(watched: Watched): Promise<boolean> {
		const { task, bot, turn } = watched;
		if (!turn) return false;
		await this.#tellLaterFor(bot);
		const asked = await this.#askedOfOwner(task, bot, turn);
		const { approvals, sites, reconnects, lost, waitsFor } = asked;
		if (waitsFor) {
			if (watched.checks) this.#tasks.looked(watched, Date.now(), false);
			else this.#tasks.waitOnOwner(task, turn, waitsFor);
			return true;
		}
		for (const answered of approvals) await this.#toldApproval(answered);
		for (const answered of sites) await this.#told(answered);
		for (const answered of reconnects) await this.#toldReconnect(answered);
		for (const { id, action, answer } of lost) {
			if (answer) await this.#toldUncertain({ ...action, id, bot, turn, answer });
		}
		return false;
	}

	#deliver(): Promise<boolean> {
		const sent = this.#delivering.then(async () => {
			const missed = new Set<string>();
			for (;;) {
				const next = this.#tasks.deliveries().find(({ id }) => !missed.has(id));
				if (!next) return missed.size === 0;
				try {
					await this.#sendTask(next);
					this.#tasks.delivered(next);
				} catch (error) {
					console.error("A bot wasn't told about a task:", error);
					missed.add(next.id);
				}
			}
		});
		this.#delivering = sent.catch(() => {});
		return sent;
	}

	async #sendTask({ id, task: taskId, kind, turn: waiting }: Delivery): Promise<void> {
		if (kind === "give-back") return this.#takeComputerBack(taskId);
		const task = this.#tasks.get(taskId);
		const owner = await this.ctx.storage.get<string>("owner");
		if (!task || !owner) return;
		const isForItsWorker = ["assignment", "instruction", "place", "computer"].includes(kind);
		const isHeard = isForItsWorker ? this.#worker(task.bot.id) : this.#member(task.requester.id);
		if (kind !== "stop" && !isHeard) return;
		if (kind === "news" && task.workThread) {
			const { requester } = task;
			const views = this.workThreadsOf(requester.id).filter((each) => each.id === task.id);
			await this.env.BOT.getByName(requester.id).workThreadsChanged(views);
			return;
		}
		if (kind === "news") {
			const view = this.tasksOf(task.requester.id).find((each) => each.id === task.id);
			if (view) await this.env.BOT.getByName(task.requester.id).taskChanged(view);
			return;
		}
		let returned = kind === "result" ? this.#tasks.returned(id, taskId) : undefined;
		if (kind === "result" ? !returned : kind === "assignment" && isFinal(task)) return;
		if (this.#tellFails > 0) {
			this.#tellFails--;
			throw new Error("The test stage made the bot unreachable");
		}
		if (kind === "stop") return this.#stopWork(task.id);
		if (kind === "place") {
			await this.#tellHeldAnswers(task.bot.id);
			this.#acknowledge("place");
			return;
		}
		if (kind === "computer") {
			if (waiting) await this.env.BOT.getByName(task.bot.id).computerFree(owner, id, waiting);
			this.#acknowledge("computer");
			return;
		}
		if (kind === "instruction") {
			const instruction = this.#tasks.instruction(id, taskId);
			if (instruction) await this.env.BOT.getByName(task.bot.id).instructed(instruction);
			return;
		}
		await this.#repairBotList();
		if (returned && !returned.failed && !returned.stalled) {
			const isRedirected = returned.steered !== undefined;
			const missing = isRedirected ? [] : await this.#unmet(task);
			await this.#tellLaterFor(task.bot.id);
			if (missing.length && this.#tasks.giveBack(taskId, id, missing) === "returned") return;
			returned = this.#tasks.returned(id, taskId);
			if (!returned) return;
		}
		if (returned) {
			await this.env.BOT.getByName(task.requester.id).resultReturned(owner, returned);
			this.#acknowledge("result");
			return;
		}
		const assignment = this.#tasks.assignment(id, taskId);
		if (!assignment) return;
		const { bot, turn } = assignment.authority;
		const fromThread = this.#threads.threadOf(bot, turn) !== undefined;
		await this.env.BOT.getByName(task.bot.id).assigned(
			owner,
			{ ...assignment, ...(fromThread ? { fromThread: true } : {}) },
			task.workThread && { workspace: await this.#workspaceId(), bot: task.requester.id },
		);
		this.#acknowledge("assignment");
		this.#tasks.move(task.id, "assigned");
	}

	async #tellHeldAnswers(bot: string): Promise<void> {
		const { kv } = this.ctx.storage;
		const isItsOwn = (answered: { bot: string }) => answered.bot === bot;
		const approvals = [...allUnder<ActionApproval>(kv, "tellApproval:")].map(([, each]) => each);
		const uncertain = [...allUnder<StoredAnswer>(kv, "tellUncertain:")].map(([, each]) =>
			readAnswer(each),
		);
		const sites = [...allUnder<BlockedSite>(kv, "tell:")].map(([, each]) => each);
		const told = await Promise.all([
			...approvals.filter(isItsOwn).map((each) => this.#toldApproval(each)),
			...uncertain.filter(isItsOwn).map((each) => this.#toldUncertain(each)),
			...sites.filter(isItsOwn).map((each) => this.#told(each)),
			...this.#reconnects
				.untold()
				.filter(isItsOwn)
				.map((each) => this.#toldReconnect(each)),
		]);
		if (!told.every(Boolean)) throw new Error("A thread with its place back wasn't told to go on");
	}

	async #takeComputerBack(task: string): Promise<void> {
		const idle = () => this.#tasks.idleOnComputer().find((each) => each.task === task);
		const before = idle();
		if (!before) return;
		const { bot, isOver } = before;
		if (isOver) {
			for (const sent of this.#dispatches.by(bot).filter(isShellDispatch)) {
				if (sent.status === "sent")
					throw new Error("A finished thread's command is still being sent");
				await this.#stopSent(sent);
			}
			await this.#stopDittosCommandsFor(bot);
		}
		const ended = new Set<string>();
		for (const sent of this.#mayStillRun(bot)) {
			const mayRun = sent.status === "sent" || (await this.#isRunning(sent));
			if (!mayRun) ended.add(sent.id);
		}
		await this.#tellLater();
		if (!idle()) return;
		const isActing = [...this.#screenActions].some((each) => each.bot === bot);
		const isReadByDitto = [...this.#dittosCommands].some((each) => each.bot === bot);
		if (isActing || isReadByDitto || this.#mayStillRun(bot).some(({ id }) => !ended.has(id))) {
			await this.#watchCommandsLater();
			return;
		}
		this.#releaseScreensOf(bot);
		this.#tasks.giveBackComputer(bot);
		this.#desk.changed();
	}

	#mayStillRun(bot: string): ShellDispatch[] {
		return this.#dispatches
			.by(bot)
			.filter(isShellDispatch)
			.filter(({ status, exit }) => status !== "refused" && exit === undefined);
	}

	#isRunning(sent: ShellDispatch): Promise<boolean> {
		return this.#jobOf(sent).then(
			(job) => job?.state === "running",
			() => true,
		);
	}

	async #stopWork(id: string): Promise<void> {
		const withdrawn = this.#withdrawApprovalsOf([id]);
		if (withdrawn.length > 0) this.#desk.changed();
		await Promise.all(withdrawn.map((each) => this.#toldApproval(each)));
		for (const [bot, turns] of this.#tasks.turnsOf(id)) {
			if (turns.length && this.#worker(bot)) await this.env.BOT.getByName(bot).withdraw(turns);
		}
		const commands = this.#tasks.actionKeys(id).flatMap((key) => this.#dispatches.of(key));
		for (const sent of commands) {
			if (sent.status === "sent") throw new Error("A cancelled command is still being sent");
			await this.#stopSent(sent);
		}
	}

	async #stopSent(sent: Dispatch): Promise<void> {
		if (sent.status === "refused") return;
		if (isShellDispatch(sent)) {
			if (sent.exit === undefined) await this.#stopJob(sent);
			return;
		}
		if (isAppDispatch(sent) || isPushDispatch(sent)) return;
		return unhandledKind(sent);
	}

	async #stopJob(dispatch: ShellDispatch): Promise<void> {
		let read = await this.#jobOf(dispatch);
		if (!read) return;
		if (!dispatch.job) this.#recovered(dispatch, read.job);
		if (read.state === "running") {
			read = await this.#jobOf({ ...dispatch, job: read.job }, "DELETE");
		}
		if (read?.state === "running") throw new Error("A cancelled command is still running");
		const { task, id } = dispatch;
		const sent = this.#dispatches.get(task, id);
		if (!read || !sent || !isShellDispatch(sent)) return;
		this.#dispatches.update(sent, endOf(read));
		this.#tasks.changed(task);
	}

	async reconcileBotList(): Promise<void> {
		const updated = this.#listing.then(() => this.#listBots());
		this.#listing = updated.catch(() => {});
		return updated;
	}

	async #repairOnOpen(faults: OpenFaults): Promise<void> {
		if (faults.failProjection && this.env.TEST_HOOKS === "on") {
			throw new Error("The test stage failed the bot-list update");
		}
		await this.reconcileBotList();
	}

	#recordedAsListed(): boolean {
		return this.ctx.storage.kv.get("listed") === listedAs(this.#members());
	}

	async #repairBotList(): Promise<void> {
		if (!this.#recordedAsListed()) await this.reconcileBotList();
	}

	async #listBots(): Promise<void> {
		const workspaceId = await this.ctx.storage.get<string>("workspaceId");
		if (workspaceId === undefined) return;
		const members = await this.members();
		if (this.#listingFails > 0) {
			this.#listingFails--;
			throw new Error("The test stage failed the bot-list update");
		}
		const db = drizzle(this.env.DB);
		await db.batch([
			db.delete(workspaceBot).where(
				and(
					eq(workspaceBot.workspaceId, workspaceId),
					notInArray(
						workspaceBot.botId,
						members.map((member) => member.id),
					),
				),
			),
			...members.map((member) =>
				db
					.insert(workspaceBot)
					.values({ workspaceId, botId: member.id, name: member.name })
					.onConflictDoUpdate({
						target: [workspaceBot.workspaceId, workspaceBot.botId],
						set: { name: member.name },
						setWhere: ne(workspaceBot.name, member.name),
					}),
			),
		]);
		await this.ctx.storage.put("listed", listedAs(members));
	}

	sharedProfile(): Fact[] {
		return this.#profile.facts();
	}

	sharedPreferences(bot: string): string[] {
		if (!this.#member(bot)) return [];
		return this.#profile.memory.current();
	}

	async share(
		bot: string,
		fact: MovedFact,
		turnId: string,
		origin: string,
	): Promise<{ shared: string } | { refused: string }> {
		const member = this.#member(bot);
		if (!member) return { refused: NOT_A_MEMBER };
		const added = this.#profile.add(
			fact,
			{ by: { id: member.id, name: member.name }, turnId, at: new Date().toISOString() },
			origin,
		);
		return "saved" in added ? { shared: added.saved } : added;
	}

	changeSharedFact(id: string, change: FactEdit): { change: FactChange; facts: Fact[] } | null {
		if (this.#unsharing.has(id)) return null;
		const made = this.#profile.memory.apply(id, change);
		return made ? { change: made, facts: this.#profile.facts() } : null;
	}

	undoSharedChange(id: string): Fact[] | null {
		const fact = this.#profile.memory.changedBy(id);
		if (fact === undefined || this.#unsharing.has(fact)) return null;
		return this.#profile.memory.undo(id) ? this.#profile.facts() : null;
	}

	async unshare(
		id: string,
	): Promise<{ facts: Fact[]; returned: string } | { refused: string } | null> {
		const fact = this.#profile.facts().find((each) => each.id === id && !each.forgotten);
		if (!fact?.shared || this.#unsharing.has(id)) return null;
		const { by, turnId } = fact.shared;
		this.#unsharing.add(id);
		try {
			if (!this.#member(by.id)) {
				return { refused: `${by.name} is no longer on the team, so it can't take this back.` };
			}
			const back = await this.env.BOT.getByName(by.id).takeBack(
				id,
				{ source: fact.source, versions: fact.versions },
				turnId,
			);
			if ("refused" in back) return back;
			this.#profile.remove(id);
			return { facts: this.#profile.facts(), returned: back.kept };
		} finally {
			this.#unsharing.delete(id);
		}
	}

	async openPage(bot: string, task: string, url: string): Promise<OpenedPage> {
		const page = pageToLoad(url);
		if (page === null) return { refused: "not-a-page" };
		if (!this.#worker(bot)) return { refused: "not-a-member" };
		const opened = this.#browsing.then(async (): Promise<OpenedPage> => {
			const barred = this.#barred(bot, task);
			if (barred) return barred;
			const loaded = await this.#openPage(bot, task, page);
			const waiting = "blocked" in loaded && loaded.blocked.find((s) => s.status === "pending");
			const delegated = this.#tasks.ofTurn(bot, task);
			if (waiting && delegated) await this.#tellLaterFor(bot);
			const isStillAsked =
				waiting && this.ctx.storage.kv.get<BlockedSite>(blockedKey(waiting))?.status === "pending";
			if (isStillAsked && delegated) {
				this.#tasks.waitOnOwner(delegated.id, task, { kind: "site", host: waiting.host });
				this.#spread();
			}
			return loaded;
		});
		this.#browsing = opened.catch(() => {});
		return opened;
	}

	async act(worker: string, turn: string, sent: unknown, lastAsk = false): Promise<ActedOnScreen> {
		const action = parseScreenAction(sent);
		if (typeof action === "string") return { refused: "not-an-action", detail: action };
		const barred = await this.#barredFromComputer(worker, turn);
		if (barred) return barred;
		const found = this.#screenFor(worker);
		if ("holders" in found) return this.#waitForScreen(worker, turn, found.holders, lastAsk);
		this.#screenWaits.delete(worker);
		const { screen } = found;
		const acting = { screen, bot: worker };
		this.#screenActions.add(acting);
		try {
			return await this.#inScreenLine(screen, () => this.#actOn(screen, worker, turn, action));
		} finally {
			this.#screenActions.delete(acting);
		}
	}

	async giveBackScreen(bot: string, turn: string): Promise<void> {
		if (!this.#worker(bot)) return;
		const wait = this.#screenWaits.get(bot);
		if (wait?.turn === turn && !wait.gaveUp) this.#screenWaits.delete(bot);
		await Promise.all(
			this.#screens().map((screen) =>
				this.#inScreenLine(screen, async () => {
					const last = this.#screenUse(screen);
					if (last?.held && last.bot === bot && last.turn === turn) {
						this.#useScreen(screen, { ...last, held: false });
					}
				}),
			),
		);
	}

	#screens(): number[] {
		const limit = Number(this.ctx.storage.kv.get("screenLimit") ?? this.env.SCREEN_LIMIT);
		if (!Number.isInteger(limit) || limit < 1 || limit > MOST_SCREENS) {
			throw new Error(`SCREEN_LIMIT must be a whole number from 1 to ${MOST_SCREENS}`);
		}
		return Array.from({ length: limit }, (_, index) => index + 1);
	}

	#screenFor(bot: string): { screen: number } | { holders: string[] } {
		const holders = new Set<string>();
		const free: { screen: number; order: number; usedAt: number }[] = [];
		for (const screen of this.#screens()) {
			const acting = [...this.#screenActions].filter((each) => each.screen === screen);
			const other = acting.find((each) => each.bot !== bot);
			const use = this.#screenUse(screen);
			if (other) holders.add(other.bot);
			else if (use?.held && use.bot !== bot && Date.now() - use.usedAt < SCREEN_IDLE_MS) {
				holders.add(use.bot);
			} else {
				const holds = acting.length > 0 || (use?.held && use.bot === bot);
				const order = holds
					? SCREEN_ORDER.held
					: use?.bot === bot
						? SCREEN_ORDER.ownPage
						: !use
							? SCREEN_ORDER.unused
							: use.held
								? SCREEN_ORDER.leftIdle
								: SCREEN_ORDER.givenBack;
				free.push({ screen, order, usedAt: use?.usedAt ?? 0 });
			}
		}
		const [first] = free.sort((a, b) => a.order - b.order || a.usedAt - b.usedAt);
		return first ? { screen: first.screen } : { holders: [...holders] };
	}

	async #waitForScreen(
		bot: string,
		turn: string,
		holders: string[],
		gaveUp: boolean,
	): Promise<ActedOnScreen> {
		const before = this.#screenWaits.get(bot);
		const since = before?.turn === turn && !before.gaveUp ? before.since : Date.now();
		const wait = { turn, holders, since, askedAt: Date.now(), gaveUp };
		this.#screenWaits.set(bot, wait);
		const members = this.#members();
		const barred = this.#barred(bot, turn);
		if (barred) {
			if (this.#screenWaits.get(bot) === wait) this.#screenWaits.delete(bot);
			return barred;
		}
		const names = holders.map(
			(id) => members.find((each) => each.id === this.#botBehind(id))?.name ?? "Another bot",
		);
		return {
			refused: "busy",
			detail:
				names.length === 1
					? `${names[0]} is using the only one.`
					: `${new Intl.ListFormat("en").format(names)} are using them all.`,
		};
	}

	#inScreenLine<T>(screen: number, work: () => Promise<T>): Promise<T> {
		const done = (this.#screenLines.get(screen) ?? Promise.resolve()).then(work);
		this.#screenLines.set(
			screen,
			done.catch(() => {}),
		);
		return done;
	}

	#screenUse(screen: number): ScreenUse | undefined {
		return this.ctx.storage.kv.get<ScreenUse>(`screen:${screen}`);
	}

	#useScreen(screen: number, use: ScreenUse | undefined): void {
		if (use) this.ctx.storage.kv.put(`screen:${screen}`, use);
		else this.ctx.storage.kv.delete(`screen:${screen}`);
	}

	#forgetScreens(): void {
		const { kv } = this.ctx.storage;
		for (const [key] of kv.list({ prefix: "screen:" })) kv.delete(key);
		this.#screenWaits.clear();
	}

	async #actOn(
		screen: number,
		bot: string,
		turn: string,
		action: ScreenAction,
	): Promise<ActedOnScreen> {
		const barred = await this.#barredFromComputer(bot, turn);
		if (barred) return barred;
		const looks = action.kind === "read" || action.kind === "navigate";
		const takesInput = (use: ScreenUse | undefined) =>
			use?.bot === bot && !use.unread && !(use.held && use.turn !== turn);
		const stopped = !this.#instance.running || this.#starting;
		if (!looks && (stopped || !takesInput(this.#screenUse(screen)))) {
			return { refused: "read-first" };
		}
		if (!(await this.#readyForWork())) return { refused: "stopped" };
		const barredSince = await this.#barredFromComputer(bot, turn);
		if (barredSince) return barredSince;

		const last = this.#screenUse(screen);
		const own = last?.bot === bot ? last : undefined;
		let superseded = own?.held ? (own.superseded ?? []) : [];
		if (superseded.includes(turn) || (!looks && own && !takesInput(own))) {
			return { refused: "read-first" };
		}
		if (own && own.turn !== turn) superseded = [...superseded, own.turn];
		let unread = last?.unread ?? true;
		const after: ScreenUse["after"] =
			last && last.bot !== bot
				? { bot: last.bot, why: last.held ? "idle" : "released" }
				: last?.after;
		if (!last?.held || last.bot !== bot) {
			const blank = last?.bot !== bot;
			if (blank) this.#useScreen(screen, undefined);
			const opened = await this.#instance.control(
				`/screens?screen=${screen}${blank ? "&blank=1" : ""}`,
				{ method: "POST" },
			);
			const answer: unknown = await opened.json().catch(() => null);
			if (opened.status === 409) return { refused: "stopped" };
			if (!opened.ok) throw screenError(answer, opened.status);
			unread = last?.unread || blank || (answer as { started?: unknown } | null)?.started === true;
		}
		const barredNow = await this.#barredFromComputer(bot, turn);
		if (barredNow) return barredNow;
		const ended = this.#ended;
		const use: ScreenUse = { bot, turn, held: true, superseded, usedAt: Date.now(), unread, after };
		this.#useScreen(screen, use);
		if (unread && !looks) return { refused: "read-first" };
		const response = await this.#instance.control(`/act?screen=${screen}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(action),
		});
		const answer: unknown = await response.json().catch(() => null);
		if (response.status === 409) return { refused: "stopped" };
		const reported = readActed(answer);
		if (ended === this.#ended && this.#worker(bot)) {
			this.#useScreen(screen, { ...use, usedAt: Date.now(), unread: unread && !reported });
		}
		if (reported) return reported;
		throw screenError(answer, response.status);
	}

	async gated(
		bot: string,
		turn: string,
		sent: unknown,
		verdict?: Verdict | "unreviewed",
		call?: string,
		hasReadApp = false,
		timeout?: number,
	): Promise<GatedOutcome> {
		const action = parseShellAction(sent);
		if (typeof action === "string") return { refused: "not-an-action", detail: action };
		if (timeout !== undefined && !isCommandLimit(timeout)) {
			const detail = `timeout takes 1 to ${COMMAND_SECONDS.most} whole seconds`;
			return { refused: "not-an-action", detail };
		}
		if (!this.#worker(bot)) return { refused: "not-a-member" };
		const delegated = this.#tasks.ofTurn(bot, turn);
		const scope = delegated?.id ?? this.#scopeOf(bot, turn);
		const sentIn = delegated?.id ?? turn;
		const of = delegated ? undefined : bot;
		const digest = await digestOf(bot, scope, action);
		return this.#inLine(
			async (): Promise<GatedOutcome> => {
				const barred = this.#barred(bot, turn);
				if (barred) return barred;
				const rule = ruleFor(this.#rules(), action);
				if (rule?.effect === "deny") return { refused: "denied", rule };
				const sentBefore = this.#dispatches.latest(sentIn, digest);
				const unheard = sentBefore && (await this.#unheard(sentBefore, turn));
				if (unheard) return unheard;
				for (const open of this.#dispatches.open(sentIn, of)) {
					const earlier = await this.#unheard(open, turn);
					if (delegated && earlier && "refused" in earlier) return earlier;
				}
				await this.#tellLaterFor(bot);
				const barredSince = this.#barred(bot, turn);
				if (barredSince) return barredSince;
				const send = { bot, task: sentIn, turn, call, digest, action, timeout };
				if (sentBefore?.status === "unknown") {
					return await this.#runCommand(send, { retry: sentBefore });
				}
				const latest = this.#approvalOf(scope, send);
				if (latest?.status === "declined" || latest?.status === "expired") {
					return { refused: latest.status, approval: latest };
				}
				if (latest?.status === "pending") return { refused: "awaiting-approval", approval: latest };
				if (latest?.status === "approved") {
					return await this.#runCommand(send, { approval: latest });
				}
				if (!this.#onlyOwnerDecides(bot, turn) && rule?.effect !== "ask") {
					const hasReadPrivateData = hasReadApp || this.#codeOnComputer.of(bot) !== undefined;
					if ((rule && !hasReadPrivateData) || verdict === "allow") {
						return await this.#runCommand(send, rule ? { rule } : {});
					}
					if (verdict === "unreviewed") {
						return (await this.#barredFromComputer(bot, turn)) ?? { refused: "needs-review" };
					}
				}
				return this.#askOwner({ bot, task: scope, turn, action, digest });
			},
			() => (this.#tasks.isCancelled(bot, turn) ? this.#spread() : undefined),
		);
	}

	#onlyOwnerDecides(bot: string, turn: string): boolean {
		const delegated = this.#tasks.ofTurn(bot, turn);
		const line = delegated
			? this.#tasks.lineOf(delegated.id, this.#scopeOf)
			: [this.#scopeOf(bot, turn)];
		return (
			this.#dispatches.unsettled(delegated?.id ?? turn, delegated ? undefined : bot) ||
			this.#approvals().some((each) => line.includes(each.task) && each.status === "declined")
		);
	}

	#askOwner(
		request: Pick<ActionApproval, "bot" | "task" | "action" | "digest"> & { turn: string },
	): NotRun {
		const asked: ActionApproval = {
			...request,
			id: `approval-${crypto.randomUUID()}`,
			status: "pending",
			askedAt: new Date().toISOString(),
		};
		this.ctx.storage.kv.put(`approval:${asked.id}`, asked);
		this.#desk.changed();
		const { bot, turn } = request;
		const delegated = this.#tasks.ofTurn(bot, turn);
		if (delegated) {
			this.#tasks.waitOnOwner(delegated.id, turn, { kind: "approval", id: asked.id });
			this.#spread();
		}
		return { refused: "needs-approval", approval: asked };
	}

	async #gatedChange(
		bot: string,
		turn: string,
		{ proposes: action, why }: ProposedChange,
		order: AppOrder,
		call: string,
		standing: ChangeStanding | undefined,
	): Promise<ChangeOutcome | ReviewNeeded> {
		const delegated = this.#tasks.ofTurn(bot, turn);
		const scope = delegated?.id ?? this.#scopeOf(bot, turn);
		const task = delegated?.id ?? turn;
		const digest = await digestOf(bot, scope, action);
		const send = { bot, task, turn, call, digest, action };
		return this.#inChangeLine(bot, async (): Promise<ChangeOutcome | ReviewNeeded> => {
			await this.#tellLaterFor(bot);
			const settled = this.#settledChange(this.#sentBy(bot, turn, call, order));
			if (settled) return settled;
			const refused = why();
			if (refused) return { refused: "app-refused", why: refused };
			const rule = ruleFor(this.#rules(), action);
			if (rule?.effect === "deny") return { refused: "denied", rule };
			const before = this.#dispatches.latest(task, digest);
			const unanswered = before && (await this.#unheardChange(before, turn));
			if (unanswered) return unanswered;
			const lost =
				delegated && this.#dispatches.open(task).find(({ status }) => status === "unknown");
			if (lost) return this.#lost(lost, turn);
			if (before?.status === "unknown") return this.#runChange(send, { retry: before }, why);
			const latest = this.#approvalOf(scope, send);
			if (latest?.status === "declined" || latest?.status === "expired") {
				return { refused: latest.status, approval: latest };
			}
			if (latest?.status === "pending") {
				const approval = { ...latest, turn };
				this.ctx.storage.kv.put(`approval:${latest.id}`, approval);
				return { refused: "awaiting-approval", approval };
			}
			if (latest?.status === "approved" && !latest.tooLate) {
				return this.#runChange(send, { approval: latest }, why);
			}
			const isRepeated = before?.status === "done";
			if (
				rule?.effect === "allow" &&
				standing &&
				!isRepeated &&
				!(standing.hasReadApp && alwaysAsksAfterReading(action)) &&
				!this.#onlyOwnerDecides(bot, turn)
			) {
				const { hasReadApp, review } = standing;
				if (hasReadApp && !review) return { needsReview: action, digest };
				const isReviewed = review?.verdict === "allow" && review.digest === digest;
				if (!hasReadApp || isReviewed) return this.#runChange(send, { rule }, why);
			}
			return this.#askOwner({ bot, task: scope, turn, action, digest });
		});
	}

	#inChangeLine<T>(bot: string, work: () => Promise<T>): Promise<T> {
		const done = (this.#changing.get(bot) ?? Promise.resolve()).then(work);
		const line = done
			.catch(() => {})
			.then(() => {
				if (this.#changing.get(bot) === line) this.#changing.delete(bot);
			});
		this.#changing.set(bot, line);
		return done;
	}

	#sentBy(
		bot: string,
		turn: string,
		call: string,
		{ action, args }: Pick<AppOrder, "action" | "args">,
	): AppDispatch | undefined {
		const asSent = argumentsAsSent(action, args);
		if ("refused" in asSent) return undefined;
		return this.#dispatches
			.of(this.#tasks.ofTurn(bot, turn)?.id ?? turn)
			.filter(isAppDispatch)
			.filter(
				(sent) =>
					sent.bot === bot &&
					sent.turn === turn &&
					sent.call === call &&
					sent.action.action === action &&
					sameArguments(argumentsOf(sent.action.args), asSent.args),
			)
			.at(-1);
	}

	#settledChange(sent: AppDispatch | undefined): ChangeOutcome | undefined {
		if (sent?.status === "done") {
			return { changed: sent.action, ...(sent.result && { answer: sent.result }), found: true };
		}
		return sent?.status === "refused" && sent.why
			? { refused: "app-refused", why: sent.why }
			: undefined;
	}

	async #unheardChange(sent: Dispatch, turn: string): Promise<NotRun | undefined> {
		return sent.status === "unknown" ? this.#unanswered(sent, turn) : undefined;
	}

	async #runChange(
		sent: Proposed<AppChangeAction>,
		{ approval, rule, retry }: Permit,
		why: ProposedChange["why"],
	): Promise<ChangeOutcome> {
		const { bot, turn, action } = sent;
		const unopened = await this.#appCalls.openForChange(bot, action, why);
		if (unopened) {
			const isSignedOut = "failed" in unopened && unopened.failed === "access-lost";
			if (approval && isSignedOut) this.#holdUp(approval.id);
			return { refused: "app-refused", why: unopened };
		}
		await this.#tellLaterFor(bot);
		let used: ActionApproval | undefined;
		if (approval) {
			const now = this.#approvals().find(({ id }) => id === approval.id);
			if (now?.status === "expired") return { refused: "expired", approval: now };
			if (now?.tooLate === "access-ended")
				return { refused: "app-refused", why: { refused: "off" } };
			if (now?.status !== "approved" || now.tooLate) {
				return { refused: "app-refused", why: { refused: "cancelled" } };
			}
			used = { ...now, status: "used", usedAt: new Date().toISOString() };
		}
		if (retry) {
			const now = this.#dispatches.get(retry.task, retry.id);
			if (!now || !retryAllowed(now)) return this.#lost(now ?? retry, turn);
		}
		if (rule) {
			const now = ruleFor(this.#rules(), action);
			if (now?.effect === "deny") return { refused: "denied", rule: now };
			if (now?.effect !== "allow" || this.#onlyOwnerDecides(bot, turn)) {
				const task = this.#tasks.ofTurn(bot, turn)?.id ?? this.#scopeOf(bot, turn);
				return this.#askOwner({ bot, task, turn, action, digest: sent.digest });
			}
		}
		const by = used ? "approval" : rule ? "rule" : "retry";
		const dispatch = await this.#dispatches.begin({ ...sent, by } as const, used);
		if (used) this.#desk.changed();
		const refused = why();
		if (refused) {
			this.#dispatches.update<AppDispatch>(dispatch, { status: "refused" });
			return { refused: "app-refused", why: refused };
		}
		const { connection, app, action: slug, args } = action;
		const ended = this.#appCalls.record({ bot, app: app.id, connection, action: slug });
		const answer = await this.#credentials()
			.sendAppChange(connection, bot, slug, argumentsOf(args))
			.catch((error: unknown) => {
				console.error("An app change's answer was lost:", error);
				return { lost: true } as const;
			});
		if ("lost" in answer) {
			ended("lost");
			return this.#lost(dispatch, turn);
		}
		if ("refused" in answer) {
			ended(answer.refused.failed);
			this.#dispatches.update<AppDispatch>(dispatch, { status: "refused", why: answer.refused });
			return { refused: "app-refused", why: answer.refused };
		}
		const isDropped = answer.changed === null || why() !== undefined;
		ended(isDropped && answer.changed !== null ? "discarded" : "answered");
		const kept = isDropped ? undefined : partOf(answer.changed ?? "");
		this.#dispatches.update<AppDispatch>(dispatch, {
			status: "done",
			...(kept && { result: kept }),
		});
		if (this.#tasks.get(sent.task)) this.#tasks.changed(sent.task);
		this.#spread();
		return { changed: action, ...(kept && { answer: kept }) };
	}

	openPullRequest(bot: string, turn: string, sent: unknown, call: string): Promise<PushOutcome> {
		const asked = readPullRequestAsked(sent);
		if (typeof asked === "string") return Promise.resolve({ problem: asked });
		return this.#inChangeLine(bot, () => this.#proposePush(bot, turn, asked, call));
	}

	async #proposePush(
		worker: string,
		turn: string,
		asked: PullRequestAsked,
		call: string,
	): Promise<PushOutcome> {
		const refused = (why: GitRefusal) => ({ problem: whyGitRefused(why, asked.repository) });
		if (!this.#isWorkThread(worker)) return refused("not-a-thread");
		await this.#tellLaterFor(worker);
		const barred = this.#barred(worker, turn);
		if (barred) return barred;
		const task = this.#tasks.ofTurn(worker, turn)?.id ?? turn;
		for (const open of this.#dispatches.open(task).filter(({ status }) => status === "unknown")) {
			const unheard = await this.#unheard(open, turn);
			if (unheard && "refused" in unheard) return unheard;
		}
		const chosen = this.#appAccess.repositoryNamed(worker, asked.repository);
		const app = (await this.#appCalls.usable(worker)).find(
			(each) => each.connection === chosen?.connection,
		);
		if (!chosen || !app) return refused("not-switched-on");
		const { connection, repository } = chosen;
		const { branch, folder, title, body } = asked;
		const standing = await this.#credentials().branchStanding(connection, repository, branch);
		if ("refused" in standing) return refused(standing.refused);
		const { into, intoCommit, commit: branchCommit } = standing;
		if (branch.toLowerCase() === into.toLowerCase()) {
			return {
				problem: `Ditto never pushes to ${into}, the default branch. Give a new branch name.`,
			};
		}
		const isOwnPush = ({ action, status }: PushDispatch) =>
			status !== "refused" &&
			isSameRepository(action.repository, repository.name) &&
			action.branch === branch &&
			action.commit === branchCommit;
		if (
			branchCommit !== null &&
			!this.#dispatches.by(worker).filter(isPushDispatch).some(isOwnPush)
		) {
			return {
				problem: `${branch} is already on GitHub with work this thread didn't push. Give a new branch name.`,
			};
		}
		const waiting =
			this.#tasks.get(task)?.waitsFor?.kind === "approval"
				? this.#pushesAsked(worker, turn, asked, ["pending"]).find(
						({ action }) =>
							action.kind === "push" && action.title === title && action.body === body,
					)
				: undefined;
		if (waiting) return { refused: "awaiting-approval", approval: waiting };
		const busy = await this.#barredFromComputer(worker, turn);
		if (busy) {
			if (busy.refused === "computer-busy") {
				for (const each of this.#pushesAsked(worker, turn, asked, ["approved"])) {
					this.#holdUp(each.id);
				}
			}
			return busy;
		}
		if (!(await this.#readyForWork())) return { refused: "stopped" };
		await this.#keepFolderFor({ bot: worker, task });
		const inspected = { repository: repository.name, folder, intoCommit, branchCommit };
		const read = await this.#runForDitto({ bot: worker, turn }, inspectionCommand(inspected));
		const stoppedSince = this.#barred(worker, turn);
		if (stoppedSince) return stoppedSince;
		if (!read) return { problem: "The computer didn't answer, so nothing was pushed. Try again." };
		const found = readInspection(read.output, read.truncated);
		if ("problem" in found) return { problem: found.problem };
		if ("workflowFiles" in found) {
			const { workflowFiles, commit } = found;
			await this.#runForDitto({ bot: worker, turn }, patchCommand(inspected, commit, branch));
			const patch = await this.publish(worker, turn, patchName(branch));
			return "published" in patch
				? { workflowFiles, patch: patch.published }
				: {
						problem: `Ditto can't push changes to workflow files, and no patch was published: ${patch.detail ?? patch.refused}. The commits are still in the folder. The files: ${workflowFiles.join(", ")}`,
					};
		}
		const action: PushAction = {
			kind: "push",
			connection,
			app: app.app,
			...(app.who && { who: app.who }),
			repository: repository.name,
			branch,
			into,
			commit: found.commit,
			files: found.files,
			title,
			body,
		};
		const digest = await digestOf(worker, task, action);
		const planned = { bot: worker, task, turn, call, digest, action, folder, branchCommit };
		const before = this.#dispatches.latest(task, digest);
		if (before && isPushDispatch(before)) {
			if (before.opened) return { opened: before.opened, found: true };
			if (before.status === "pushed") return this.#openApproved(before, turn);
			if (before.status === "unknown") {
				return (await this.#unanswered(before, turn)) ?? this.#push(planned, { retry: before });
			}
		}
		await this.#tellLaterFor(worker);
		const barredSince = this.#barred(worker, turn);
		if (barredSince) return barredSince;
		const latest = this.#approvalOf(task, planned);
		if (latest?.status === "declined" || latest?.status === "expired") {
			return { refused: latest.status, approval: latest };
		}
		if (latest?.status === "pending") {
			const approval = { ...latest, turn };
			this.ctx.storage.kv.put(`approval:${latest.id}`, approval);
			return { refused: "awaiting-approval", approval };
		}
		if (latest?.status === "approved" && !latest.tooLate) {
			return this.#push(planned, { approval: latest });
		}
		for (const each of this.#pushesAsked(worker, turn, asked, ["pending", "approved"])) {
			const replaced: ActionApproval = { ...each, status: "withdrawn", replaced: true };
			this.ctx.storage.kv.put(`approval:${each.id}`, replaced);
		}
		return this.#askOwner({ bot: worker, task, turn, action, digest });
	}

	#pushesAsked(
		bot: string,
		turn: string,
		{ repository, branch }: Pick<PushAction, "repository" | "branch">,
		statuses: ActionApproval["status"][],
	): ActionApproval[] {
		return this.#approvals().filter(
			({ action, status, ...each }) =>
				each.bot === bot &&
				each.turn === turn &&
				statuses.includes(status) &&
				action.kind === "push" &&
				isSameRepository(action.repository, repository) &&
				action.branch === branch,
		);
	}

	async #push(
		{ folder, branchCommit, ...sent }: PlannedPush,
		{ approval, retry }: Pick<Permit, "approval" | "retry">,
	): Promise<PushOutcome> {
		const { bot, turn, action } = sent;
		const whyNot = async (): Promise<PushOutcome | undefined> => {
			const barred = await this.#barredFromComputer(bot, turn);
			if (approval && barred?.refused === "computer-busy") this.#holdUp(approval.id);
			if (barred || this.#hasAccessFor(bot, action)) return barred;
			return { problem: whyGitRefused("not-switched-on", action.repository) };
		};
		await this.#lookAtPushesLater();
		const early = await whyNot();
		if (early) return early;
		let used: ActionApproval | undefined;
		if (approval) {
			const now = this.#approvals().find(({ id }) => id === approval.id);
			if (now?.status === "expired") return { refused: "expired", approval: now };
			if (now?.status !== "approved" || now.tooLate) return { refused: "cancelled" };
			used = { ...now, status: "used", usedAt: new Date().toISOString() };
		}
		if (retry) {
			const now = this.#dispatches.get(retry.task, retry.id);
			if (!now || !retryAllowed(now)) return this.#lost(now ?? retry, turn);
		}
		const by = used ? "approval" : "retry";
		const dispatch = await this.#dispatches.begin({ ...sent, by } as const, used);
		await this.#lookAtPushesLater();
		if (used) this.#desk.changed();
		const late = await whyNot();
		if (late) {
			this.#dispatches.update<PushDispatch>(dispatch, { status: "refused" });
			return late;
		}
		if (branchCommit === action.commit) return this.#openApproved(this.#arrived(dispatch), turn);
		const { repository, branch, commit } = action;
		const push = { repository, branch, from: branchCommit, commit, isSpent: false };
		const job = await this.#runForDitto({ bot, turn, push }, pushCommand(folder, action));
		const said = job?.output.trim().slice(-1_000);
		const wasSent = push.isSpent;
		push.isSpent = true;
		if (!wasSent) {
			this.#dispatches.update<PushDispatch>(dispatch, { status: "refused" });
			return this.#barred(bot, turn) ?? { problem: "Nothing was pushed.", said };
		}
		const standing = await this.#standingOf(dispatch);
		if (standing === "arrived") return this.#openApproved(this.#arrived(dispatch), turn);
		if (standing === "absent") {
			const refusal = job && refusalIn(job.output);
			if (refusal) {
				this.#dispatches.update<PushDispatch>(dispatch, { status: "refused" });
				return { problem: "GitHub refused the push, so nothing changed there.", said: refusal };
			}
			return this.#lost(dispatch, turn, { missing: true });
		}
		return this.#lost(dispatch, turn);
	}

	async #openApproved(sent: PushDispatch, turn: string): Promise<PushOutcome> {
		const { bot, task, action } = sent;
		await this.#lookAtPushesLater();
		const barred = this.#barred(bot, turn);
		if (barred) return barred;
		const { connection, branch, into, commit, title, body } = action;
		const chosen = this.#appAccess.repositoryNamed(bot, action.repository);
		const unopened = (why: string) => ({
			problem: `${branch} was pushed, but no pull request was opened: ${why}`,
		});
		if (chosen?.connection !== connection) {
			return unopened(whyGitRefused("not-switched-on", action.repository));
		}
		const answer = await this.#credentials()
			.openPullRequest(connection, chosen.repository, { branch, into, commit, title, body })
			.catch((error: unknown) => {
				console.error("A pull request's answer was lost:", error);
				return { lost: true } as const;
			});
		if ("lost" in answer) return this.#lost(sent, turn);
		if ("refused" in answer) {
			return unopened(
				answer.refused === "refused-by-github"
					? "GitHub refused it. The owner can open it on GitHub."
					: whyGitRefused(answer.refused, action.repository),
			);
		}
		const { opened } = answer;
		await this.#tellLaterFor(bot);
		this.ctx.storage.transactionSync(() => {
			this.#dispatches.update<PushDispatch>(sent, { status: "done", opened });
			this.#tasks.pullRequestOpened(task, opened);
			this.#tasks.changed(task);
		});
		this.#spread();
		return { opened };
	}

	#arrived(sent: PushDispatch): PushDispatch {
		const { lostAt: _, ...found } = sent;
		return this.#dispatches.update<PushDispatch>(found, { status: "pushed" });
	}

	async #standingOf({ bot, action }: PushDispatch): Promise<PushStanding> {
		const chosen = this.#appAccess.repositoryNamed(bot, action.repository);
		if (chosen?.connection !== action.connection) return "no-access";
		const found = await this.#credentials()
			.branchStanding(action.connection, chosen.repository, action.branch)
			.catch((error: unknown) => {
				console.error("A push wasn't looked up:", error);
				return { refused: "unavailable" } as const;
			});
		if (!("refused" in found)) return found.commit === action.commit ? "arrived" : "absent";
		return found.refused === "unavailable" ? "unavailable" : "no-access";
	}

	async #unheardPush(before: PushDispatch, turn: string): Promise<NotRun | undefined> {
		if (before.status !== "unknown") return undefined;
		if (!isLookedFor(before)) return this.#unanswered(before, turn);
		const standing = await this.#standingOf(before);
		await this.#tellLaterFor(before.bot);
		const sent = this.#dispatches.get(before.task, before.id);
		if (!sent || !isPushDispatch(sent)) return undefined;
		if (!isLookedFor(sent)) return this.#unheardPush(sent, turn);
		if (standing === "arrived") {
			this.ctx.storage.transactionSync(() => {
				this.#arrived(sent);
				this.#goesOnAfter(sent);
			});
			this.#spread();
			await this.#waitOnNext(sent.bot, turn);
			return undefined;
		}
		if (standing !== "absent") return this.#lost(sent, turn);
		return this.#lost(sent, turn, { missing: true });
	}

	async #lookAtPushesLater(): Promise<void> {
		if ((await this.listSchedules("lookAtPushes")).length === 0) await this.#lookAtPushesAgain();
	}

	#lookAtPushesAgain(): Promise<unknown> {
		const wait = this.env.TEST_HOOKS === "on" ? LOOK_AT_PUSHES_TEST_MS : LOOK_AT_PUSHES_MS;
		return this.schedule(new Date(Date.now() + wait), "lookAtPushes");
	}

	async lookAtPushes(): Promise<void> {
		const open = () =>
			this.#dispatches
				.pushes()
				.filter((sent) => this.#worker(sent.bot) && (sent.status === "sent" || isLookedFor(sent)));
		for (const { bot, task, id } of open().filter(isLookedFor)) {
			await this.#inChangeLine(bot, () => this.#lookForPush(task, id)).catch((error: unknown) => {
				console.error("A push wasn't settled:", error);
			});
		}
		this.deleteSchedules("lookAtPushes");
		if (open().length > 0) await this.#lookAtPushesAgain();
	}

	async #lookForPush(task: string, id: string): Promise<void> {
		const lost = () => {
			const sent = this.#dispatches.get(task, id);
			return sent && isPushDispatch(sent) && isLookedFor(sent) ? sent : undefined;
		};
		const before = lost();
		const standing = before && (await this.#standingOf(before));
		await this.#tellLater();
		const sent = lost();
		if (!sent || standing === "unavailable") return;
		if (standing === "arrived") {
			const { lostAt: _, ...found } = sent;
			await this.#settleUncertain(found, "found", { status: "pushed" });
			return;
		}
		if (standing === "no-access") {
			await this.#settleUncertain(sent, "declined", {
				answer: "declined",
				answeredAt: new Date().toISOString(),
				tooLate: "access-ended",
			});
			return;
		}
		this.ctx.storage.transactionSync(() => {
			const missing = this.#dispatches.update<PushDispatch>(sent, { missing: true });
			const { waitsFor } = this.#tasks.get(task) ?? {};
			if (waitsFor?.kind === "uncertain" && waitsFor.id === id) {
				this.#tasks.waitOnOwner(task, sent.turn, uncertainWait(missing));
			}
		});
		this.#spread();
	}

	async #runForDitto(work: DittosCommand, command: string): Promise<ShellJob | null> {
		if (this.#barred(work.bot, work.turn)) return null;
		this.#dittosCommands.add(work);
		return this.#readForDitto(work, command).finally(() => this.#dittosCommands.delete(work));
	}

	async #stopDittosCommandsFor(bot: string): Promise<void> {
		for (const { bot: worker, job } of this.#dittosCommands) {
			if (worker !== bot || !job || !this.#instance.running) continue;
			const signal = AbortSignal.timeout(COMMAND_LOOKUP_MS);
			await this.#instance.shell(`/jobs/${job}`, { method: "DELETE", signal });
		}
	}

	async #readForDitto(work: DittosCommand, command: string): Promise<ShellJob | null> {
		const starting = this.#startForDitto(work, command);
		this.#commandsBeingSent.add(starting);
		let read = await starting.finally(() => this.#commandsBeingSent.delete(starting));
		if (!read) return null;
		const { job } = read;
		const until = Date.now() + DITTOS_COMMAND_SECONDS * 1000 + COMMAND_LOOKUP_MS;
		try {
			while (read.state === "running") {
				if (Date.now() > until) return null;
				const signal = AbortSignal.timeout(READ_WAIT_SECONDS * 1000 + COMMAND_LOOKUP_MS);
				const path = `/jobs/${job}?wait=${READ_WAIT_SECONDS}`;
				const response = await this.#instance.shell(path, { signal });
				const next = response.ok ? readJob(await response.json()) : null;
				if (next?.job !== job) return null;
				read = next;
			}
			return read;
		} catch (error) {
			console.error("Ditto's own command wasn't read:", error);
			return null;
		}
	}

	async #startForDitto(work: DittosCommand, command: string): Promise<ShellJob | null> {
		const response = await this.#instance
			.shell("/jobs", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ command, bot: work.bot, timeout: DITTOS_COMMAND_SECONDS }),
			})
			.catch((error: unknown) => {
				console.error("Ditto's own command wasn't started:", error);
				return null;
			});
		const started = readJob(await response?.json().catch(() => null));
		if (response?.status !== 201 || !started) return null;
		work.job = started.job;
		return started;
	}

	#holdUp(id: string): void {
		const key = `approval:${id}`;
		const approval = this.ctx.storage.kv.get<ActionApproval>(key);
		if (approval) this.ctx.storage.kv.put(key, { ...approval, heldUp: true });
	}

	#scopeOf = (bot: string, turn: string): string => this.#threads.scopeOf(bot, turn) ?? turn;

	#inLine<T>(work: () => Promise<T>, after?: () => void): Promise<T> {
		const done = this.#acting.then(work);
		this.#acting = done.catch(() => {}).then(after);
		return done;
	}

	async sent(bot: string, turn: string, call: string): Promise<GatedOutcome | null> {
		if (!this.#worker(bot)) return null;
		const task = this.#tasks.ofTurn(bot, turn)?.id ?? turn;
		return this.#inLine(async () => {
			if (!this.#worker(bot)) return null;
			const dispatch = this.#dispatches
				.of(task)
				.find((each) => each.bot === bot && each.call === call);
			if (!dispatch || dispatch.status === "refused") return null;
			if (isShellDispatch(dispatch)) return this.#sentCommand(dispatch, turn);
			if (isAppDispatch(dispatch) || isPushDispatch(dispatch)) return null;
			return unhandledKind(dispatch);
		});
	}

	async #sentCommand(dispatch: ShellDispatch, turn: string): Promise<GatedOutcome> {
		if (dispatch.job && dispatch.exit !== undefined) {
			const live = await this.#jobOf(dispatch).catch(() => null);
			if (live) return { ran: { status: 201, answer: live }, by: dispatch.by, found: true };
			const answer: ShellJob = {
				job: dispatch.job,
				state: dispatch.stopped ? "killed" : "exited",
				exit: dispatch.exit,
				output: "",
				truncated: false,
			};
			return { ran: { status: 201, answer }, by: dispatch.by, found: true, ended: true };
		}
		const job = await this.#findJob(dispatch);
		return job
			? ({ ran: { status: 201, answer: job }, by: dispatch.by, found: true } as const)
			: this.#lost(dispatch, turn);
	}

	async uncertainIn(bot: string, turn: string): Promise<SentAction | null> {
		if (!this.#worker(bot)) return null;
		const task = this.#tasks.ofTurn(bot, turn)?.id;
		await this.#inChangeLine(bot, async () => {});
		return this.#inLine(async () => {
			for (const open of this.#dispatches.open(task ?? turn, task ? undefined : bot)) {
				const outcome = await this.#unheard(open, turn);
				if (outcome && "refused" in outcome && outcome.refused === "uncertain") {
					return outcome.action;
				}
			}
			return null;
		});
	}

	async #unheard(sent: Dispatch, turn: string): Promise<GatedOutcome | undefined> {
		if (sent.status === "refused") return undefined;
		if (isShellDispatch(sent)) return this.#unheardCommand(sent, turn);
		if (isAppDispatch(sent)) return this.#unheardChange(sent, turn);
		if (isPushDispatch(sent)) return this.#unheardPush(sent, turn);
		return unhandledKind(sent);
	}

	async #unheardCommand(sent: ShellDispatch, turn: string): Promise<GatedOutcome | undefined> {
		const heard = sent.status === "started" && sent.read;
		if (heard && sent.exit !== undefined) return undefined;
		if (heard)
			return (await this.#jobOf(sent).catch(() => null)) ? undefined : this.#lost(sent, turn);
		const found = await this.#findJob(sent);
		if (found) return { ran: { status: 201, answer: found }, by: sent.by, found: true };
		return this.#unanswered(sent, turn);
	}

	async #unanswered(sent: Dispatch, turn: string): Promise<NotRun | undefined> {
		if (sent.status !== "unknown") return this.#lost(sent, turn);
		if (sent.answer === "declined") return { refused: "not-again", action: named(sent) };
		return retryAllowed(sent) ? undefined : this.#lost(sent, turn);
	}

	async #jobOf(sent: ShellDispatch, method: "GET" | "DELETE" = "GET"): Promise<ShellJob | null> {
		if (!this.#instance.running) return null;
		const path = sent.job ? `/jobs/${sent.job}` : `/jobs?operation=${sent.id}`;
		const signal = AbortSignal.timeout(COMMAND_LOOKUP_MS);
		const response = await this.#instance.shell(path, { method, signal });
		if (response.status === 404) return null;
		const job = response.ok ? readJob(await response.json()) : null;
		if (!job || (sent.job && job.job !== sent.job)) throw new Error("Unconfirmed job state");
		return job;
	}

	async #findJob(sent: ShellDispatch): Promise<ShellJob | null> {
		const job = await this.#jobOf(sent).catch(() => null);
		if (job) this.#recovered(sent, job.job);
		return job;
	}

	#recovered(sent: ShellDispatch, job: string): void {
		const { answer: _, answeredAt: __, lostAt: ___, answeredVia: ____, ...found } = sent;
		this.#started(found, job, { recovered: true });
	}

	#started(sent: ShellDispatch, job: string, also: Partial<ShellDispatch> = {}): void {
		const { bot, cursor, task, id } = sent;
		this.ctx.storage.transactionSync(() => {
			this.#dispatches.update(sent, { ...also, status: "started", job });
			if (!this.ctx.storage.kv.get(`job:${job}`)) {
				this.ctx.storage.kv.put<KeptJob>(`job:${job}`, { bot, cursor, dispatch: { task, id } });
			}
			const waitsFor = this.#tasks.get(task)?.waitsFor;
			if (waitsFor?.kind === "uncertain" && waitsFor.id === id) this.#tasks.move(task, "running");
		});
		if (sent.status === "unknown") this.#desk.changed();
	}

	async #lost(
		before: Dispatch,
		turn: string,
		found: Pick<PushDispatch, "missing"> = {},
	): Promise<NotRun> {
		await this.#tellLaterFor(before.bot);
		const sent = this.#dispatches.get(before.task, before.id) ?? before;
		const isAnsweredMeanwhile = sent.answer !== undefined && before.answer === undefined;
		if (isAnsweredMeanwhile) return { refused: "uncertain", action: named(sent) };
		const { answer: _, answeredAt: __, answeredVia: ___, ...asked } = sent;
		const lostAt = sent.lostAt ?? new Date().toISOString();
		this.ctx.storage.transactionSync(() => {
			const lost = this.#dispatches.update<Dispatch>(
				{ ...asked, tooLate: undefined },
				{ turn, status: "unknown", lostAt, ...found },
			);
			if (this.#tasks.get(sent.task)) {
				this.#tasks.waitOnOwner(sent.task, turn, uncertainWait(lost));
			}
		});
		this.#spread();
		if (isPushDispatch(sent)) await this.#lookAtPushesLater();
		return { refused: "uncertain", action: named(sent) };
	}

	#runCommand(sent: Proposed<ShellAction>, permit: Permit): Promise<GatedOutcome> {
		const running = this.#sendCommand(sent, permit);
		this.#commandsBeingSent.add(running);
		return running.finally(() => this.#commandsBeingSent.delete(running));
	}

	async #sendCommand(
		sent: Proposed<ShellAction>,
		{ approval, rule, retry }: Permit,
	): Promise<GatedOutcome> {
		const barred = async () => {
			const why = await this.#barredFromComputer(sent.bot, sent.turn);
			if (approval && why?.refused === "computer-busy") this.#holdUp(approval.id);
			return why;
		};
		const mustWait = await barred();
		if (mustWait) return mustWait;
		if (!(await this.#readyForWork())) return { refused: "stopped" };
		const cursor = await this.#shellCursor();
		if (this.#isWorkThread(sent.bot)) await this.#keepFolderFor(sent);
		const barredBefore = await barred();
		if (barredBefore) return barredBefore;
		let used: ActionApproval | undefined;
		if (approval) {
			const now = asOfNow(approval);
			if (now.status === "expired") return { refused: "expired", approval: now };
			used = { ...approval, status: "used", usedAt: new Date().toISOString() };
		}
		if (retry && !retryAllowed(retry)) return this.#lost(retry, sent.turn);
		const by = used ? "approval" : retry ? "retry" : rule ? "rule" : "review";
		const dispatch = await this.#dispatches.begin({ ...sent, by, cursor }, used);
		if (used) this.#desk.changed();
		const barredSince = this.#barred(sent.bot, sent.turn);
		if (barredSince) {
			this.#dispatches.update<ShellDispatch>(dispatch, { status: "refused" });
			return barredSince;
		}
		const response = await this.#instance
			.shell("/jobs", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					command: sent.action.command,
					bot: sent.bot,
					operation: dispatch.id,
					timeout: sent.timeout ?? COMMAND_SECONDS.usual,
				}),
			})
			.catch((error: unknown) => {
				console.error("A command's answer was lost:", error);
				return null;
			});
		const permit = { ...(used ? { approval: used } : {}), ...(by === "rule" ? { rule } : {}) };
		const answer = readJob(await response?.json().catch(() => null));
		if (response?.status === 201 && answer && !this.ctx.storage.kv.get(`job:${answer.job}`)) {
			this.#started(dispatch, answer.job);
			return { ran: { status: 201, answer }, by, ...permit };
		}
		if (response?.status === 400 || response?.status === 409) {
			this.#dispatches.update<ShellDispatch>(dispatch, { status: "refused" });
			return { refused: "computer-refused", status: response.status, ...permit };
		}
		const found = await this.#findJob(dispatch);
		if (found) return { ran: { status: 201, answer: found }, by, ...permit, found: true };
		return this.#lost(dispatch, sent.turn);
	}

	async #keepFolderFor({ bot, task }: Pick<Dispatch, "bot" | "task">): Promise<void> {
		if ((await this.listSchedules("removeOldFolders")).length === 0) {
			await this.schedule(new Date(Date.now() + FINISHED_FOLDER_MS), "removeOldFolders");
		}
		this.#workThreads.keepFolder(bot, task);
	}

	async removeOldFolders(): Promise<void> {
		await this.#removeFoldersAsOf(Date.now());
	}

	async #removeFoldersAsOf(now: number): Promise<void> {
		const goesAt = ({ task }: WorkThreadFolder) => {
			const kept = this.#tasks.get(task);
			return kept && isFinal(kept) ? Date.parse(kept.updatedAt) + FINISHED_FOLDER_MS : Infinity;
		};
		for (const folder of this.#workThreads.folders().filter((each) => goesAt(each) <= now)) {
			try {
				await this.#deleteFiles(folder.thread);
				this.#workThreads.folderRemoved(folder.thread);
			} catch (error) {
				console.error(`The folder of finished ${folder.thread} wasn't removed:`, error);
			}
		}
		this.deleteSchedules("removeOldFolders");
		const left = this.#workThreads.folders();
		if (left.length === 0) return;
		const next = Math.min(...left.map(goesAt), now + FINISHED_FOLDER_MS);
		await this.schedule(new Date(Math.max(next, now + REMOVE_AGAIN_MS)), "removeOldFolders");
	}

	async #shellCursor(): Promise<KeptJob["cursor"]> {
		const response = await this.#instance.reached(null, Number.MAX_SAFE_INTEGER).catch(() => null);
		const answer: unknown = await response?.json().catch(() => null);
		const { started, latest } = (answer ?? {}) as Record<string, unknown>;
		return typeof started === "string" && typeof latest === "number"
			? { started, after: latest }
			: null;
	}

	async #blockedSince(cursor: KeptJob["cursor"], job: string): Promise<string[]> {
		if (!cursor) return [];
		const response = await this.#instance.blocked(cursor.started, cursor.after).catch(() => null);
		const refusals = readRefusals(await response?.json().catch(() => null));
		if (!response?.ok || !refusals) return [];
		const hosts = refusals.blocked
			.filter(
				(each) =>
					(each.screen === "shell" && (each.job ?? job) === job) ||
					(each.screen === 0 && each.kind === "navigation"),
			)
			.map(({ host }) => host);
		return [...new Set(hosts)];
	}

	async #reachedSince(cursor: KeptJob["cursor"]): Promise<string[] | null> {
		if (!cursor) return null;
		const response = await this.#instance.reached(cursor.started, cursor.after).catch(() => null);
		if (!response?.ok) return null;
		const answer: unknown = await response.json().catch(() => null);
		const { reached } = (answer ?? {}) as Record<string, unknown>;
		if (!Array.isArray(reached)) return null;
		const hosts = reached.flatMap((each: unknown) => {
			const host = (each as { host?: unknown } | null)?.host;
			return typeof host === "string" ? [host] : [];
		});
		return [...new Set(hosts)];
	}

	async job(bot: string, job: string, wait = 0): Promise<ShellJob | null> {
		const read = await this.#readJob(bot, job, wait);
		const privateCode = this.#codeOnComputer.of(bot);
		return read && privateCode ? { ...read, privateCode } : read;
	}

	async #readJob(bot: string, job: string, wait: number): Promise<ShellJob | null> {
		if (!/^[0-9a-f]{32}$/.test(job)) return null;
		const kept = this.ctx.storage.kv.get<KeptJob>(`job:${job}`);
		if (kept?.bot !== bot || !this.#worker(bot)) return null;
		if (kept.awaited) return kept.awaited;
		const seconds = Math.min(Math.max(wait, 0), 60);
		const signal = AbortSignal.timeout(seconds * 1000 + COMMAND_LOOKUP_MS);
		const response = await this.#instance.shell(`/jobs/${job}?wait=${seconds}`, { signal });
		if (!response.ok) return null;
		const read = readJob(await response.json().catch(() => null));
		if (!read || read.job !== job) return null;
		const reached =
			kept.reached !== undefined ? kept.reached : await this.#reachedSince(kept.cursor);
		const blocked = kept.blocked ?? (await this.#blockedSince(kept.cursor, job));
		if (!this.#worker(bot)) return null;
		if (read.state !== "running") {
			const isAwaited = this.#commandWaits.running().some((wait) => wait.job === job);
			this.ctx.storage.kv.put<KeptJob>(`job:${job}`, {
				...kept,
				reached,
				blocked,
				...(isAwaited && { awaited: { ...read, reached, blocked } }),
			});
		}
		const sent = kept.dispatch && this.#dispatches.get(kept.dispatch.task, kept.dispatch.id);
		if (sent && isShellDispatch(sent) && sent.exit === undefined) {
			this.#dispatches.update(sent, {
				read: true,
				...(read.state === "running" ? {} : endOf(read)),
			});
			if (read.state !== "running" && this.#tasks.get(sent.task)) {
				this.#tasks.changed(sent.task);
				this.#spread();
			}
		}
		return { ...read, reached, blocked };
	}

	async awaitCommand(wait: CommandWait): Promise<boolean> {
		const { bot, turn, job } = wait;
		const mayWait = () => this.#commandOf(job)?.bot === bot && !this.#barred(bot, turn);
		if (!mayWait()) return false;
		await this.#watchCommandsLater();
		if (!mayWait() || !this.#commandWaits.begin(wait)) return false;
		await this.#watchCommands();
		this.#spread();
		return true;
	}

	#commandOf(job: string): ShellDispatch | undefined {
		const { dispatch } = this.ctx.storage.kv.get<KeptJob>(`job:${job}`) ?? {};
		const sent = dispatch && this.#dispatches.get(dispatch.task, dispatch.id);
		return sent && isShellDispatch(sent) ? sent : undefined;
	}

	#watchesCommands(): boolean {
		return (
			this.#commandWaits.running().length > 0 ||
			this.#commandWaits.owed().length > 0 ||
			this.#tasks.idleOnComputer().length > 0
		);
	}

	async #watchCommands(): Promise<void> {
		if (this.#watchesCommands()) await this.#watchCommandsLater();
	}

	async #watchCommandsLater(): Promise<void> {
		if ((await this.listSchedules("lookAtCommands")).length === 0) await this.#watchCommandsAgain();
	}

	#watchCommandsAgain(): Promise<unknown> {
		const wait = this.env.TEST_HOOKS === "on" ? WATCH_COMMANDS_TEST_MS : WATCH_COMMANDS_MS;
		return this.schedule(new Date(Date.now() + wait), "lookAtCommands");
	}

	async lookAtCommands(): Promise<void> {
		const jobs = new Set(this.#commandWaits.running().map(({ job }) => job));
		for (const job of jobs) {
			try {
				const end = await this.#endOfCommand(job);
				if (end) this.#commandWaits.settle(job, end);
			} catch (error) {
				console.error("A command a turn waits for wasn't looked up:", error);
			}
		}
		for (const owed of this.#commandWaits.owed()) await this.#toldCommandEnded(owed);
		const idle = this.#tasks.idleOnComputer();
		for (const { task } of idle) {
			await this.#takeComputerBack(task).catch((error: unknown) => {
				console.error("The computer wasn't taken back from a work thread:", error);
			});
		}
		if (idle.length > 0) this.#spread();
		this.deleteSchedules("lookAtCommands");
		if (this.#watchesCommands()) await this.#watchCommandsAgain();
	}

	async #endOfCommand(job: string): Promise<CommandEnd | undefined> {
		const sent = this.#commandOf(job);
		if (!sent) return "lost";
		const live = await this.#jobOf(sent);
		if (live?.state === "running") return undefined;
		const read = live && (await this.job(sent.bot, job));
		if (read) return read.state === "running" ? undefined : { state: read.state, exit: read.exit };
		if (live) throw new Error("Its output wasn't read");
		const { exit, stopped } = this.#commandOf(job) ?? sent;
		return exit === undefined ? "lost" : { state: stopped ? "killed" : "exited", exit };
	}

	async #toldCommandEnded({ id, bot, turn, job, end }: OwedCommandEnd): Promise<void> {
		const owner = await this.ctx.storage.get<string>("owner");
		if (owner && !this.#barred(bot, turn)) {
			const command = this.#commandOf(job)?.action.command ?? "";
			try {
				if (this.#tellFails > 0) {
					this.#tellFails--;
					throw new Error("The test stage made the bot unreachable");
				}
				await this.env.BOT.getByName(bot).commandEnded(owner, { id, turn, job, command, end });
				this.#acknowledge("command");
			} catch (error) {
				console.error("The bot wasn't told that its command ended:", error);
				return;
			}
		}
		this.#commandWaits.told(id);
	}

	async publish(bot: string, turn: string, path: unknown): Promise<PublishOutcome> {
		if (typeof path !== "string" || path.length === 0 || path.length > MAX_PUBLISHED_PATH) {
			return { refused: "not-a-file", detail: "Send the file's path on the computer." };
		}
		const publisher = this.#member(this.#botBehind(bot));
		if (!publisher) return { refused: "not-a-member" };
		if (path.startsWith("/") || path.includes("\0") || path.split("/").includes("..")) {
			return { refused: "not-a-file", detail: `There is no file you can read at ${path}.` };
		}
		const workspaceId = await this.#workspaceId();
		const name = path.split("/").at(-1) ?? "";
		const id = crypto.randomUUID();
		const key = fileKey(workspaceId, "published", `${id}/${name}`);
		if (key === null) {
			return { refused: "not-a-file", detail: `${path} names no file that can be published.` };
		}
		const barred = this.#barred(bot, turn);
		if (barred) return barred;
		if (!(await this.#readyForWork())) return { refused: "stopped" };
		const read = await this.#instance.shell(
			`/files/${encodeURIComponent(bot)}?path=${encodeURIComponent(path)}`,
		);
		const size = read.headers.get("content-length");
		const bytes = Number(size);
		if (
			read.status !== 200 ||
			!read.body ||
			!size ||
			!Number.isSafeInteger(bytes) ||
			bytes < 0 ||
			bytes > MAX_PUBLISHED_BYTES
		) {
			await read.body?.cancel();
			if (read.status === 404) {
				return { refused: "not-a-file", detail: `There is no file you can read at ${path}.` };
			}
			return {
				refused:
					read.status === 413 || bytes > MAX_PUBLISHED_BYTES ? "too-large" : "computer-refused",
			};
		}
		const barredSince = this.#barred(bot, turn);
		if (barredSince) {
			await read.body.cancel();
			return barredSince;
		}
		const publishedAt = new Date().toISOString();
		const delegated = this.#tasks.ofTurn(bot, turn);
		try {
			if (this.#uploadFails > 0 && this.env.TEST_HOOKS === "on") {
				this.#uploadFails--;
				throw new Error("The test stage failed the upload");
			}
			await this.env.FILES.put(key, sized(read.body, bytes), {
				httpMetadata: { contentType: contentTypeOf(name) },
				customMetadata: {
					bot: publisher.id,
					botName: publisher.name,
					task: delegated?.id ?? turn,
					turn,
					path,
					publishedAt,
				},
			});
		} catch (error) {
			await read.body.cancel().catch(() => {});
			const why = error instanceof Error ? error.message : String(error);
			console.error(`Publishing ${path} failed:`, error);
			return { refused: "upload-failed", detail: why };
		}
		const link = publishedLink(workspaceId, `${id}/${name}`);
		if (delegated) {
			this.#tasks.published(delegated.id, { name, bytes, link, path, turn });
			this.#spread();
		}
		return { published: { name, bytes, link, publishedAt } };
	}

	async #workspaceId(): Promise<string> {
		const workspaceId = await this.ctx.storage.get<string>("workspaceId");
		if (workspaceId === undefined) throw new Error("The workspace was never opened");
		return workspaceId;
	}

	#approvals(): ActionApproval[] {
		const all = [...this.ctx.storage.kv.list<ActionApproval>({ prefix: "approval:" })].map(
			([, each]) => each,
		);
		return all
			.filter((each) => isActionKind(each.action.kind))
			.map(asOfNow)
			.sort((a, b) => a.askedAt.localeCompare(b.askedAt));
	}

	approvalsOf(bot: string): ActionApproval[] {
		if (!this.#member(bot)) return [];
		return this.#approvals().filter((each) => each.bot === bot);
	}

	#rules(): ActionRule[] {
		return [...this.ctx.storage.kv.list<ActionRule>({ prefix: "rule:" })]
			.filter(([, rule]) => isRuledKind(rule.kind))
			.map(([, rule]) => rule)
			.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	}

	#addRule(rule: NewRule): ActionRule | null {
		const rules = this.#rules();
		const same = rules.find((each) => each.effect === rule.effect && sameTarget(each, rule));
		if (same) return same;
		if (rules.length >= MAX_RULES) return null;
		const kept: ActionRule = {
			id: `rule-${crypto.randomUUID()}`,
			...rule,
			createdAt: new Date().toISOString(),
		};
		this.ctx.storage.kv.put(`rule:${kept.id}`, kept);
		return kept;
	}

	#approvalOf(
		scope: string,
		sent: Pick<Dispatch, "bot" | "task" | "digest">,
	): ActionApproval | undefined {
		let latest: ActionApproval | undefined;
		for (const each of this.#approvals()) {
			if (each.bot !== sent.bot || each.task !== scope || each.digest !== sent.digest) continue;
			if (each.status === "expired" && each.heldUp) continue;
			if (each.status === "declined" || each.status === "expired") return each;
			if (scope === sent.task || each.turn === sent.task) latest = each;
		}
		return latest;
	}

	async #decide(id: string, body: unknown): Promise<Response> {
		const {
			decision,
			digest,
			via: sentVia = "conversation",
		} = (body ?? {}) as Record<string, unknown>;
		const answers = ["approve", "always", "decline"];
		const via = answeredViaSchema.safeParse(sentVia).data;
		if (
			typeof decision !== "string" ||
			!answers.includes(decision) ||
			typeof digest !== "string" ||
			!via
		) {
			return Response.json(
				{
					error: "Send { decision: approve | always | decline, digest, via?: desk | conversation }",
				},
				{ status: 400 },
			);
		}
		await this.#tellLater();
		const kept = this.ctx.storage.kv.get<ActionApproval>(`approval:${id}`);
		if (!kept || !isActionKind(kept.action.kind))
			return Response.json({ error: "No such request" }, { status: 404 });
		const request = asOfNow(kept);
		const shown = (approval: ActionApproval) =>
			approvalAsShown(approval, this.#botBehind(approval.bot));
		if (request.status !== "pending") {
			return Response.json(
				{ error: `This request is ${request.status}`, approval: shown(request) },
				{ status: 409 },
			);
		}
		if (digest !== request.digest) {
			return Response.json(
				{ error: "The action changed since you saw it; review it again" },
				{ status: 409 },
			);
		}
		const hasAccess = this.#hasAccessFor(request.bot, request.action);
		if (decision === "always" && !mayBeAlwaysAllowed(request.action)) {
			return Response.json(
				{ error: "This action can only be allowed one at a time" },
				{ status: 409 },
			);
		}
		const always =
			decision === "always" && hasAccess && mayBeAlwaysAllowed(request.action)
				? targetOf(request.action)
				: undefined;
		if (always) {
			if (!this.#addRule({ ...always, effect: "allow" })) {
				return Response.json({ error: `You keep ${MAX_RULES} rules already` }, { status: 409 });
			}
		}
		const now = Date.now();
		const approved = decision !== "decline";
		const answered: ActionApproval = {
			...request,
			status: approved ? "approved" : "declined",
			answeredAt: new Date(now).toISOString(),
			...(approved ? { expiresAt: new Date(now + APPROVAL_MS).toISOString() } : {}),
			...(always ? { always: true } : {}),
			answeredVia: via,
			...(approved && !hasAccess ? { tooLate: "access-ended" } : {}),
		};
		this.ctx.storage.kv.put(`approval:${id}`, answered);
		this.#desk.changed();
		this.ctx.storage.kv.put(`tellApproval:${id}`, answered);
		const delegated = this.#tasks.get(request.task);
		if (delegated) {
			const { waitsFor } = delegated;
			if (waitsFor?.kind === "approval" && waitsFor.id === id) {
				this.#tasks.move(delegated.id, "running");
			} else this.#tasks.changed(delegated.id);
			this.#spread();
		}
		const { bot, task, turn = task } = answered;
		await this.#waitOnNext(bot, turn);
		const { waitsFor: next } = await this.#askedOfOwner(delegated?.id ?? turn, bot, turn);
		if (approved && (next || this.#tasks.waitsToGoOn(bot, turn))) this.#holdUp(id);
		await this.#toldApproval(answered);
		return Response.json(shown(this.#approvals().find((each) => each.id === id) ?? answered));
	}

	async #answerUncertain(task: string, id: string, body: unknown): Promise<Response> {
		const { answer, via: sentVia = "conversation" } = (body ?? {}) as Record<string, unknown>;
		const via = answeredViaSchema.safeParse(sentVia).data;
		if ((answer !== "once" && answer !== "declined") || !via) {
			return Response.json(
				{ error: "Send { answer: once | declined, via?: desk | conversation }" },
				{ status: 400 },
			);
		}
		await this.#tellLater();
		const delegated = this.#tasks.get(task);
		const sent = this.#dispatches.get(task, id);
		if (!sent || (!delegated && !this.#member(sent.bot))) {
			return Response.json({ error: "No such action" }, { status: 404 });
		}
		const settled = (error: string) => {
			const action = this.#dispatches.effects(task).find((each) => each.id === id);
			return Response.json({ error, ...(action ? { action } : {}) }, { status: 409 });
		};
		if (sent.status !== "unknown" || sent.answer) return settled("This was already settled");
		if (delegated && isFinal(delegated)) return settled("This task is over");
		if (isPushDispatch(sent) && isLookedFor(sent)) {
			return settled("Ditto is still looking for the branch on GitHub");
		}
		const told = await this.#settleUncertain(sent, answer, {
			answer,
			answeredAt: new Date().toISOString(),
			answeredVia: via,
			...(answer === "once" && !this.#hasAccessFor(sent.bot, sent.action)
				? { tooLate: "access-ended" }
				: {}),
		});
		const answered = this.#dispatches.effects(task).find((each) => each.id === id);
		return Response.json({ ...told, ...(answered ? { action: answered } : {}) });
	}

	#goesOnAfter({ id, task }: Dispatch): void {
		const delegated = this.#tasks.get(task);
		const waitsFor = delegated?.waitsFor;
		if (waitsFor?.kind === "uncertain" && waitsFor.id === id) this.#tasks.move(task, "running");
		else if (delegated) this.#tasks.changed(task);
	}

	async #settleUncertain(
		sent: Dispatch,
		answer: AnsweredAction["answer"],
		change: Partial<Dispatch>,
	): Promise<AnsweredAction> {
		const { id, bot, turn, action } = sent;
		const told: AnsweredAction = { ...action, id, bot, turn, answer };
		this.ctx.storage.transactionSync(() => {
			this.#dispatches.update<Dispatch>(sent, change);
			this.ctx.storage.kv.put(`tellUncertain:${id}`, told);
			this.#goesOnAfter(sent);
		});
		this.#spread();
		await this.#waitOnNext(bot, turn);
		await this.#toldUncertain(told);
		return told;
	}

	async #toldUncertain(answered: AnsweredAction): Promise<boolean> {
		const owner = await this.ctx.storage.get<string>("owner");
		if (this.#tasks.waitsToGoOn(answered.bot, answered.turn)) return true;
		if (owner && this.#worker(answered.bot)) {
			try {
				if (this.#tellFails > 0) {
					this.#tellFails--;
					throw new Error("The test stage made the bot unreachable");
				}
				const { bot, turn } = answered;
				const isOver = await this.env.BOT.getByName(bot).uncertainAnswered(owner, answered);
				if (isOver) this.appTurnOver(bot, turn);
			} catch (error) {
				console.error("The bot wasn't told about its uncertain action:", error);
				return false;
			}
		}
		this.ctx.storage.kv.delete(`tellUncertain:${answered.id}`);
		return true;
	}

	async #toldApproval(approval: ActionApproval): Promise<boolean> {
		const owner = await this.ctx.storage.get<string>("owner");
		if (this.#tasks.waitsToGoOn(approval.bot, approval.turn ?? approval.task)) return true;
		if (owner && this.#worker(approval.bot)) {
			try {
				const { bot, task, turn = task } = approval;
				const isOver = await this.env.BOT.getByName(bot).approvalAnswered(owner, approval);
				if (isOver) this.appTurnOver(bot, turn);
			} catch (error) {
				console.error("The bot wasn't told the owner answered its approval request:", error);
				return false;
			}
		}
		const key = `tellApproval:${approval.id}`;
		const queued = this.ctx.storage.kv.get<ActionApproval>(key);
		if (queued?.status === approval.status && queued.tooLate === approval.tooLate)
			this.ctx.storage.kv.delete(key);
		return true;
	}

	async #cancel(id: string): Promise<Response> {
		await this.#tellLater();
		const task = this.#tasks.get(id);
		if (!task) return Response.json({ error: "No such task" }, { status: 404 });
		if (task.parent) {
			return Response.json({ error: "Cancel the task this is a part of" }, { status: 409 });
		}
		if (isFinal(task) && task.state !== "cancelled") {
			return Response.json({ error: "This task is over" }, { status: 409 });
		}
		const withdrawn = this.#cancelTree(id);
		this.#spread();
		if (withdrawn.length) this.#desk.changed();
		this.ctx.waitUntil(Promise.all(withdrawn.map((each) => this.#toldApproval(each))));
		return Response.json({ cancelled: id });
	}

	#cancelTree(id: string): ActionApproval[] {
		return this.ctx.storage.transactionSync(() =>
			this.#withdrawApprovalsOf(this.#tasks.cancel(id)),
		);
	}

	#withdrawApprovalsOf(tasks: string[]): ActionApproval[] {
		return this.ctx.storage.transactionSync(() => {
			const cancelled = tasks.flatMap((task) => this.#tasks.actionKeys(task));
			this.#reconnects.drop(
				({ bot, turn, status }) => status === "waiting" && this.#tasks.isCancelled(bot, turn),
			);
			this.#commandWaits.drop(({ bot, turn }) => this.#tasks.isCancelled(bot, turn));
			return this.#withdrawApprovals((each) => cancelled.includes(each.task));
		});
	}

	#withdrawApprovals(isEnded: (approval: ActionApproval) => boolean): ActionApproval[] {
		const { kv } = this.ctx.storage;
		return this.#approvals()
			.filter((each) => ["pending", "approved"].includes(each.status) && isEnded(each))
			.map((each): ActionApproval => {
				const withdrawn = { ...each, status: "withdrawn" } as const;
				kv.put(`approval:${each.id}`, withdrawn);
				kv.put(`tellApproval:${each.id}`, withdrawn);
				return withdrawn;
			});
	}

	evict(): void {
		testStageOnly(this.env);
		this.ctx.abort("evicted by the test stage");
	}

	failTellingBots(count: number): void {
		testStageOnly(this.env);
		this.#tellFails = count;
	}

	failListing(count: number): void {
		testStageOnly(this.env);
		this.#listingFails = count;
	}

	loseAcks(of?: LostAck[]): LostAck[] {
		testStageOnly(this.env);
		if (of) this.#lostAcks = new Set(of);
		return [...this.#lostAcks];
	}

	async watchEvery(quietMs: number): Promise<void> {
		testStageOnly(this.env);
		if (!Number.isSafeInteger(quietMs) || quietMs <= 0) {
			throw new RangeError("quietMs must be a positive whole number of milliseconds");
		}
		this.ctx.storage.kv.put("watchQuietMs", quietMs);
		await this.#watchNext();
	}

	#acknowledge(kind: LostAck): void {
		if (this.#lostAcks.delete(kind)) {
			throw new Error(`The test stage lost the acknowledgement of a task's ${kind}`);
		}
	}

	async lifetimeEnded(): Promise<void> {
		if (await this.#extendLifetime()) return;
		const ended = this.#ended;
		try {
			await this.#stop("deadline");
		} catch (error) {
			if (ended === this.#ended) await this.#setDeadline(Date.now() + STOP_AGAIN_MS);
			throw error;
		}
	}

	async #extendLifetime(): Promise<boolean> {
		if (!this.#instance.running || this.#commandWaits.running().length === 0) return false;
		const deadline = this.#lifetime.extend(Date.now());
		if (deadline === null) return false;
		await this.#setDeadline(deadline);
		return true;
	}

	#setDeadline(at: number): Promise<unknown> {
		this.deleteSchedules("lifetimeEnded");
		return this.schedule(new Date(at), "lifetimeEnded");
	}

	override async onActivityExpired(): Promise<void> {
		if (!this.#instance.running || this.#starting || this.#inFlight) return;
		const ended = this.#ended;
		const busy = await this.#instance.busy().catch(() => false);
		if (busy || this.#inFlight || ended !== this.#ended) return;
		await this.#stop();
	}

	override async onStop(): Promise<void> {
		if (this.#starting || !this.ctx.storage.kv.get<ComputerPolicy>("instancePolicy")) return;
		await this.#forgetInstance();
	}

	override async fetch(request: Request): Promise<Response> {
		this.#requests++;
		const upgrading = request.headers.get("upgrade")?.toLowerCase() === "websocket";
		const url = new URL(request.url);
		if (url.pathname === "/computer/screen") {
			if (!upgrading) return Response.json({ error: "Upgrade to a WebSocket" }, { status: 426 });
			if (!this.#instance.running) return Response.json({ error: "Stopped" }, { status: 409 });
			const named = url.searchParams.get("screen") ?? "0";
			const screen = [0, ...this.#screens()].find((each) => String(each) === named);
			if (screen === undefined) return Response.json({ error: "No such screen" }, { status: 404 });
			return this.#instance.view(screen);
		}
		if (upgrading && url.pathname === "/desk") return this.#desk.join();
		if (upgrading) {
			if (url.pathname !== "/") return new Response("Not found", { status: 404 });
			const { 0: client, 1: server } = new WebSocketPair();
			server.accept();
			server.addEventListener("message", (event) => server.send(event.data));
			return new Response(null, { status: 101, webSocket: client });
		}
		const route = `${request.method} ${url.pathname}`;
		try {
			if (route === "GET /computer") return Response.json(await this.#status());
			if (route === "POST /computer/start") {
				const workspaceId = request.headers.get("x-ditto-workspace-id");
				if (!workspaceId) return Response.json({ error: "No workspace" }, { status: 400 });
				return Response.json(await this.#start(workspaceId));
			}
			if (route === "POST /computer/stop") {
				if (url.searchParams.get("unless") === "losing") {
					const answer = await this.#stopUnlessLosing();
					return "losing" in answer
						? Response.json({ error: "Stopping would lose something", ...answer }, { status: 409 })
						: Response.json(answer);
				}
				return Response.json(await this.#stop());
			}
			if (route === "POST /computer/reach") {
				const sent = hostSchema.safeParse(await request.json().catch(() => null));
				const name = exactHost(sent.data?.host);
				if (name === null) {
					return Response.json({ error: "Send { host } as an exact host name" }, { status: 400 });
				}
				return await this.#instance.control(`/reach?host=${name}`, { method: "POST" });
			}
			if (route === "GET /private-code") {
				return Response.json(
					{ repositories: await this.#privateCodeAtRisk() },
					{ headers: { "cache-control": "no-store" } },
				);
			}
			if (route === "GET /hosts") return Response.json(this.#sites());
			if (route === "GET /sites") {
				return Response.json(this.#approvedSites(), { headers: { "cache-control": "no-store" } });
			}
			const sentHost = /^\/hosts\/([^/]+)$/.exec(url.pathname)?.[1];
			if (sentHost && (request.method === "PUT" || request.method === "DELETE")) {
				const host = exactHost(sentHost);
				if (host === null) {
					return Response.json({ error: "Not an exact host name" }, { status: 400 });
				}
				const change = request.method === "PUT" ? "allow" : "remove";
				const made = await this.#changeInSettings(change, { kind: "site" }, { hosts: [host] });
				if (made === "full") {
					return Response.json({ error: `At most ${MAX_HOSTS} hosts` }, { status: 409 });
				}
				return Response.json(this.#sites());
			}
			if (route === "PUT /every-site") {
				const everySite = parseEverySite(await request.json().catch(() => null));
				if (typeof everySite === "string") {
					return Response.json({ error: everySite }, { status: 400 });
				}
				await this.#changeInSettings(
					everySite ? "allow" : "remove",
					{ kind: "all" },
					{ everySite: true },
				);
				return Response.json(this.#sites());
			}
			if (route === "GET /blocked-sites") {
				const sites = await this.ctx.storage.list<BlockedSite>({ prefix: "blocked:" });
				return Response.json({ sites: [...sites.values()] });
			}
			if (route === "GET /computer/refusals") {
				if (!this.#instance.running) return Response.json({ started: null, blocked: [] });
				const response = await this.#instance.blocked(null, 0);
				const refusals = readRefusals(await response.json().catch(() => null));
				if (!response.ok || refusals === null) {
					return Response.json({ error: "The filter did not report" }, { status: 502 });
				}
				return Response.json(refusals);
			}
			const siteRequest = SITE_REQUEST.exec(url.pathname);
			if (siteRequest && request.method === "POST") {
				const [, task = "", host = "", action] = siteRequest;
				const bot = url.searchParams.get("bot") ?? undefined;
				const body: unknown = await request.json().catch(() => null);
				if (action === "/undo") return await this.#undoAnswer(task, host, bot, body);
				if (action === "/read-list") return await this.#readList(task, host, bot, body);
				return await this.#answer(task, host, bot, body);
			}
			if (route === "GET /tasks") {
				const chiefOfStaff = await this.ctx.storage.get<ChiefOfStaff>("chiefOfStaff");
				return Response.json({ tasks: chiefOfStaff ? this.tasksOf(chiefOfStaff.id) : [] });
			}
			if (route === "GET /approvals") return Response.json({ approvals: this.#approvals() });
			if (route === "GET /rules") return Response.json({ rules: this.#rules() });
			if (route === "POST /rules") {
				const rule = parseRule(await request.json().catch(() => null));
				if (typeof rule === "string") return Response.json({ error: rule }, { status: 400 });
				if (rule.kind === "app") {
					const connected = await this.#credentials().connectedApps();
					if (!connected.some(({ id }) => id === rule.connection)) {
						return Response.json({ error: "This account isn’t connected" }, { status: 404 });
					}
				}
				const kept = this.#addRule(rule);
				if (!kept) {
					return Response.json({ error: `You keep ${MAX_RULES} rules already` }, { status: 409 });
				}
				return Response.json(kept, { status: 201 });
			}
			const ruleId = RULE.exec(url.pathname)?.[1];
			if (ruleId && request.method === "DELETE") {
				if (!this.ctx.storage.kv.delete(`rule:${ruleId}`)) {
					return Response.json({ error: "No such rule" }, { status: 404 });
				}
				return new Response(null, { status: 204 });
			}
			const approval = APPROVAL.exec(url.pathname)?.[1];
			if (approval && request.method === "POST") {
				return await this.#decide(approval, await request.json().catch(() => null));
			}
			const stopping = WORK_THREAD_STOP.exec(url.pathname)?.[1];
			if (stopping && request.method === "POST") return await this.#stopForOwner(stopping);
			const cancelling = TASK_CANCEL.exec(url.pathname)?.[1];
			if (cancelling && request.method === "POST") return await this.#cancel(cancelling);
			const [, actionTask, actionId] = TASK_ACTION.exec(url.pathname) ?? [];
			if (actionTask && actionId && request.method === "POST") {
				const body: unknown = await request.json().catch(() => null);
				return await this.#answerUncertain(actionTask, actionId, body);
			}
			const reconnect = RECONNECT.exec(url.pathname)?.[1];
			if (reconnect && request.method === "POST") {
				return await this.#declineReconnect(reconnect, await request.json().catch(() => null));
			}
			if (url.pathname.startsWith("/app-access/")) await this.#tellLater();
			const toAppAccess = await this.#appAccess.answer(request);
			if (toAppAccess) return toAppAccess;
			if (route === "GET /site-sets") return Response.json(this.#siteSets());
			const setId = /^\/site-sets\/([^/]+)$/.exec(url.pathname)?.[1];
			if (setId && (request.method === "PUT" || request.method === "DELETE")) {
				const allows = request.method === "PUT";
				if (allows && !SITE_SETS.some(({ id }) => id === setId)) {
					return Response.json({ error: "No such site set" }, { status: 404 });
				}
				await this.#changeInSettings(
					allows ? "allow" : "remove",
					{ kind: "set", set: setId },
					{ sets: [setId] },
				);
				return Response.json(this.#siteSets());
			}
			if (this.env.TEST_HOOKS === "on" && route === "PUT /__test/computer/synthetic") {
				if (this.#container.running) return Response.json({ error: "Running" }, { status: 409 });
				const sent = syntheticSchema.safeParse(await request.json().catch(() => null));
				if (!sent.success) {
					return Response.json({ error: z.prettifyError(sent.error) }, { status: 400 });
				}
				const answers = sent.data;
				const {
					isolation,
					unreachable = 0,
					ignoresPolicy = false,
					blocks = [],
					holdsPolicy = false,
					jobResponse,
					losesReply,
					runsOn,
					holdsAnswer,
					failedStarts = 0,
					probes,
					failsBackups = [],
					holdsBackups = false,
					holdsRestores = false,
				} = answers;
				if (this.#synthetic) {
					Object.assign(this.#synthetic, { report: isolation, unreachable, ignoresPolicy, blocks });
				} else {
					this.#synthetic = new SyntheticInstance(isolation, unreachable, ignoresPolicy, blocks);
				}
				this.#synthetic.holdsPolicy = holdsPolicy;
				Object.assign(this.#synthetic, { jobResponse, losesReply, runsOn, failedStarts, probes });
				this.#synthetic.holdsAnswer = holdsAnswer;
				Object.assign(this.#synthetic, { failsBackups, holdsBackups, holdsRestores });
				if (answers.workingFiles !== undefined) this.#synthetic.workingFiles = answers.workingFiles;
				if (answers.failsRestores !== undefined)
					this.#synthetic.failsRestores = answers.failsRestores;
				if (answers.onDisk !== undefined) this.#synthetic.onDisk = answers.onDisk;
				if (answers.keptRunning) this.#synthetic.running = true;
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/expire-lifetime") {
				const left = Number(url.searchParams.get("in") ?? 0);
				if (left > 0) {
					await this.#setDeadline(Date.now() + left * 1000);
				} else await this.lifetimeEnded();
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "PUT /__test/computer/fail-uploads") {
				const sent: unknown = await request.json().catch(() => null);
				const count =
					typeof sent === "object" && sent !== null && "count" in sent ? sent.count : null;
				if (typeof count !== "number")
					return Response.json({ error: "Send { count }" }, { status: 400 });
				this.#uploadFails = count;
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/action") {
				const sent: unknown = await request.json().catch(() => null);
				const { bot, task, action, verdict } = (sent ?? {}) as Record<string, unknown>;
				if (typeof bot !== "string" || typeof task !== "string") {
					return Response.json({ error: "Send { bot, task, action }" }, { status: 400 });
				}
				const reviewed = verdict === "allow" || verdict === "ask" ? verdict : undefined;
				return Response.json(await this.gated(bot, task, action, reviewed));
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/release-answer") {
				this.#synthetic?.releaseAnswer();
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "PUT /__test/computer/screen-limit") {
				const sent: unknown = await request.json().catch(() => null);
				const { limit } = (sent ?? {}) as Record<string, unknown>;
				this.ctx.storage.kv.put("screenLimit", limit);
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/screen") {
				const sent: unknown = await request.json().catch(() => null);
				const { bot, turn, action, lastAsk } = (sent ?? {}) as Record<string, unknown>;
				if (typeof bot !== "string" || typeof turn !== "string") {
					return Response.json({ error: "Send { bot, turn, action }" }, { status: 400 });
				}
				if (action !== undefined) {
					return Response.json(await this.act(bot, turn, action, lastAsk === true));
				}
				await this.giveBackScreen(bot, turn);
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/thread-post-live") {
				const sent: unknown = await request.json().catch(() => null);
				const { bot, post } = (sent ?? {}) as Record<string, unknown>;
				if (typeof bot !== "string" || typeof post !== "string") {
					return Response.json({ error: "Send { bot, post }" }, { status: 400 });
				}
				return Response.json({ live: await this.threadPostLive(bot, post) });
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/thread-post-started") {
				const sent: unknown = await request.json().catch(() => null);
				const { bot, post } = (sent ?? {}) as Record<string, unknown>;
				if (typeof bot !== "string" || typeof post !== "string") {
					return Response.json({ error: "Send { bot, post }" }, { status: 400 });
				}
				return Response.json({ started: await this.threadPostStarted(bot, post) });
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/thread-post-stop") {
				const sent: unknown = await request.json().catch(() => null);
				const { bot, post } = (sent ?? {}) as Record<string, unknown>;
				const thread =
					typeof bot === "string" && typeof post === "string" && this.#threads.threadOf(bot, post);
				if (typeof bot !== "string" || typeof post !== "string" || !thread) {
					return Response.json({ error: "Send { bot, post } of a thread post" }, { status: 400 });
				}
				const at = new Date().toISOString();
				this.#threads.stop(thread, { kind: "rate", bot: { id: bot, name: bot }, at, count: 0 });
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "GET /__test/computer/job") {
				const job = await this.job(
					url.searchParams.get("bot") ?? "",
					url.searchParams.get("job") ?? "",
				);
				return job ? Response.json(job) : Response.json({ error: "No such job" }, { status: 404 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "GET /__test/computer/stored") {
				const prefix = url.searchParams.get("prefix") ?? "";
				return Response.json(Object.fromEntries(this.ctx.storage.kv.list({ prefix })));
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/expire-approvals") {
				const { kv } = this.ctx.storage;
				const now = new Date().toISOString();
				for (const [key, each] of kv.list<ActionApproval>({ prefix: "approval:" })) {
					if (each.expiresAt) kv.put(key, { ...each, expiresAt: now });
				}
				this.#desk.changed();
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/forget-addresses") {
				const { kv } = this.ctx.storage;
				for (const [key, { url: _, ...rest }] of allUnder<BlockedSite>(kv, "blocked:")) {
					kv.put<BlockedSite>(key, rest);
				}
				this.#desk.changed();
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/remove-old-folders") {
				const sent: unknown = await request.json().catch(() => null);
				const { afterMs } = (sent ?? {}) as Record<string, unknown>;
				if (typeof afterMs !== "number") {
					return Response.json({ error: "Send { afterMs }" }, { status: 400 });
				}
				await this.#removeFoldersAsOf(Date.now() + afterMs);
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/pass-time") {
				const sent: unknown = await request.json().catch(() => null);
				const ms = typeof sent === "object" && sent !== null && "ms" in sent ? sent.ms : null;
				if (typeof ms !== "number") return Response.json({ error: "Send { ms }" }, { status: 400 });
				const back = (at: string) => new Date(Date.parse(at) - ms).toISOString();
				const { kv } = this.ctx.storage;
				for (const [key, each] of kv.list<ActionApproval>({ prefix: "approval:" })) {
					const moved = { ...each, askedAt: back(each.askedAt) };
					for (const field of ["answeredAt", "expiresAt", "usedAt"] as const) {
						const at = each[field];
						if (at !== undefined) moved[field] = back(at);
					}
					kv.put(key, moved);
				}
				for (const screen of this.#screens()) {
					const use = this.#screenUse(screen);
					if (use) this.#useScreen(screen, { ...use, usedAt: use.usedAt - ms });
				}
				this.#desk.changed();
				return new Response(null, { status: 204 });
			}
			const control = /^\/__test\/computer\/control(\/.*)$/.exec(url.pathname)?.[1];
			if (this.env.TEST_HOOKS === "on" && control) {
				if (!this.#instance.running) return Response.json({ error: "Stopped" }, { status: 409 });
				return await this.#instance.control(control + url.search, { method: request.method });
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			return Response.json({ error: message }, { status: 500 });
		}
		if (route !== "GET /") return Response.json({ error: "Not found" }, { status: 404 });
		return Response.json({
			object: "Workspace",
			container: this.ctx.container !== undefined,
			running: this.ctx.container?.running ?? false,
			requests: this.#requests,
		});
	}

	#sites(): Sites {
		return {
			hosts: this.ctx.storage.kv.get<string[]>("hosts") ?? [],
			everySite: this.ctx.storage.kv.get<boolean>("everySite") ?? false,
		};
	}

	#chosenSets(): string[] {
		return this.ctx.storage.kv.get<string[]>("siteSets") ?? [];
	}

	#siteSets() {
		const chosen = this.#chosenSets();
		return { sets: SITE_SETS.map((set) => ({ ...set, chosen: chosen.includes(set.id) })) };
	}

	#enforced(): Sites {
		const { hosts, everySite } = this.#sites();
		const chosen = siteSetHosts(this.#chosenSets());
		return { hosts: [...new Set([...hosts, ...chosen])], everySite };
	}

	#approvedSites(): ApprovedSites {
		const running = this.#network().verified ? "confirmed" : "unconfirmed";
		const computer = this.#starting ? "starting" : this.#instance.running ? running : "stopped";
		return { ...this.#siteChoice(), computer };
	}

	#siteChoice(): SiteChoice {
		return { ...this.#sites(), sets: this.#chosenSets() };
	}

	async #changeInSettings(
		change: "allow" | "remove",
		answer: SiteAnswer,
		sites: Partial<SiteChoice>,
	): Promise<"full" | "changed"> {
		const allows = change === "allow";
		if (allows) await this.#tellLater();
		const chosen = this.#siteChoice();
		const changed: SiteChoice = { ...NO_SITES, ...sites };
		const next = allows ? joined(chosen, changed) : without(chosen, changed);
		if (next.hosts.length > Math.max(MAX_HOSTS, chosen.hosts.length)) return "full";
		const asked = [...this.ctx.storage.kv.list<BlockedSite>({ prefix: "blocked:" })];
		const added = without(changed, chosen);
		const addsNothing = !added.everySite && added.hosts.length + added.sets.length === 0;
		const mayBeThisAddRepeated = (each: BlockedSite) =>
			allows && addsNothing && each.answeredVia === "settings";
		const overruled = Object.fromEntries(
			asked.flatMap(([key, each]) =>
				each.status === "pending" || mayBeThisAddRepeated(each)
					? []
					: [[key, overruledBy(changed, each)]],
			),
		);
		const waiting = allows ? asked.find(([, each]) => settles(changed, each))?.[1] : undefined;
		const answered: BlockedSite | undefined = waiting && {
			...waiting,
			status: "allowed",
			answer,
			added,
			answeredAt: new Date().toISOString(),
			answeredVia: "settings",
		};
		const settled = answered ? [answered, ...this.#settledWith(answered, changed)] : [];
		const revision = this.#siteRevision() + 1;
		await this.#saveSites(
			{
				hosts: next.hosts,
				siteSets: next.sets,
				everySite: next.everySite,
				...(changed.everySite || !allows ? { siteSettingsRevision: revision } : {}),
				...overruled,
				...this.#changedSites(settled),
			},
			revision,
		);
		if (settled.length > 0) {
			this.#desk.changed();
			await this.#tellBots(settled);
		}
		return "changed";
	}

	#reopen(request: BlockedSite): BlockedSite {
		const reopened = waitingAgain(request);
		this.ctx.storage.kv.put(blockedKey(request), reopened);
		this.#leaveAnswerToTheRest(request);
		return reopened;
	}

	#leaveAnswerToTheRest(reopened: BlockedSite): void {
		const lead = blockedKey(reopened);
		const { kv } = this.ctx.storage;
		const settled = [...kv.list<BlockedSite>({ prefix: "blocked:" })].filter(
			([, { settledBy }]) => settledBy && blockedKey(settledBy) === lead,
		);
		const heir = settled.find(([, { host }]) => covers(this.#siteChoice(), host)) ?? settled[0];
		if (!heir) return;
		const { task, host, bot } = heir[1];
		for (const [key, { settledBy: _, ...each }] of settled) {
			kv.put<BlockedSite>(
				key,
				key === heir[0]
					? { ...each, added: reopened.added }
					: { ...each, settledBy: { task, host, bot } },
			);
		}
	}

	#siteRevision(): number {
		return this.ctx.storage.kv.get<number>("siteChoiceRevision") ?? 0;
	}

	async #saveSites(entries: Record<string, unknown>, revision = this.#siteRevision() + 1) {
		const { kv } = this.ctx.storage;
		this.ctx.storage.transactionSync(() => {
			for (const [key, value] of Object.entries(entries)) {
				if (value === undefined) kv.delete(key);
				else kv.put(key, value);
			}
			kv.put("siteChoiceRevision", revision);
		});
		await this.#sendSites();
	}

	async #status(): Promise<ComputerStatus> {
		if (!this.#instance.running)
			return {
				computer: "stopped",
				files: this.#filesBackups(),
				...this.#whetherFilesUnsaved(),
				...this.#whetherStarting(),
			};
		const policy = this.ctx.storage.kv.get<ComputerPolicy>("instancePolicy") ?? null;
		const isolation = this.ctx.storage.kv.get<IsolationCheck>("isolation") ?? null;
		const [deadline] = await this.listSchedules("lifetimeEnded");
		return {
			computer: "running",
			...this.#whetherStarting(),
			policy,
			deadline: deadline ? new Date(deadline.time * 1000).toISOString() : null,
			isolation,
			network: this.#network(),
			files: this.#filesBackups(),
			filesRestore: this.ctx.storage.kv.get<FilesRestore>("filesRestore") ?? null,
			...this.#whetherFilesUnsaved(),
			...(await this.#whoseScreens()),
		};
	}

	#whetherFilesUnsaved(): { filesUnsaved?: FilesUnsaved } {
		const unsaved = this.ctx.storage.kv.get<FilesUnsaved>(FILES_UNSAVED);
		const bots = [...new Set(unsaved?.bots.map((worker) => this.#botBehind(worker)))].filter(
			(bot) => this.#member(bot),
		);
		return unsaved && bots.length > 0 ? { filesUnsaved: { ...unsaved, bots } } : {};
	}

	#whetherStarting(): { starting?: true } {
		return this.#starting ? { starting: true } : {};
	}

	async #whoseScreens(): Promise<{ screens: HeldScreen[]; waiting: ScreenWait[] }> {
		const members = await this.members();
		const named = (...workers: string[]) =>
			[...new Set(workers.map((worker) => this.#botBehind(worker)))].flatMap((id) => {
				const bot = members.find((member) => member.id === id);
				return bot ? [{ id, name: bot.name }] : [];
			});
		const screens = this.#screens().flatMap((screen): HeldScreen[] => {
			const use = this.#screenUse(screen);
			const [bot] = use?.held ? named(use.bot) : [];
			const after = use?.after && { ...use.after, bot: this.#botBehind(use.after.bot) };
			return bot ? [{ screen, bot, after }] : [];
		});
		const now = Date.now();
		const waiting = [...this.#screenWaits]
			.filter(([, { askedAt, gaveUp }]) => gaveUp || now - askedAt < SCREEN_WAIT_SILENT_MS)
			.sort(([, a], [, b]) => a.since - b.since)
			.flatMap(([id, { since, holders, gaveUp }]) =>
				named(id).map((bot) => ({
					bot,
					holders: named(...holders),
					waited: Math.floor((now - since) / 1000),
					gaveUp,
				})),
			);
		return { screens, waiting };
	}

	#network(): NetworkStatus {
		const refused = (reason: IsolationFailure, detail: string): NetworkStatus => ({
			verified: false,
			reason,
			detail,
		});
		const isolation = this.ctx.storage.kv.get<IsolationCheck>("isolation");
		const policy = this.ctx.storage.kv.get<ComputerPolicy>("instancePolicy");
		if (this.#starting || !isolation || !policy) {
			return refused("unchecked", "The computer's isolation is not checked yet for this start.");
		}
		const checkedRevision = this.ctx.storage.kv.get<number>("checkedSiteChoiceRevision") ?? 0;
		if (checkedRevision !== this.#siteRevision() || !sameSites(policy, this.#enforced())) {
			return refused(
				"list-changed",
				"The approved sites changed, and the computer has not confirmed them yet.",
			);
		}
		if (isolation.problem) return { verified: false, ...isolation.problem };
		return { verified: true };
	}

	async #readyForWork(): Promise<boolean> {
		if (!this.#instance.running || this.#starting) await this.#start(await this.#workspaceId());
		await this.#sending;
		if (!this.#instance.running) return false;
		let network = this.#network();
		if (!network.verified && network.reason === "list-changed") {
			await this.#sendSites();
			network = this.#network();
		}
		if (!network.verified && !this.#isFenced(network)) throw new Error(network.detail);
		return true;
	}

	#isFenced(network: NetworkStatus): boolean {
		if (network.verified) return true;
		const localDockerCannotFence =
			this.env.TEST_HOOKS === "on" && !this.#synthetic && network.reason === "fence-absent";
		return localDockerCannotFence;
	}

	async #start(workspaceId: string): Promise<ComputerStatus & { reused: boolean }> {
		if (this.#starting) {
			await this.#starting;
			return { ...(await this.#status()), reused: true };
		}
		if (this.#instance.running) return { ...(await this.#status()), reused: true };

		const deadline = this.#lifetime.begin(Date.now());
		const revision = this.#siteRevision();
		const policy: ComputerPolicy = { workspaceId, ...this.#enforced() };
		this.#starting = (async () => {
			await this.ctx.storage.delete(["isolation", "checkedSiteChoiceRevision", "filesRestore"]);
			this.#forgetScreens();
			await this.ctx.storage.put("instancePolicy", policy);
			await this.#setDeadline(deadline);
			try {
				const before = this.#ended;
				try {
					await this.#instance.start(policy);
				} catch (error) {
					if (this.#instance.running || before !== this.#ended) throw error;
					await scheduler.wait(500);
					if (before !== this.#ended) throw error;
					await this.#instance.start(policy);
				}
				this.renewActivityTimeout();
				await this.#restoreFiles();
				await this.#scheduleCheckpoint();
				await this.#checkPolicy(policy, revision, () => this.#instance.control("/isolation"));
			} catch (error) {
				await this.#stop();
				throw error;
			}
		})();
		try {
			await this.#starting;
		} finally {
			this.#starting = undefined;
		}
		return { ...(await this.#status()), reused: false };
	}

	async #stop(reason: "orderly" | "saved" | "deadline" = "orderly"): Promise<ComputerStatus> {
		if (this.#instance.running) {
			const ended = this.#ended;
			if (reason === "orderly") await this.#backUpFiles(await this.#savingTimeBeforeStop());
			if (reason === "deadline") await this.#saveAtDeadline();
			const stoppedMeanwhile = ended !== this.#ended;
			if (stoppedMeanwhile) return this.#status();
			await this.#instance.destroy();
		}
		await this.#forgetInstance();
		return {
			computer: "stopped",
			files: this.#filesBackups(),
			...this.#whetherFilesUnsaved(),
		};
	}

	async #saveAtDeadline(): Promise<void> {
		const ended = this.#ended;
		const bots = await this.#backUpFiles(this.#lifetime.savingTimeLeft(Date.now()));
		const { kv } = this.ctx.storage;
		const hadFiles = kv.get<FilesRestore>("filesRestore") !== undefined;
		await this.#tellLater();
		if (ended !== this.#ended || !hadFiles) return;
		const before = kv.get<FilesUnsaved>(FILES_UNSAVED)?.bots ?? [];
		this.ctx.storage.transactionSync(() => {
			if (bots.length === 0) kv.delete(FILES_UNSAVED);
			else kv.put<FilesUnsaved>(FILES_UNSAVED, { stoppedAt: new Date().toISOString(), bots });
			this.#tellOfFilesIn([...before, ...bots]);
		});
		this.#spread();
	}

	async #timeToDeadline(): Promise<number> {
		const [deadline] = await this.listSchedules("lifetimeEnded");
		return deadline ? deadline.time * 1000 - Date.now() : 0;
	}

	async #savingTimeBeforeStop(): Promise<number> {
		return Math.min(this.#savingBeforeStopMs, await this.#timeToDeadline());
	}

	async #stopUnlessLosing(): Promise<ComputerStatus | { losing: StopLoss[] }> {
		const before = await this.#losingToStop();
		if (before.length) return { losing: before };
		for (let pass = 1; pass <= BACKUPS_BEFORE_STOP; pass++) {
			const unsaved = await this.#backUpFiles(await this.#savingTimeBeforeStop());
			const losing = await this.#losingToStop();
			if (unsaved.length > 0 && this.#instance.running && !losing.includes("files"))
				losing.push("files");
			if (losing.length) return { losing };
		}
		return this.#stop("saved");
	}

	async #losingToStop(): Promise<StopLoss[]> {
		await this.#starting?.catch(() => {});
		if (!this.#instance.running) return [];
		const mayRunCommands = await this.#instance.busy().catch(() => true);
		if (!this.#instance.running) return [];
		const onScreen = this.#screens().some((screen) => this.#screenUse(screen)?.held);
		const losing: StopLoss[] = [];
		if (mayRunCommands || this.#inFlight || onScreen) losing.push("work");
		if (this.ctx.storage.kv.get<FilesRestore>("filesRestore") !== "restored") losing.push("files");
		return losing;
	}

	#filesBackups(): FilesBackup[] {
		return [...this.ctx.storage.kv.list<KeptFiles>({ prefix: FILES_KEPT })].map(
			([key, { savedAt, bytes }]) => ({ bot: key.slice(FILES_KEPT.length), savedAt, bytes }),
		);
	}

	async #filesKey(name: string): Promise<string> {
		const key = fileKey(await this.#workspaceId(), "home", `${name}.tar.gz`);
		if (!key) throw new Error(`${name} makes no file key`);
		return key;
	}

	#unfinishedThreadsWithFolders(): string[] {
		return this.#workThreads.folders().flatMap(({ thread, task }) => {
			const kept = this.#tasks.get(task);
			return kept && !isFinal(kept) ? [thread] : [];
		});
	}

	async #restoreFiles(): Promise<void> {
		const restored = this.#files.then(async () => {
			const ended = this.#ended;
			let outcome: FilesRestore = "restored";
			const members = this.#members().map(({ id }) => id);
			for (const id of [...members, ...this.#unfinishedThreadsWithFolders()]) {
				if (!(await this.#restoreFolder(id))) outcome = "failed";
				if (ended !== this.#ended) return;
			}
			this.ctx.storage.kv.put("filesRestore", outcome);
		});
		this.#files = restored.catch(() => {});
		await restored;
	}

	async #restoreFolder(bot: string): Promise<boolean> {
		for (let attempt = 1; attempt <= RESTORE_ATTEMPTS; attempt++) {
			try {
				const backup = await this.env.FILES.get(await this.#filesKey(bot));
				if (backup) await this.#instance.restoreFiles(bot, backup.body, backup.size);
				return true;
			} catch (error) {
				console.error(`The folder of ${bot} wasn't restored (attempt ${attempt}):`, error);
			}
		}
		return false;
	}

	async #backUpFiles(withinMs: number): Promise<string[]> {
		const ended = this.#ended;
		const inUse = () => [
			...this.#members().map(({ id }) => id),
			...this.#unfinishedThreadsWithFolders(),
		];
		const unsaved = new Set(inUse());
		const stillUnsaved = () => inUse().filter((id) => unsaved.has(id));
		if (withinMs <= 0) return stillUnsaved();
		const controller = new AbortController();
		const { signal } = controller;
		const saved = this.#files.then(async () => {
			const finished = this.#workThreads.folders().map(({ thread }) => thread);
			for (const id of new Set([...inUse(), ...finished])) {
				if (signal.aborted || ended !== this.#ended || !this.#instance.running) return;
				if (this.ctx.storage.kv.get<FilesRestore>("filesRestore") !== "restored") return;
				try {
					await this.#backUpFolder(id, signal);
					unsaved.delete(id);
				} catch (error) {
					unsaved.add(id);
					console.error(`The folder of ${id} wasn't backed up:`, error);
				}
			}
		});
		this.#files = saved.catch((error: unknown) => {
			console.error("The working files weren't backed up:", error);
		});
		const timer = setTimeout(() => controller.abort(), withinMs);
		try {
			await Promise.race([
				this.#files,
				new Promise<void>((resolve) =>
					signal.addEventListener("abort", () => resolve(), { once: true }),
				),
			]);
		} finally {
			clearTimeout(timer);
		}
		return stillUnsaved();
	}

	async #backUpFolder(bot: string, signal: AbortSignal): Promise<void> {
		const { kv } = this.ctx.storage;
		const savedAt = new Date().toISOString();
		const last = kv.get<KeptFiles>(FILES_KEPT + bot)?.fingerprint ?? null;
		const now = await this.#instance.files(bot, last, signal);
		if (!now?.archive) return;
		const { body, bytes } = now.archive;
		await this.env.FILES.put(await this.#filesKey(bot), sized(body, bytes, signal), {
			httpMetadata: { contentType: "application/gzip" },
			customMetadata: { savedAt, fingerprint: now.fingerprint },
		});
		const keep = () =>
			kv.put<KeptFiles>(FILES_KEPT + bot, { savedAt, bytes, fingerprint: now.fingerprint });
		if (!kv.get<FilesUnsaved>(FILES_UNSAVED)?.bots.includes(bot)) return keep();
		await this.#deliverAfter(() =>
			this.ctx.storage.transactionSync(() => {
				keep();
				this.#tellOfFilesIn([bot]);
			}),
		);
	}

	async #scheduleCheckpoint(): Promise<void> {
		this.deleteSchedules("checkpointFiles");
		const seconds = Number(this.env.COMPUTER_CHECKPOINT_SECONDS ?? CHECKPOINT_SECONDS);
		if (!Number.isFinite(seconds) || seconds <= 0) {
			throw new Error("COMPUTER_CHECKPOINT_SECONDS must be a positive number");
		}
		await this.schedule(seconds, "checkpointFiles");
	}

	async checkpointFiles(): Promise<void> {
		if (!this.#instance.running) return;
		await this.#backUpFiles(await this.#timeToDeadline());
		if (this.#instance.running) await this.#scheduleCheckpoint();
	}

	async #sendSites(): Promise<void> {
		const sent = this.#sending.then(async () => {
			await this.#starting?.catch(() => {});
			const started = this.ctx.storage.kv.get<ComputerPolicy>("instancePolicy");
			if (!this.#instance.running || !started) return;
			const revision = this.#siteRevision();
			const policy: ComputerPolicy = {
				workspaceId: started.workspaceId,
				...this.#enforced(),
			};
			await this.#checkPolicy(policy, revision, () => this.#instance.policy(policy));
		});
		this.#sending = sent.catch(() => {});
		await sent;
	}

	async #checkPolicy(policy: ComputerPolicy, revision: number, ask: () => Promise<Response>) {
		const ended = this.#ended;
		const current = () =>
			this.#instance.running && ended === this.#ended && revision === this.#siteRevision();
		let report: IsolationReport = null;
		for (let attempt = 1; attempt <= ISOLATION_ATTEMPTS; attempt++) {
			if (!current()) return;
			try {
				const response = await ask();
				report = { status: response.status, body: await response.text() };
				break;
			} catch (error) {
				console.error(`The isolation report did not arrive (attempt ${attempt})`, error);
			}
			if (attempt < ISOLATION_ATTEMPTS) await scheduler.wait(ISOLATION_RETRY_MS);
		}
		if (report?.status === 200) report = await this.#probedAgain(report);
		if (!current()) return;
		await this.ctx.storage.put({
			instancePolicy: policy,
			isolation: checkIsolation(policy, report),
			checkedSiteChoiceRevision: revision,
		});
	}

	async #probedAgain(report: { status: number; body: string }): Promise<IsolationReport> {
		let parsed: unknown;
		try {
			parsed = JSON.parse(report.body);
		} catch {
			return report;
		}
		if (typeof parsed !== "object" || parsed === null) return report;
		const response = await this.#instance.shell("/probe").catch(() => null);
		let bypass: unknown = null;
		if (response?.ok) bypass = await response.json().catch(() => null);
		return { ...report, body: JSON.stringify({ ...parsed, bypass }) };
	}

	async #openPage(
		bot: string,
		task: string,
		{ host, url }: { host: string; url: string },
	): Promise<OpenedPage> {
		if (!(await this.#readyForWork())) return { refused: "stopped" };
		await this.#keepRefusals();
		const barred = this.#barred(bot, task);
		if (barred) return barred;
		this.ctx.storage.kv.put<Loading>(LOADING, { bot, task, url });
		let status: number | undefined;
		let error: string | undefined;
		try {
			const reach = `/reach?url=${encodeURIComponent(url)}`;
			const response = await this.#instance.control(reach, { method: "POST" });
			const answer: unknown = await response.json().catch(() => null);
			const reached = (answer ?? {}) as Record<string, unknown>;
			if (typeof reached.status === "number") status = reached.status;
			const why = reached.error ?? reached.requestError;
			if (typeof why === "string") error = why;
			else if (!response.ok) error = `The computer answered ${response.status}`;
		} catch (failed) {
			error = failed instanceof Error ? failed.message : String(failed);
		}
		const sites = await this.#keepRefusals(REFUSALS_TRIES);
		const blocked = sites.filter((site) => site.kind === "navigation");
		return {
			host,
			blocked,
			...(status === undefined ? {} : { status }),
			...(error ? { error } : {}),
		};
	}

	async #keepRefusals(tries = 1): Promise<BlockedSite[]> {
		let read: { refusals: Refusal[]; cursor: RefusalCursor };
		for (let attempt = 1; ; attempt++) {
			try {
				read = await this.#refusalsSince();
				break;
			} catch (error) {
				if (attempt >= tries) throw error;
				await new Promise((resolve) => setTimeout(resolve, REFUSALS_RETRY_MS));
			}
		}
		const { kv } = this.ctx.storage;
		const loading = kv.get<Loading>(LOADING);
		const touched: Map<string, BlockedSite> =
			loading && this.#worker(loading.bot)
				? this.#blockedRecords(loading, read.refusals)
				: new Map();
		this.ctx.storage.transactionSync(() => {
			for (const [key, site] of touched) kv.put(key, site);
			kv.put<RefusalCursor>("refusalCursor", read.cursor);
			kv.delete(LOADING);
		});
		if (touched.size > 0) this.#desk.changed();
		return [...touched.values()];
	}

	async #refusalsSince(): Promise<{ refusals: Refusal[]; cursor: RefusalCursor }> {
		const cursor = this.ctx.storage.kv.get<RefusalCursor>("refusalCursor");
		const response = await this.#instance.blocked(cursor?.started ?? null, cursor?.seq ?? 0);
		const answer: unknown = await response.json().catch(() => null);
		const refusals = readRefusals(answer);
		if (!response.ok || refusals === null) {
			throw new Error(`The computer's filter did not report what it refused (${response.status})`);
		}
		const read = cursor?.started === refusals.started ? cursor.seq : 0;
		const seq = Math.max(read, ...refusals.blocked.map((refusal) => refusal.seq));
		return { refusals: refusals.blocked, cursor: { started: refusals.started, seq } };
	}

	#blockedRecords({ bot, task, url }: Loading, refusals: Refusal[]): Map<string, BlockedSite> {
		const touched = new Map<string, BlockedSite>();
		for (const { host, kind, at, screen } of refusals) {
			if (screen !== "load") continue;
			const key = blockedKey({ task, host, bot });
			const recorded = touched.get(key) ?? this.ctx.storage.kv.get<BlockedSite>(key);
			const asksAgain =
				kind === "navigation" &&
				recorded?.overruledInSettings &&
				covers(recorded.overruledInSettings, host) &&
				!covers(this.#siteChoice(), host);
			const kept = asksAgain ? this.#reopen(recorded) : recorded;
			touched.set(
				key,
				kept
					? {
							...kept,
							...(url && kept.status === "pending" && { url }),
							kind: kept.kind === "navigation" ? kept.kind : kind,
							lastAt: at,
						}
					: {
							task,
							bot,
							host,
							...(url && { url }),
							kind,
							screen,
							status: "pending",
							firstAt: at,
							lastAt: at,
						},
			);
		}
		return touched;
	}

	async siteRequests(bot: string): Promise<BlockedSite[]> {
		if (!this.#worker(bot)) return [];
		const sites = await this.ctx.storage.list<BlockedSite>({ prefix: "blocked:" });
		return [...sites.values()].filter((site) => site.kind === "navigation" && site.bot === bot);
	}

	async #siteRequest(task: string, host: string, bot?: string) {
		const found = [
			...this.ctx.storage.kv.list<BlockedSite>({ prefix: `blocked:${task}:${host}:` }),
		].flatMap(([key, request]) =>
			request.kind === "navigation" &&
			request.task === task &&
			request.host === host &&
			this.#worker(request.bot) &&
			(bot === undefined || [request.bot, this.#botBehind(request.bot)].includes(bot))
				? [{ key, request }]
				: [],
		);
		return found.length === 1 ? (found[0] ?? null) : null;
	}

	async #answer(
		task: string,
		host: string,
		bot: string | undefined,
		body: unknown,
	): Promise<Response> {
		await this.#tellLater();
		const found = await this.#siteRequest(task, host, bot);
		if (!found) return Response.json({ error: "No such site request" }, { status: 404 });
		if (found.request.status !== "pending") {
			return Response.json(
				{ error: "This request is answered already", request: this.#shown(found.request) },
				{ status: 409 },
			);
		}
		const answer = parseAnswer(body);
		if (typeof answer === "string") return Response.json({ error: answer }, { status: 400 });
		const { via: sentVia = "conversation", url } = (body ?? {}) as Record<string, unknown>;
		const via = answeredViaSchema.safeParse(sentVia).data;
		if (!via) {
			return Response.json({ error: "Send via: desk | conversation" }, { status: 400 });
		}
		if (url !== found.request.url) {
			return Response.json(
				{
					error: "The bot wants to open another address by now. Look at it again",
					request: this.#shown(found.request),
				},
				{ status: 409 },
			);
		}

		const { hosts, everySite } = this.#sites();
		const chosen = this.#chosenSets();
		const asked = askedBy(host, answer);
		const restricts = isRestriction(answer);
		const restricted =
			restricts && everySite
				? [...(await this.ctx.storage.list<BlockedSite>({ prefix: "blocked:" }))].flatMap(
						([key, other]) =>
							other.status === "allowed" && stillAskedBy(other).everySite ? [key] : [],
					)
				: undefined;
		const revision = this.#siteRevision() + 1;
		const added: SitesAdded = {
			hosts: asked.hosts.filter((each) => !hosts.includes(each)),
			sets: asked.sets.filter((each) => !chosen.includes(each)),
			everySite: asked.everySite && !everySite,
			...(restricted ? { restricted } : {}),
			...(restricts ? { restrictionRevision: revision } : {}),
		};
		if (hosts.length + added.hosts.length > MAX_HOSTS) {
			return Response.json({ error: `At most ${MAX_HOSTS} hosts` }, { status: 400 });
		}
		const answered: BlockedSite = {
			...found.request,
			status: answer.kind === "not-now" ? "declined" : "allowed",
			answer,
			added,
			answeredAt: new Date().toISOString(),
			answeredVia: via,
		};
		const settled = [answered, ...this.#settledWith(answered, asked)];
		await this.#saveSites(
			{
				hosts: [...hosts, ...added.hosts],
				siteSets: [...chosen, ...added.sets],
				everySite: !restricts && (everySite || added.everySite),
				...this.#changedSites(settled),
			},
			revision,
		);
		this.#desk.changed();
		await this.#tellBots(settled);
		return Response.json(this.#shown(answered));
	}

	#settledWith(answered: BlockedSite, allowed: SiteChoice): BlockedSite[] {
		const { task, host, bot, status, answer, answeredAt, answeredVia } = answered;
		const settledBy = { task, host, bot };
		const asked = [...this.ctx.storage.kv.list<BlockedSite>({ prefix: "blocked:" })];
		return asked.flatMap(([key, request]) =>
			key !== blockedKey(answered) && settles(allowed, request)
				? [{ ...request, status, answer, answeredAt, answeredVia, settledBy }]
				: [],
		);
	}

	#changedSites(requests: BlockedSite[]): Record<string, BlockedSite> {
		return Object.fromEntries(
			requests.flatMap((each) => [
				[blockedKey(each), each],
				[tellKey(each), each],
			]),
		);
	}

	async #moveTaskOn({ bot, task }: BlockedSite): Promise<void> {
		const asked = await this.siteRequests(bot);
		const delegated = this.#tasks.stillIn(bot, task);
		if (delegated?.waitsFor?.kind !== "site") return;
		const still = asked.find(
			(each) =>
				each.status === "pending" && this.#tasks.stillIn(bot, each.task)?.id === delegated.id,
		);
		if (!still) {
			this.#tasks.move(delegated.id, "running");
			await this.#waitOnNext(bot, task);
		} else if (still.host !== delegated.waitsFor.host) {
			this.#tasks.waitOnOwner(delegated.id, still.task, { kind: "site", host: still.host });
		}
		this.#spread();
	}

	async #undoAnswer(
		task: string,
		host: string,
		bot: string | undefined,
		body: unknown,
	): Promise<Response> {
		await this.#tellLater();
		const found = await this.#siteRequest(task, host, bot);
		if (!found) return Response.json({ error: "No such site request" }, { status: 404 });
		const { request } = found;
		if (request.status === "pending") {
			return Response.json({ error: "There is no answer to undo" }, { status: 409 });
		}
		const { answeredAt } = (body ?? {}) as Record<string, unknown>;
		if (answeredAt !== undefined && answeredAt !== request.answeredAt) {
			return Response.json(
				{ error: "A newer answer replaced the one you saw", request: this.#shown(request) },
				{ status: 409 },
			);
		}
		const standing = await this.ctx.storage.list<BlockedSite>({ prefix: "blocked:" });
		const lead = blockedKey(request.settledBy ?? request);
		const undone: BlockedSite[] = [];
		for (const [key, each] of standing) {
			if (blockedKey(each.settledBy ?? each) !== lead) continue;
			undone.push(each);
			standing.delete(key);
		}
		const added: SitesAdded = undone.find(({ settledBy }) => !settledBy)?.added ?? NO_SITES;
		const changed: Record<string, unknown> = {};
		const keep = (asks: (asked: SiteChoice) => boolean, take: (into: SitesAdded) => void) => {
			for (const [key, other] of standing) {
				if (other.status !== "allowed" || other.settledBy) continue;
				if (!asks(stillAskedBy(other))) continue;
				const into = other.added ?? { hosts: [], sets: [], everySite: false };
				take(into);
				changed[key] = { ...other, added: into };
				standing.set(key, changed[key] as BlockedSite);
				return true;
			}
			return false;
		};
		const removedHosts = added.hosts.filter(
			(each) =>
				!keep(
					(asked) => asked.hosts.includes(each),
					(into) => into.hosts.push(each),
				),
		);
		const removedSets = added.sets.filter(
			(each) =>
				!keep(
					(asked) => asked.sets.includes(each),
					(into) => into.sets.push(each),
				),
		);
		const everySiteOff =
			added.everySite &&
			!keep(
				(asked) => asked.everySite,
				(into) => {
					into.everySite = true;
				},
			);
		const { hosts, everySite } = this.#sites();
		const chosen = this.#chosenSets();
		const settingsRevision = this.ctx.storage.kv.get<number>("siteSettingsRevision") ?? 0;
		const { restricted, restrictionRevision = 0 } = added;
		const restores =
			restricted !== undefined &&
			restrictionRevision >= settingsRevision &&
			allowedAgain(restricted, standing);
		const next = restores ? nextRestriction(standing, restrictionRevision) : undefined;
		if (
			next &&
			next.revision > restrictionRevision &&
			next.request.added &&
			next.request.added.restricted === undefined
		) {
			changed[next.key] = {
				...next.request,
				added: { ...next.request.added, restricted },
			};
		}
		const waiting = undone.filter(({ bot }) => this.#worker(bot)).map(waitingAgain);
		for (const each of undone) if (!this.#worker(each.bot)) changed[blockedKey(each)] = undefined;
		await this.#saveSites({
			...changed,
			hosts: hosts.filter((each) => !removedHosts.includes(each)),
			siteSets: chosen.filter((each) => !removedSets.includes(each)),
			everySite: (everySite && !everySiteOff) || (restores && !next),
			...this.#changedSites(waiting),
		});
		this.#desk.changed();
		await this.#tellBots(waiting);
		return Response.json(this.#shown(waitingAgain(request)));
	}

	#shown(request: BlockedSite): BlockedSite {
		return siteAsShown(request, (worker) => this.#botBehind(worker));
	}

	async #readList(
		task: string,
		host: string,
		bot: string | undefined,
		body: unknown,
	): Promise<Response> {
		const found = await this.#siteRequest(task, host, bot);
		if (!found) return Response.json({ error: "No such site request" }, { status: 404 });
		const text = (body as { text?: unknown } | null)?.text;
		if (typeof text !== "string" || !text.trim() || text.length > PASTED_LIMIT) {
			return Response.json({ error: "Send { text } with the sites" }, { status: 400 });
		}
		const owner = await this.ctx.storage.get<string>("owner");
		if (!owner) return Response.json({ error: "No owner" }, { status: 409 });
		const read: ReadSiteList | { refused: string } = await this.env.BOT.getByName(
			this.#botBehind(found.request.bot),
		).readSiteList(owner, text.trim());
		if ("refused" in read) return Response.json({ error: read.refused }, { status: 409 });
		return Response.json(read);
	}

	async #tellBots(requests: BlockedSite[]): Promise<void> {
		await this.#tellLater();
		await Promise.all(requests.map((each) => this.#told(each)));
	}

	async tellBotsAgain(): Promise<void> {
		const queued = await this.ctx.storage.list<BlockedSite>({ prefix: "tell:" });
		let missed = false;
		const { kv } = this.ctx.storage;
		for (const [, approval] of allUnder<ActionApproval>(kv, "tellApproval:")) {
			if (isActionKind(approval.action.kind))
				missed = !(await this.#toldApproval(approval)) || missed;
		}
		for (const [, answered] of allUnder<StoredAnswer>(kv, "tellUncertain:")) {
			missed = !(await this.#toldUncertain(readAnswer(answered))) || missed;
		}
		for (const request of queued.values()) missed = !(await this.#told(request)) || missed;
		missed = !(await this.#toldReconnects()) || missed;
		missed = !(await this.#deliver()) || missed;
		missed = !(await this.#post()) || missed;
		await this.#watch();
		if (missed || this.#tasks.deliveries().length > 0 || this.#threads.outgoing().length > 0) {
			await this.#tellAgainLater();
		}
	}

	async #tellLater(): Promise<void> {
		if ((await this.listSchedules("tellBotsAgain")).length === 0) await this.#tellAgainLater();
	}

	#tellAgainLater(): Promise<unknown> {
		const wait = this.env.TEST_HOOKS === "on" ? TELL_AGAIN_TEST_MS : TELL_AGAIN_MS;
		return this.schedule(new Date(Date.now() + wait), "tellBotsAgain");
	}

	async #told(changed: BlockedSite): Promise<boolean> {
		const { kv } = this.ctx.storage;
		if (!this.#worker(changed.bot)) {
			kv.delete(tellKey(changed));
			return true;
		}
		const owner = await this.ctx.storage.get<string>("owner");
		const standing = () => kv.get<BlockedSite>(blockedKey(changed)) ?? changed;
		if (standing().status !== "pending") {
			await this.#moveTaskOn(changed);
			const isHeld =
				this.#tasks.waitsToGoOn(changed.bot, changed.task) && standing().status !== "pending";
			if (isHeld) return true;
		}
		const key = tellKey(changed);
		const queued = kv.get<BlockedSite>(key);
		const request = standing();
		if (owner) {
			try {
				if (this.#tellFails > 0) {
					this.#tellFails--;
					throw new Error("The test stage made the bot unreachable");
				}
				const waits = await this.env.BOT.getByName(request.bot).siteRequestChanged(owner, request);
				await this.#waitsAgain(request, waits);
			} catch (error) {
				console.error("The bot wasn't told about its site request:", error);
				return false;
			}
		}
		if (JSON.stringify(kv.get(key)) === JSON.stringify(queued)) kv.delete(key);
		return true;
	}

	async #waitsAgain(request: BlockedSite, waits: boolean): Promise<void> {
		const { task, host, bot } = request;
		if (!waits || request.status !== "pending") return;
		await this.#tellLaterFor(bot);
		if ((await this.#siteRequest(task, host, bot))?.request.status !== "pending") return;
		const delegated = this.#tasks.stillIn(bot, task);
		if (!delegated) return;
		if (delegated.state !== "running" && !this.#tasks.waitsToGoOn(bot, task)) return;
		this.#tasks.waitOnOwner(delegated.id, task, { kind: "site", host });
		this.#spread();
	}

	async #forgetInstance(): Promise<void> {
		this.#ended++;
		this.#lifetime.forget();
		this.deleteSchedules("lifetimeEnded");
		this.deleteSchedules("checkpointFiles");
		await this.ctx.storage.delete([
			"instancePolicy",
			"isolation",
			"checkedSiteChoiceRevision",
			"filesRestore",
		]);
		this.#forgetScreens();
	}
}

const passGitToGitHub = (
	request: Request,
	_env: unknown,
	{ containerId }: { containerId: string },
) => {
	const { WORKSPACE } = deployment;
	const workspace = WORKSPACE.get(WORKSPACE.idFromString(containerId));
	return passGitRequest(request, {
		open: (ask) => workspace.openGit(ask),
		github: gitHubWeb(deployment),
	});
};

if (hasGitHubApp(deployment)) {
	Workspace.outboundByHost = {
		[PRIVATE_GIT_HOST]: passGitToGitHub,
		[INTERCEPTED_ADDRESS]: passGitToGitHub,
	};
}
