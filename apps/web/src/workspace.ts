import { Container } from "@cloudflare/containers";
import { and, eq, notInArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import { BOT_ERASED } from "./bot-rpc.ts";
import type { Fact, FactChange, FactEdit, MovedFact } from "./bot-rpc.ts";
import { workspaceBot } from "./db/workspace-schema.ts";
import { DeskFeed } from "./desk-feed.ts";
import { type Dispatch, Dispatches } from "./dispatches.ts";
import type { AuthEnv } from "./lib/auth.ts";
import { exactHost } from "./lib/hosts.ts";
import { SITE_SETS, siteSetHosts } from "./lib/site-sets.ts";
import { type LostAck, testStageOnly } from "./lib/test-stage.ts";
import { publishedObjects } from "./lib/workspace-files.server.ts";
import { fileKey, publishedLink, requestedFileKey } from "./lib/workspace-files.ts";
import { SharedProfile } from "./shared-profile.ts";
import { type FileText, unmet, unproven } from "./task-check.ts";
import { type Delivery, type Draft, isFinal, Tasks, type Watched } from "./tasks.ts";
import { Threads } from "./threads.ts";
import { Timeline } from "./timeline.ts";
import {
	type ActedOnScreen,
	answeredViaSchema,
	BOT_NAME_LENGTH,
	THREAD_NAME_LENGTH,
	BOT_ROLE_LENGTH,
	type BotOrder,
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
} from "./workspace-rpc.ts";
import type {
	ActionApproval,
	ActionRule,
	AnsweredAction,
	AssignOrder,
	BlockedKind,
	BlockedSite,
	BlockedSource,
	CheckOutcome,
	ChiefOfStaff,
	ComputerPolicy,
	ComputerStatus,
	DelegatedTask,
	FilesBackup,
	FilesRestore,
	Finding,
	GatedAction,
	GatedOutcome,
	HeldScreen,
	ScreenWait,
	IsolationCheck,
	IsolationReport,
	Judgement,
	Member,
	OpenedPage,
	OpenFaults,
	OpenedWorkspace,
	OrderingTurn,
	ProposedResult,
	SaidToBot,
	GroupThreadRecord,
	ThreadEntry,
	ThreadRefused,
	ThreadReply,
	ThreadView,
	TimelineRecord,
	IsolationFailure,
	NetworkStatus,
	PublishOutcome,
	ReadPart,
	ReadSiteList,
	Deletion,
	ShellJob,
	SiteAnswer,
	SitesAdded,
	TaskAction,
	TaskFile,
	TaskView,
	Team,
	UnfinishedTask,
	Verdict,
	WorkspaceRpc,
} from "./workspace-rpc.ts";

/** The image's control port: readiness, the filter's decisions and the fence's result. */
const CONTROL_PORT = 8081;
/**
 * The filter's own port for a new policy. The image's fence refuses every local connection to it,
 * so only this object, from outside, can change the approved sites (ADR-0014).
 */
const POLICY_PORT = 8083;
/**
 * The image's view-only stream of display 0, and of screen N at this plus N: its VNC server
 * ignores every key and pointer event sent to it.
 */
const VIEW_PORT = 6081;
/** The most screens for bots the image has ports for, apart from display 0: its MAX_SCREENS. */
const MOST_SCREENS = 8;
/** How long a bot keeps its screen without an action once another bot asks for it. */
const SCREEN_IDLE_MS = 5 * 60_000;
/** A waiting bot asks every three seconds, so one silent for this long waits no more. */
const SCREEN_WAIT_SILENT_MS = 15_000;
/**
 * The command runner, which runs a bot's shell command as the shell user (ADR-0015). The fence
 * keeps every local process off it, so only this object, from outside, runs one.
 */
const SHELL_PORT = 8085;
const READY_TIMEOUT_MS = 180_000;
const IDLE_SECONDS = 5 * 60;
/**
 * How often a running computer's working files are backed up when they changed (#90), which bounds
 * what an abrupt loss can take: what changed since the last one.
 */
const CHECKPOINT_SECONDS = 60;
/** The record of a bot's last backup of its working folder is kept under this and the bot's ID. */
const FILES_KEPT = "filesBackup:";
/** The record of the one archive that held every folder before each bot had its own (#129). */
const SHARED_BACKUP = "filesBackup";
/** A bot the owner deleted is kept by its name under this and its ID, with the cleanup still due. */
const DELETED = "deletedBot:";
/** How long removing a deleted bot's folder from a running computer may take. */
const REMOVE_FOLDER_MS = 30_000;
/** A folder's restore that fails is tried once more before the status reports it. */
const RESTORE_ATTEMPTS = 2;
/** As the command runner takes it. */
const MAX_PUBLISHED_PATH = 1_000;
const MAX_PUBLISHED_BYTES = 100 * 1024 ** 2;
/** The largest published file a check of a task's result reads, and the most it reads in all. */
const MAX_CHECKED_BYTES = 2 * 1024 ** 2;
const MAX_EVIDENCE_BYTES = 8 * 1024 ** 2;

const NOT_A_MEMBER = "This bot is not a member of the workspace.";
const NO_RESULT = "There is no result to check in this turn.";

const MAX_BACKUP_BYTES = 4 * 1024 ** 3;
/** What a published file is served as, by its extension; anything else downloads as bytes. */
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
const ISOLATION_ATTEMPTS = 3;
const ISOLATION_RETRY_MS = 1_000;

/**
 * The shared computer's instance as the Workspace object drives it. Everything the object does
 * to the instance goes through this one seam.
 */
export interface Instance {
	readonly running: boolean;
	/** Starts the instance under `policy` and resolves once its control port answers. */
	start(policy: ComputerPolicy): Promise<void>;
	destroy(): Promise<void>;
	/**
	 * A request to the running instance's control port, which counts as use. 409 when stopped:
	 * it never starts the instance.
	 */
	control(path: string, init?: RequestInit): Promise<Response>;
	/**
	 * A request to the running instance's command runner, which counts as use. 409 when stopped:
	 * it never starts the instance.
	 */
	shell(path: string, init?: RequestInit): Promise<Response>;
	/** Sends the running instance's filter a new policy; it answers with what it now enforces. */
	policy(policy: ComputerPolicy): Promise<Response>;
	/**
	 * The running instance's filter's refusals after cursor `after` of its start `started`, as
	 * `Refusals`; from its first when `started` names another start. Doesn't count as use.
	 */
	blocked(started: string | null, after: number): Promise<Response>;
	/**
	 * The hosts shell traffic reached through the running instance's filter after cursor `after`
	 * of its start `started`, as `{started, latest, reached}`; from its first when `started` names
	 * another start. Doesn't count as use.
	 */
	reached(started: string | null, after: number): Promise<Response>;
	/** Whether a shell job is running. This check never counts as use. */
	busy(): Promise<boolean>;
	/** A fresh view-only connection to `screen` with no owner session headers. Doesn't count as use. */
	view(screen: number): Promise<Response>;
	/**
	 * `bot`'s folder on the running instance, as a gzipped tar with its fingerprint; only the
	 * fingerprint while it is still `since`, and null when the bot has no folder. Throws unless it
	 * answered. Doesn't count as use.
	 */
	files(bot: string, since: string | null, signal: AbortSignal): Promise<WorkingFiles | null>;
	/** Unpacks `archive`, `bytes` long, over `bot`'s folder on the running instance. */
	restoreFiles(bot: string, archive: ReadableStream<Uint8Array>, bytes: number): Promise<void>;
	/** Removes `bot`'s folder from the running instance, if it is there. Doesn't count as use. */
	removeFiles(bot: string): Promise<void>;
}

/** What deleting a bot leaves to do. Its folder goes only once its commands are stopped. */
type Cleanup = "commands" | "list" | "object" | "files";

interface DeletedBot extends Member {
	deletedAt: string;
	left: Cleanup[];
}

/** What a bot's folder is now, and the archive of it when it changed. */
interface WorkingFiles {
	fingerprint: string;
	archive: { body: ReadableStream<Uint8Array>; bytes: number } | null;
}

/** What the Workspace object records of a bot's last backup, with the fingerprint it was taken at. */
interface KeptFiles extends Omit<FilesBackup, "bot"> {
	fingerprint: string;
}

/** `body` as a stream whose length is known to be `bytes`, as R2 and an upload both need. */
function sized(
	body: ReadableStream<Uint8Array>,
	bytes: number,
	signal?: AbortSignal,
): ReadableStream<Uint8Array> {
	const { readable, writable } = new FixedLengthStream(bytes);
	// A failure reaches whoever reads it, as a short stream.
	body.pipeTo(writable, { signal }).catch(() => {});
	return readable;
}

/** Relays the view-only VNC connection without renewing the idle timer. */
function relay(upgraded: Response): Response {
	const upstream = upgraded.webSocket;
	if (!upstream) return new Response("The screen refused the upgrade", { status: 502 });
	const { 0: client, 1: server } = new WebSocketPair();
	upstream.accept();
	server.accept();
	// Either side may have closed already, and closing a closed socket throws.
	const end = (socket: WebSocket, code: number, reason: string) => {
		try {
			socket.close(code, reason);
		} catch {
			// Closed already.
		}
	};
	const pipe = (from: WebSocket, to: WebSocket) => {
		// Sent in order: a frame waits for the one before it, whose bytes may still be read.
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
			// 1005 and 1006 can't be sent in a close frame.
			end(to, code === 1005 || code === 1006 ? 1000 : code, reason);
		});
		from.addEventListener("error", () => end(to, 1011, "The other side failed"));
	};
	pipe(upstream, server);
	pipe(server, upstream);
	return new Response(null, { status: 101, webSocket: client });
}

/** One host the filter refused, as it reports it: numbered within its start, latest first seen. */
interface Refusal {
	seq: number;
	host: string;
	kind: BlockedKind;
	at: string;
	screen: BlockedSource;
	/** The shell command's job, when it named one to the filter. */
	job?: string;
}

interface Refusals {
	started: string;
	blocked: Refusal[];
}

/** How far the object has read the filter's refusals: up to `seq` of start `started`. */
interface RefusalCursor {
	started: string;
	seq: number;
}

/**
 * A refusal the synthetic filter makes, from `screen`; a shell one is the running command's unless
 * it is `another` command's.
 */
type SyntheticBlock = Pick<Refusal, "host" | "kind"> & { screen?: BlockedSource; job?: "another" };

/** A bot's page load whose refusals aren't all kept yet: whose they are. */
interface Loading {
	bot: string;
	task: string;
}

/** Where the page load under way is kept until its refusals are. */
const LOADING = "loading";

/** How many times a page load's refusals are read before the load fails, and the wait between. */
const REFUSALS_TRIES = 3;
const REFUSALS_RETRY_MS = 300;

const isKind = (kind: unknown): kind is BlockedKind =>
	kind === "navigation" || kind === "subresource";

/** The filter's report of its refusals, or null when the answer isn't one. */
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
		// A filter that names no source predates sources: its refusals came from Chrome.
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

/**
 * The page an http or https URL names, on its exact host, loaded over https; or null. A URL that
 * names a port is null too: the filter matches hosts only, and loading the default port's page
 * instead would answer for another page.
 */
function pageToLoad(url: string): { host: string; url: string } | null {
	if (!URL.canParse(url)) return null;
	const page = new URL(url);
	const host = exactHost(page.hostname);
	if ((page.protocol !== "https:" && page.protocol !== "http:") || host === null) return null;
	if (page.port !== "") return null;
	// Loaded over https, as Chrome upgrades a page; credentials and a fragment never go.
	return { host, url: `https://${host}${page.pathname}${page.search}` };
}

/** The approved sites as the owner set them, which a policy carries to the filter. */
type Sites = Pick<ComputerPolicy, "hosts" | "everySite">;

/** What the image reports at `/isolation` once its fence applied: only the filter has a route out. */
const FENCED = "filter-user-only";

/** The users whose traffic must go through the filter: Chrome's, and the one bot shells run as. */
const PROBED_USERS = ["browser", "shell"] as const;

/**
 * Judges the probes the image ran as each of `PROBED_USERS` once its fence applied: missing when
 * one isn't there to read, open when one resolved a name or connected out without the filter.
 */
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

/** Policies stored before every site existed have no `everySite`, which means a list. */
const sameSites = (a: Sites, b: Sites) =>
	sameHosts(a.hosts, b.hosts) && (a.everySite === true) === (b.everySite === true);

const describeSites = ({ hosts, everySite }: Sites) =>
	everySite ? `every site (keeping ${JSON.stringify(hosts)})` : JSON.stringify(hosts);

/**
 * Judges the instance's answer (null if none came), at `/isolation` or to a new policy, against
 * the policy it was last sent. Anything short of this workspace's ID, the same sites, the fence
 * and its users' probes finding no route out fails, every site allowed or not.
 */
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
	// Only an explicit true allows every site, so a report without it is a list.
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

/**
 * Test stage only: an instance with no container, whose control port answers `/isolation` with
 * `report` (404 when null), so tests choose isolation states local Docker cannot produce. A new
 * policy rewrites the report's sites, as the filter would, unless `ignoresPolicy`, and answers
 * with the report. Its filter refuses `blocks` on every page load, except the sites it was sent,
 * and numbers its refusals from one at each start, as the real one does. Its first `unreachable`
 * asks, on either port, fail as a dropped connection would.
 */
class SyntheticInstance implements Instance {
	running = false;
	holdsPolicy = false;
	#started = crypto.randomUUID();
	#refusals: Refusal[] = [];
	/** The hosts shell commands reached, numbered as the filter numbers them. */
	#reachedHosts: { seq: number; host: string }[] = [];
	/** Numbers refusals and reached hosts in one sequence, as the filter does. */
	#seq = 0;
	#sites: Sites = { hosts: [], everySite: false };
	/** Every page a load asked for, in order, which `/loads` answers. */
	#loads: string[] = [];
	/** Every shell command it was sent, in order, which `/shells` answers. */
	#shells: string[] = [];
	failedStarts = 0;
	/** A scripted response for the next matching job request, consumed once. */
	jobResponse?: { method?: "POST" | "GET" | "DELETE"; status: number; body: unknown };
	/**
	 * The next command runs but its answer never arrives, once: the runner keeps its job, it keeps
	 * none, or the answer is still awaited when the object is evicted.
	 */
	losesReply?: "recorded" | "unrecorded" | "held";
	/** Its next command runs until it is stopped, once. */
	runsOn?: boolean;
	/** The answer to its next command waits until `releaseAnswer`, once. */
	holdsAnswer?: boolean;
	#releaseAnswer: (() => void) | undefined;
	releaseAnswer(): void {
		this.#releaseAnswer?.();
		this.#releaseAnswer = undefined;
	}
	/** What its users' probes find when run again: unset, what its report says they found. */
	probes: unknown = undefined;
	/** Every job its runner started, each exited at once unless it runs on, saying what it ran. */
	#jobs = new Map<string, ShellJob>();
	/** The job each dispatch started, by the dispatch's ID. */
	#operations = new Map<string, string>();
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
		// A new instance's runner knows none of the last one's jobs.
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
			// Each block is refused as it is scripted to be: during the load, from its source.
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
		// Its screen always shows one blank page.
		if (asked.pathname === "/screens") return Response.json({ started: false });
		if (asked.pathname === "/act") return Response.json({ url: "about:blank", title: "" });
		if (path !== "/isolation" || this.report === null) return new Response(null, { status: 404 });
		return new Response(this.report.body, { status: this.report.status });
	}
	/** What every bot's folder holds, by path, which `publish` reads. */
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
			// As the filter would see the command reach each https host it names, or refuse one
			// scripted as blocked, from the block's source.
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
	/** Each bot's folder as one text, which its disk loses at each start; tests of bytes run the image. */
	workingFiles: Record<string, string> = {};
	/** How many more restores of each bot's folder fail. */
	failsRestores: Record<string, number> = {};
	/** The bots whose folder can't be read for a backup. */
	failsBackups: string[] = [];
	/** Reading a folder for a backup never ends, until it is given up on. */
	holdsBackups = false;
	async files(
		bot: string,
		since: string | null,
		signal: AbortSignal,
	): Promise<WorkingFiles | null> {
		if (this.holdsBackups) {
			await new Promise((_, reject) =>
				signal.addEventListener("abort", () => reject(new Error("Given up on")), { once: true }),
			);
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
			} catch {
				// An unreadable report stays as it is, as a broken filter's would.
			}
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

/**
 * `sent` when it is one of the bounded screen actions, or why not. The image checks again,
 * so nothing outside this list reaches the display either way.
 */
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
			// Printable only: a control character would press a key the list leaves out.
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

/** Why the image didn't do what a screen was asked, from its `answer`. */
function screenError(answer: unknown, status: number): Error {
	const why = (answer as { error?: unknown } | null)?.error;
	return new Error(typeof why === "string" ? why : `The screen answered ${status}`);
}

/** The image's report of an action, or null when the answer isn't one. */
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

/** Whether a request body turns every site on or off, or why it was refused. */
function parseEverySite(body: unknown): boolean | string {
	const everySite = (body as { everySite?: unknown } | null)?.everySite;
	return typeof everySite === "boolean" ? everySite : "Send { everySite: boolean }";
}

/** The approved hosts from a request body, normalized, or why they were refused. */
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

/** The owner's answer to a site request from a request body, or why it was refused. */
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

/** The longest pasted list the bot reads, in characters. */
const PASTED_LIMIT = 4_000;

/** What an answer to the request for `host` asks the approved sites to hold. */
function askedBy(host: string, answer: SiteAnswer | undefined): SitesAdded {
	const asked: SitesAdded = { hosts: [], sets: [], everySite: false };
	if (answer?.kind === "site") asked.hosts.push(host);
	if (answer?.kind === "list") asked.hosts.push(...answer.hosts);
	if (answer?.kind === "all") asked.everySite = true;
	if (answer?.kind === "set") {
		asked.sets.push(answer.set);
		if (!siteSetHosts([answer.set]).includes(host)) asked.hosts.push(host);
	}
	return asked;
}

/** `request` with its answer taken back, waiting for the owner. */
function waitingAgain(request: BlockedSite): BlockedSite {
	const {
		answer: _,
		added: __,
		settledBy: ___,
		answeredAt: ____,
		answeredVia: _____,
		...asked
	} = request;
	return { ...asked, status: "pending" };
}

const isRestriction = (answer: SiteAnswer | undefined) =>
	answer?.kind === "set" || answer?.kind === "list";

/** Whether the grant that preceded a restriction still stands. */
function allowedAgain(restricted: string[], standing: Map<string, BlockedSite>) {
	return (
		restricted.length === 0 ||
		restricted.some((key) => {
			const other = standing.get(key);
			return other?.status === "allowed" && askedBy(other.host, other.answer).everySite;
		})
	);
}

/** Finds the first standing restriction that an Undo must keep in effect. */
function nextRestriction(standing: Map<string, BlockedSite>, revision: number) {
	let next: { key: string; request: BlockedSite; revision: number } | undefined;
	for (const [key, request] of standing) {
		if (request.status !== "allowed" || !isRestriction(request.answer)) continue;
		// The order is kept on the request the answer was given to.
		if (request.settledBy) continue;
		const order = request.added?.restrictionRevision ?? 0;
		// If two legacy answers have unknown order, leave the remaining restriction in effect.
		if (order < revision || (next && order >= next.revision)) continue;
		next = { key, request, revision: order };
	}
	return next;
}

/**
 * Where `bot`'s record of `host` refused in its turn `task` is kept. Each bot has its own: a
 * thread message starts a turn with the same ID on every bot it reaches.
 */
const blockedKey = ({ task, host, bot }: Pick<BlockedSite, "task" | "host" | "bot">) =>
	`blocked:${task}:${host}:${bot}`;

/** Where the outbox keeps a site-request change its bot hasn't been told yet. */
const tellKey = ({ task, host, bot }: Pick<BlockedSite, "task" | "host" | "bot">) =>
	`tell:${task}:${host}:${bot}`;

/** Set once the site requests kept before each bot had its own key were moved to theirs. */
const SITES_KEYED_BY_BOT = "sitesKeyedByBot";

/**
 * Moves each site request, and each change its bot hasn't been told yet, kept under its turn and
 * host alone (`blocked:<turn>:<host>`, `tell:<turn>:<host>`) to its bot's own key, once. Matched
 * by the record's own fields, as a host can hold a colon. A change already kept under the new key
 * is the later one, so the old one goes.
 */
function keySitesByBot(storage: DurableObjectStorage): void {
	const { kv } = storage;
	if (kv.get(SITES_KEYED_BY_BOT)) return;
	storage.transactionSync(() => {
		const requests = [...kv.list<BlockedSite>({ prefix: "blocked:" })];
		const moved = new Map(
			requests.flatMap(([key, site]) =>
				key === `blocked:${site.task}:${site.host}` ? [[key, blockedKey(site)] as const] : [],
			),
		);
		for (const [key, site] of requests) {
			const to = moved.get(key) ?? key;
			if (to !== key) {
				kv.delete(key);
				if (kv.get(to) !== undefined) continue;
			}
			// An answer that restricted every site names the grants it narrowed by their keys.
			const { added } = site;
			const restricted = added?.restricted?.map((each) => moved.get(each) ?? each);
			kv.put(to, added && restricted ? { ...site, added: { ...added, restricted } } : site);
		}
		const tells = [...kv.list<BlockedSite>({ prefix: "tell:" })];
		for (const [key, site] of tells) {
			if (key !== `tell:${site.task}:${site.host}`) continue;
			kv.delete(key);
			if (kv.get(tellKey(site)) === undefined) kv.put(tellKey(site), site);
		}
		kv.put(SITES_KEYED_BY_BOT, true);
	});
}

/** How long a bot that couldn't be told about its site request waits to be told again. */
const TELL_AGAIN_MS = 30_000;

/** The same wait on the test stage, so a test sees the bot told again. */
const TELL_AGAIN_TEST_MS = 2_000;

/** How long an approval stands unused once given. */
const APPROVAL_MS = 15 * 60_000;

/** Whether the owner's word for one more try of uncertain `sent` still holds: it lapses unused. */
const retryAllowed = (sent: Dispatch) =>
	sent.answer === "once" && Date.parse(sent.answeredAt ?? "") + APPROVAL_MS > Date.now();
/** The longest shell command a bot may ask to run. */
const MAX_COMMAND = 2_000;
const APPROVAL = /^\/approvals\/(approval-[a-f0-9-]+)$/;
const TASK_CANCEL = /^\/tasks\/(task-[a-f0-9-]+)\/cancel$/;
const TASK_ACTION = /^\/tasks\/(task-[a-f0-9-]+)\/actions\/(dispatch-[a-f0-9-]+)$/;

/** `sent` when it is a gated action, or why not. */
function parseGatedAction(sent: unknown): GatedAction | string {
	const action = (sent ?? {}) as Record<string, unknown>;
	if (action.kind === "shell") {
		const { command } = action;
		return typeof command === "string" &&
			command.trim().length > 0 &&
			command.length <= MAX_COMMAND &&
			!command.includes("\0")
			? { kind: "shell", command }
			: `shell takes a command of up to ${MAX_COMMAND} characters`;
	}
	return "Only shell commands can be reviewed";
}

/** Names `action` in `bot`'s `task` exactly, so any change to it names another. */
async function digestOf(bot: string, task: string, action: GatedAction): Promise<string> {
	// Each action is built field by field when parsed, so its JSON names it the same every time.
	const named = new TextEncoder().encode(JSON.stringify([bot, task, action]));
	const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", named));
	return [...hash].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** `approval` as it stands now: approved but unspent past its time, it has expired. */
function asOfNow(approval: ActionApproval): ActionApproval {
	// A request waiting in the owner's chat has no timer (ADR-0015): only an unused approval expires.
	return approval.status === "approved" &&
		approval.expiresAt !== undefined &&
		Date.parse(approval.expiresAt) <= Date.now()
		? { ...approval, status: "expired" }
		: approval;
}

/** How many rules the owner may keep. */
const MAX_RULES = 100;
const RULE = /^\/rules\/(rule-[a-z0-9-]+)$/;
/** Whether `pattern` matches all of `text`: `*` stands for any text, `\\*` for a star. */
function matches(pattern: string, text: string): boolean {
	const parts = pattern.split(/(\\\*|\*)/).map((part) => {
		if (part === "*") return "[\\s\\S]*";
		if (part === "\\*") return "\\*";
		return part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	});
	return new RegExp(`^${parts.join("")}$`).test(text);
}

/** The rule that decides `action`: Never allow over Ask first over Allow. */
function ruleFor(rules: ActionRule[], action: GatedAction): ActionRule | undefined {
	const matching = rules.filter((rule) => matches(rule.pattern, action.command));
	for (const effect of ["deny", "ask", "allow"] as const) {
		const rule = matching.find((each) => each.effect === effect);
		if (rule) return rule;
	}
	return undefined;
}

/** Names exactly who the bot list holds, so a bot deleted and another created still shows. */
const listedAs = (members: readonly Member[]) => members.map(({ id }) => id).join(" ");

/** Everything under `prefix`, read whole, so it can be changed while it is gone through. */
const allUnder = <T>(kv: SyncKvStorage, prefix: string): [string, T][] => [
	...kv.list<T>({ prefix }),
];

/** Who used a screen last, kept until the computer stops, and whether they hold it still. */
interface ScreenUse {
	bot: string;
	turn: string;
	held: boolean;
	/** Earlier turns displaced while this bot holds the screen. */
	superseded?: string[];
	/** When its last action began or ended, in epoch milliseconds. */
	usedAt: number;
	/** On a page its bot hasn't looked at yet, so it takes no input. */
	unread: boolean;
	after?: HeldScreen["after"];
}

/** Which free screen a bot gets first, lowest first, as `#screenFor` says. */
const SCREEN_ORDER = { held: 0, ownPage: 1, givenBack: 2, unused: 3, leftIdle: 4 } as const;

/** A bot's wait for a screen in its turn `turn`, by bot ID, since and last asked in epoch ms. */
interface KeptScreenWait {
	turn: string;
	holders: string[];
	since: number;
	askedAt: number;
	gaveUp: boolean;
}

/** Whether two bot names would read as the same one. */
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** `sent` as a rule for the owner to keep, or why not. */
function parseRule(sent: unknown): Omit<ActionRule, "id" | "createdAt"> | string {
	const { effect, kind, pattern } = (sent ?? {}) as Record<string, unknown>;
	if (effect !== "ask" && effect !== "allow" && effect !== "deny") {
		return "effect takes ask, allow or deny";
	}
	if (kind !== "shell") return "Only shell command rules are supported";
	if (typeof pattern !== "string" || pattern.trim() === "" || pattern.length > MAX_COMMAND) {
		return `pattern takes up to ${MAX_COMMAND} characters`;
	}
	return { effect, kind, pattern };
}

/** How `job`, which ended, is kept with its dispatch. Only a cancellation kills one. */
const endOf = ({ exit, state }: ShellJob): Partial<Dispatch> => ({
	exit,
	...(state === "killed" ? { stopped: true } : {}),
});

const named = ({ id, action }: Dispatch) => ({ id, command: action.command });

/** A shell job as this object keeps it: whose, and where the filter's shell record stood. */
interface KeptJob {
	bot: string;
	/** The dispatch that started it. Absent from jobs kept before dispatches were. */
	dispatch?: { task: string; id: string };
	cursor: { started: string; after: number } | null;
	/** What it reached, kept once it ended. */
	reached?: string[] | null;
	/** What the filter refused it, or a tab, kept once it ended. */
	blocked?: string[];
}

/** The command runner's answer for a job, or null when it isn't one. */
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

/**
 * One per workspace, owning who may open it, its bot membership (the permanent Chief of Staff
 * so far), the shared profile every bot follows and its shared computer.
 */
export class Workspace extends Container<AuthEnv> implements WorkspaceRpc {
	readonly #container: Instance;
	/** Test stage only: replaces the container once a test supplies an isolation report. */
	#synthetic: SyntheticInstance | undefined;
	/**
	 * Test stage only: how many more times reaching a bot's object fails, to tell it of its site
	 * request or a task, or to erase it once deleted.
	 */
	#tellFails = 0;
	/** Test stage only: how many more updates of the D1 bot list fail. */
	#listingFails = 0;
	/** Test stage only: how many more uploads of a published file fail. */
	#uploadFails = 0;
	/** The start in flight, so a racing start waits for it instead of starting again. */
	#starting: Promise<void> | undefined;
	/** Requests answered since the object woke, so tests can see that refusals never arrive. */
	#requests = 0;
	/** Site changes reach the instance one at a time, so the last one stored is the last sent. */
	#sending: Promise<void> = Promise.resolve();
	/** Counts ended instances, so an answer that outlives its instance is never recorded. */
	#ended = 0;
	/** A long tool request can still be in flight when the idle alarm fires. */
	#inFlight = 0;
	/** Page loads for bots run one at a time. */
	#browsing: Promise<unknown> = Promise.resolve();
	/** Shell commands and their approvals are handled one at a time. */
	#acting: Promise<unknown> = Promise.resolve();
	/**
	 * Each screen's own line: its holder changes and its actions run one at a time, beside the
	 * other screens' lines.
	 */
	readonly #screenLines = new Map<number, Promise<unknown>>();
	/**
	 * The actions in those lines. A screen with one in its line goes to no other bot, so no action
	 * reaches a screen that moved on while it waited, and two bots asking at once get one each.
	 */
	readonly #screenActions = new Set<{ screen: number; bot: string }>();
	/** The bots that found every screen taken. They ask again themselves, so this is no queue. */
	readonly #screenWaits = new Map<string, KeptScreenWait>();
	/** What the owner asked every bot to follow, kept by Ditto (ADR-0006). */
	readonly #profile: SharedProfile;
	/** Shared facts on their way back to the bot that passed them on. */
	readonly #unsharing = new Set<string>();
	/** The work bots hand each other. */
	readonly #tasks: Tasks;
	/** Who said what to whom. */
	readonly #timeline: Timeline;
	/** The group threads and what they owe their bots. */
	readonly #threads: Threads;
	/** Thread messages go out in one line, so each bot is told them in the order they were said. */
	#posting: Promise<unknown> = Promise.resolve();
	/** Every reviewed command sent to the computer. */
	readonly #dispatches: Dispatches;
	/** Every open Desk, told of each change to a request. */
	readonly #desk: DeskFeed;
	/** What the tasks owe their bots goes out in one line, so the last news sent is the latest. */
	#delivering: Promise<unknown> = Promise.resolve();
	/** The bot list is projected one update at a time, so the last one has every member. */
	#listing: Promise<unknown> = Promise.resolve();
	/** The bots' folders are backed up and restored one at a time. */
	#files: Promise<unknown> = Promise.resolve();
	/** The parts of deleted bots' cleanup under way, by bot and part, so none runs twice at once. */
	readonly #cleaning = new Map<string, Promise<void>>();
	/** Test stage only: the messages whose next acknowledgement is lost. */
	#lostAcks = new Set<LostAck>();

	constructor(ctx: DurableObjectState<{}>, env: AuthEnv) {
		super(ctx, env);
		this.#profile = new SharedProfile(ctx.storage.sql);
		this.#timeline = new Timeline(ctx.storage);
		this.#tasks = new Tasks(ctx.storage, this.#timeline);
		this.#threads = new Threads(ctx.storage, this.#timeline);
		this.#dispatches = new Dispatches(ctx.storage);
		keySitesByBot(ctx.storage);
		this.#desk = new DeskFeed(ctx, env.BOT, {
			deletedBots: () => this.deletedBots(),
			approvals: () => this.#approvals(),
			sites: () =>
				[...ctx.storage.kv.list<BlockedSite>({ prefix: "blocked:" })].flatMap(([, site]) =>
					// A deleted bot has nobody to ask what its request was for, nor to tell of an answer.
					site.kind === "navigation" && this.#member(site.bot) ? [site] : [],
				),
			tasks: () => {
				const chiefOfStaff = ctx.storage.kv.get<ChiefOfStaff>("chiefOfStaff");
				if (!chiefOfStaff) return [];
				// A deleted bot's uncertain actions are withdrawn with it: nobody is left to try again.
				const withdrawn = ({ id, task, outcome }: TaskAction) =>
					outcome === "unknown" && !this.#member(this.#dispatches.get(task, id)?.bot ?? "");
				return this.tasksOf(chiefOfStaff.id)
					.map((view) => ({ ...view, actions: view.actions.filter((each) => !withdrawn(each)) }))
					.filter(({ actions }) => actions.some(({ outcome }) => outcome === "unknown"));
			},
			taskTitle: (task) => this.#tasks.get(task)?.title,
			turnTitle: (bot, turn) => this.#tasks.ofTurn(bot, turn)?.title,
		});
		// The library's own idle timer: only use of the instance renews it, never a status read.
		this.sleepAfter = Number(env.COMPUTER_IDLE_SECONDS ?? IDLE_SECONDS);
		const container = () => {
			if (!this.ctx.container) throw new Error("This Durable Object has no container");
			return this.ctx.container;
		};
		// Not the library's containerFetch, which starts a container that stopped since the caller
		// checked. Renewed at both ends, so the request's own length counts as use.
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
					// The instance learns its workspace and sites at start only from these variables.
					startOptions: {
						envVars: {
							WORKSPACE_ID: workspaceId,
							APPROVED_HOSTS: hosts.join(","),
							...(everySite ? { EVERY_SITE: "on" } : {}),
						},
						enableInternet: true,
					},
					ports: [CONTROL_PORT],
					cancellationOptions: { portReadyTimeoutMS: READY_TIMEOUT_MS },
				}),
			destroy: () => this.destroy(),
			control: (path, init) => used(CONTROL_PORT, path, init),
			shell: (path, init) => used(SHELL_PORT, path, init),
			// The raw port neither starts a stopped container nor counts as use.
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
			// The owner's Ditto cookies stay in the Worker. Only the protocol crosses.
			view: async (screen) =>
				relay(
					await container()
						.getTcpPort(VIEW_PORT + screen)
						.fetch("http://instance/websockify", {
							headers: { Upgrade: "websocket" },
						}),
				),
			// The command runner's port, which the fence keeps every local process off.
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

	/**
	 * Admits the workspace's owner, claiming it on first open, and provisions the permanent
	 * Chief of Staff once. Then brings the D1 bot list in line with membership; a failed update
	 * leaves the open intact for the next open or a reconcile to repair. Never starts the
	 * shared computer.
	 */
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

		try {
			if (faults.failProjection && this.env.TEST_HOOKS === "on") {
				throw new Error("The test stage failed the bot-list update");
			}
			await this.reconcileBotList();
		} catch (error) {
			console.error("The bot-list projection update failed", error);
		}
		try {
			await this.#dropSharedBackup();
		} catch (error) {
			console.error("The files backup from before each bot had its own wasn't deleted", error);
		}
		// A reset can lose the retry that still owed a bot its task or its site request's answer.
		const untold = [...this.ctx.storage.kv.list({ prefix: "tell:", limit: 1 })].length > 0;
		if (untold || this.#tasks.deliveries().length > 0 || this.#threads.outgoing().length > 0) {
			await this.#tellLater();
		}
		if (this.#toCleanUp().length > 0) await this.cleanUpDeleted();
		await this.#watch();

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

	/**
	 * Bot `id` while it is on the team. The one check that every call from a bot passes, and every
	 * call to one: a deletion ends membership first, so nothing reaches or speaks for a deleted bot.
	 * What waits on anything else checks again after it.
	 */
	#member(id: string): Member | undefined {
		return this.#members().find((member) => member.id === id);
	}

	/** Why `bot` may do nothing more in its turn `turn`, or undefined while it may. */
	#barred(bot: string, turn: string): { refused: "not-a-member" | "cancelled" } | undefined {
		if (!this.#member(bot)) return { refused: "not-a-member" };
		return this.#tasks.isCancelled(bot, turn) ? { refused: "cancelled" } : undefined;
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
		// Scheduled first, so a reset right after the write still leaves it to be cleaned up, and the
		// work it cancels to be stopped.
		await this.#cleanUpLater();
		await this.#tellLater();
		// Another request may have deleted it meanwhile.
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
			kv.put<DeletedBot>(DELETED + id, {
				...member,
				deletedAt: new Date().toISOString(),
				left: ["commands", "list", "object", "files"],
			});
			const cancelled = work.flatMap((each) => this.#cancelTree(each.id));
			this.#forget(id);
			return cancelled.filter(({ bot }) => bot !== id);
		});
		this.#spread(member);
		this.ctx.waitUntil(Promise.all(withdrawn.map((each) => this.#toldApproval(each))));
		// Its commands can wait for the computer, and its folder for them, so the owner doesn't.
		this.ctx.waitUntil(this.#cleanUpAll(id));
		await Promise.all([this.#cleanUp(id, "list"), this.#cleanUp(id, "object")]);
		return { deleted: { id, name: member.name } };
	}

	/** The unfinished task trees `bot` has a part in, each with what the other bots do in it. */
	#unfinishedWork(bot: string): UnfinishedTask[] {
		return this.#tasks.unfinishedWith(bot).map(({ id, title }) => ({
			id,
			title,
			others: this.#tasks
				.openIn(id)
				.filter((task) => task.bot.id !== bot)
				.map((task) => ({ bot: task.bot.name, title: task.title })),
		}));
	}

	/** How many files `bot` published. */
	async #publishedBy(bot: string): Promise<number> {
		const stored = await publishedObjects(await this.#workspaceId());
		return stored.filter(({ customMetadata }) => customMetadata?.bot === bot).length;
	}

	/**
	 * Takes deleted bot `id` out of everything this object keeps, except what stays: its published
	 * files, its tasks with what they did, what it said in threads, what it shared, and its answered
	 * site requests, whose sites stay approved. Its commands stay known until they are stopped.
	 */
	#forget(id: string): void {
		const { kv } = this.ctx.storage;
		for (const thread of this.#threads.list()) this.#threads.remove(thread.id, id, true);
		this.#timeline.forget(id);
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
		if (kv.get<Loading>(LOADING)?.bot === id) kv.delete(LOADING);
		for (const screen of this.#screens()) {
			const use = this.#screenUse(screen);
			if (use?.held && use.bot === id) this.#useScreen(screen, { ...use, held: false });
		}
		this.#screenWaits.delete(id);
	}

	#toCleanUp(): DeletedBot[] {
		return this.#deletedRecords().filter(({ left }) => left.length > 0);
	}

	/**
	 * Carries on cleaning up after each deleted bot, and again later until nothing is left. Public
	 * so its schedule can fire. It waits for none of it: an upload can hold a folder's removal, and
	 * the computer's lifetime stop shares this alarm.
	 */
	async cleanUpDeleted(): Promise<void> {
		const unclean = this.#toCleanUp();
		for (const { id } of unclean) this.ctx.waitUntil(this.#cleanUpAll(id));
		if (unclean.length === 0) return;
		this.deleteSchedules("cleanUpDeleted");
		await this.#scheduleCleanUp();
	}

	/** Has the cleanup carried on later, unless that is scheduled already. */
	async #cleanUpLater(): Promise<void> {
		if ((await this.listSchedules("cleanUpDeleted")).length === 0) await this.#scheduleCleanUp();
	}

	#scheduleCleanUp(): Promise<unknown> {
		const wait = this.env.TEST_HOOKS === "on" ? TELL_AGAIN_TEST_MS : TELL_AGAIN_MS;
		return this.schedule(new Date(Date.now() + wait), "cleanUpDeleted");
	}

	/** Does what deleting bot `id` left, its folder only once nothing of its can run there. */
	async #cleanUpAll(id: string): Promise<void> {
		const left = () => this.ctx.storage.kv.get<DeletedBot>(DELETED + id)?.left ?? [];
		await Promise.all(
			left()
				.filter((part) => part !== "files")
				.map((part) => this.#cleanUp(id, part)),
		);
		if (left().includes("files") && !left().includes("commands")) await this.#cleanUp(id, "files");
	}

	/** Does `part` of what deleting bot `id` left, and notes it done. Repeated, it changes nothing. */
	#cleanUp(id: string, part: Cleanup): Promise<void> {
		const key = `${id}:${part}`;
		const under = this.#cleaning.get(key);
		if (under) return under;
		const work = {
			commands: () => this.#stopCommands(id),
			list: () => this.reconcileBotList(),
			object: () => this.#eraseBot(id),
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

	/**
	 * Stops every command of deleted bot `id` that may still run: those known now at once, then,
	 * behind every action already on its way, the one still being sent. Then forgets those no task
	 * shows.
	 */
	async #stopCommands(id: string): Promise<void> {
		const stopAll = async () => {
			for (const sent of this.#dispatches.by(id)) {
				if (sent.status === "sent" || sent.status === "refused" || sent.exit !== undefined)
					continue;
				await this.#stopJob(sent);
			}
		};
		await stopAll();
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

	/**
	 * Empties deleted bot `id`'s object, which ends by refusing every call, this one included. That
	 * also ends its turns, whatever they were doing.
	 */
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

	/** Deletes deleted bot `id`'s backup and folder, after any backup or restore already running. */
	async #deleteFiles(id: string): Promise<void> {
		const deleted = this.#files.then(async () => {
			await this.env.FILES.delete(await this.#filesKey(id));
			this.ctx.storage.kv.delete(FILES_KEPT + id);
			if (this.#instance.running) await this.#instance.removeFiles(id);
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

	/** Writes `member` into the team with `also`. The one way in: no ID on the team, Ditto's above all, is taken over. */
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
		return { self, chiefOfStaff, specialists, deleted, tasks: this.#tasks.openFrom(bot) };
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
		// The owner's page names its own operations, so they are kept apart from Ditto's.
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
		// A list that couldn't be updated is brought in line before the bot gets its first task.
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
		return this.#deliverAfter(() =>
			// The owner may have deleted either while the other was asked.
			!this.#member(requester) || (draft.bot && !this.#member(draft.bot.id))
				? { refused: `${order.bot} is no longer on the team.` }
				: this.#tasks.assign(draft),
		);
	}

	/**
	 * Stops the group thread that work came from when `requester` tried to hand it on past
	 * `MAX_TASK_DEPTH`, so the owner reads why there.
	 */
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
		// Only stalled work starts again on its bot. A result nobody checked goes back to its
		// requester alone, whatever its bot can do now.
		const restarts = kept?.state === "stalled";
		const why = owner && restarts && (await this.#whyNoTasks(kept.bot.id, owner));
		if (why) return { refused: why };
		return this.#deliverAfter(() =>
			// The owner may have deleted it while its task's bot was asked.
			this.#member(requester)
				? this.#tasks.retry(requester, task, team.chiefOfStaff.id)
				: { refused: NOT_A_MEMBER },
		);
	}

	/** Why bot `id` can't take a task of `owner`'s, or undefined. */
	#whyNoTasks(id: string, owner: string) {
		return this.env.BOT.getByName(id).whyNoTasks(owner);
	}

	/**
	 * Makes `change` to the tasks and has it delivered. The delivery is scheduled before the change
	 * is kept, so a reset right after still leaves it to be delivered.
	 */
	async #deliverAfter<T>(change: () => T): Promise<T> {
		await this.#tellLater();
		const changed = change();
		this.#spread();
		return changed;
	}

	async taskStarted(bot: string, turn: string): Promise<void> {
		if (!this.#member(bot)) return;
		this.#tasks.started(bot, turn);
		this.#spread();
	}

	async proposeResult(bot: string, result: ProposedResult): Promise<void> {
		if (!this.#member(bot)) return;
		await this.#deliverAfter(() => this.#tasks.proposeResult(bot, result));
		this.#acknowledge("proposal");
	}

	async recordMessage(bot: string, said: SaidToBot): Promise<void> {
		const member = this.#member(bot);
		if (member) this.#timeline.said(member, said);
	}

	async timeline(): Promise<TimelineRecord[]> {
		return this.#timeline.entries();
	}

	async threads(): Promise<GroupThreadRecord[]> {
		return this.#threads.list();
	}

	async thread(id: string): Promise<ThreadView | null> {
		return this.#threads.view(id);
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
		{ operation, text }: { operation: string; text: string },
	): Promise<{ said: ThreadEntry } | ThreadRefused> {
		if (!text.trim()) return { refused: "Write something to send." };
		const said = await this.#postAfter(() => this.#threads.say(id, "owner", operation, text));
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

	async replyInThread(bot: string, { thread, turn, text }: ThreadReply): Promise<void> {
		const from = this.#member(bot);
		if (!from || !text.trim()) return;
		await this.#postAfter(() => this.#threads.say(thread, from, turn, text));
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

	/** Keeps a thread message with `change`, then tells the bots it owes, retrying until they hear. */
	async #postAfter<T>(change: () => T): Promise<T> {
		await this.#tellLater();
		const changed = change();
		this.ctx.waitUntil(
			this.#post().then((all) => (all ? undefined : this.#tellLater()), console.error),
		);
		return changed;
	}

	/**
	 * Tells each bot the thread messages it is owed, in the order they were said: a bot that
	 * can't be reached gets none after the one it missed until it hears that one. A bot that left
	 * the thread is told nothing more. False when some has to go again later.
	 */
	#post(): Promise<boolean> {
		const sent = this.#posting.then(async () => {
			const owner = await this.ctx.storage.get<string>("owner");
			const missed = new Set<string>();
			for (const { key, bot, delivery } of this.#threads.outgoing()) {
				if (missed.has(bot)) continue;
				try {
					await this.#repairBotList();
					// Read again after each await: a stop or a removal meanwhile may have taken it back.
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

	async endedWithoutResult(bot: string, turn: string): Promise<void> {
		if (!this.#member(bot)) return;
		this.#tasks.endedWithoutResult(bot, turn);
		this.#spread();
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
		{ turn, accept, missing = "", findings = [] }: Judgement,
	): Promise<{ outcome: CheckOutcome } | { refused: string }> {
		if (!this.#member(bot)) return { refused: NOT_A_MEMBER };
		const task = this.#tasks.readIn(bot, turn);
		if (!task?.result) return { refused: NO_RESULT };
		// The same ruling again, after its answer was lost.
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
				this.#tasks.giveBack(task.id, turn, [lacking]),
			);
			return outcome ? { outcome } : over;
		}
		const lacking = await this.#unmet(task);
		if (lacking.length) {
			return {
				refused: `The result can't be accepted: ${lacking.join(" ")} Return it for that.`,
			};
		}
		const evidence = await this.#evidenceIn(task.result.files, findings);
		if ("refused" in evidence) return evidence;
		const why = unproven(
			task.requires,
			findings,
			[task.result.text, ...evidence.texts],
			evidence.cited,
		);
		if (why) return { refused: `The result can't be accepted: ${why}` };
		if (!(await this.#deliverAfter(() => this.#tasks.accept(task.id, turn, findings)))) return over;
		return { outcome: "accepted" };
	}

	/** What code finds the result of `task` still lacks. */
	#unmet(task: DelegatedTask): Promise<string[]> {
		return unmet(task.requires, (name) => this.#textOf(task, name));
	}

	/**
	 * The texts a quote may come from, as many as a check may read: of the `files` that `findings`
	 * name first, so a file the checker read always counts, then of the rest, newest first. `cited`
	 * holds each named file's text under the name a finding gave it.
	 */
	async #evidenceIn(
		files: TaskFile[],
		findings: readonly Finding[],
	): Promise<{ texts: string[]; cited: Map<string, string> } | { refused: string }> {
		const texts: string[] = [];
		const cited = new Map<string, string>();
		// Each file once, however many findings name it and however they spell it.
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

	/** The text of the newest file `name` that came with the result of `task`. */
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

	/** Sends the news a task's change left due; what can't be sent now goes later. */
	#spread(deleted?: Member): void {
		// A task's change can settle or end an uncertain action the Desk lists.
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

	/** Has the tasks looked after once the first may have gone quiet, unless that is scheduled. */
	async #watch(): Promise<void> {
		// A task is due no sooner than one that was open before it, so what is scheduled stands.
		if ((await this.listSchedules("lookAfterTasks")).length === 0) await this.#watchNext();
	}

	async #watchNext(): Promise<void> {
		this.deleteSchedules("lookAfterTasks");
		const since = this.#tasks.watched().map((each) => each.since);
		if (since.length === 0) return;
		// A schedule keeps whole seconds, so it is set past the moment it is for.
		const due = Math.max(Math.min(...since) + this.#quietMs(), Date.now()) + 1_000;
		await this.schedule(new Date(due), "lookAfterTasks");
	}

	/**
	 * Looks after every task that made no progress for a while (#102): gets its turn going again, and
	 * after `MAX_REVIVALS` tries gives it up and tells its requester. Public so its schedule can fire.
	 */
	async lookAfterTasks(): Promise<void> {
		const quiet = this.#quietMs();
		for (const watched of this.#tasks.watched()) {
			if (Date.now() - watched.since < quiet) continue;
			try {
				await this.#lookAfter(watched, quiet);
			} catch (error) {
				console.error("A quiet task wasn't looked after:", error);
				if (watched.nudges < MAX_REVIVALS) this.#tasks.looked(watched, Date.now(), true);
				else this.#tasks.giveUp(watched);
			}
		}
		// Sends what this left due, and replaces the schedule that is ending now.
		if (this.#tasks.deliveries().length > 0) await this.#tellLater();
		await this.#watchNext();
		this.#spread();
	}

	async #lookAfter(watched: Watched, quietMs: number): Promise<void> {
		const { bot, turn, checks } = watched;
		const owner = await this.ctx.storage.get<string>("owner");
		if (!owner) return;
		const giveUp = watched.nudges >= MAX_REVIVALS;
		// A task kept before its turn was noted has none to ask about.
		const standing = turn
			? await this.env.BOT.getByName(bot).lookAfter(owner, turn, { quietMs, giveUp })
			: "quiet";
		// It may have got further while its bot was asked.
		const now = this.#tasks.watched().find(({ task }) => task === watched.task);
		if (now?.turn !== turn || now?.since !== watched.since) return;
		if (typeof standing === "object") return this.#tasks.looked(watched, standing.movedAt, false);
		if (standing === "paused" && (await this.#waitsForOwner(watched))) return;
		if (giveUp) return this.#tasks.giveUp(watched);
		// Over with no word on the result: it is read once more. The end of work tells itself again.
		if (standing === "over" && checks) this.#tasks.checkAgain(watched);
		this.#tasks.looked(watched, Date.now(), true);
	}

	/**
	 * Whether the paused turn waits for the owner. A checker can pause while the proposed result
	 * still waits for its ruling. Otherwise the bot is told the answers once more.
	 */
	async #waitsForOwner(watched: Watched): Promise<boolean> {
		const { task, bot, turn } = watched;
		if (!turn) return false;
		const approvals = this.#approvals().filter((each) => each.bot === bot && each.turn === turn);
		const sites = (await this.siteRequests(bot)).filter((each) => each.task === turn);
		const approval = approvals.find(({ status }) => status === "pending");
		const site = sites.find(({ status }) => status === "pending");
		const lost = this.#dispatches
			.of(task)
			.filter((each) => each.bot === bot && each.turn === turn && each.status === "unknown");
		const uncertain = lost.find(({ answer }) => !answer);
		let waitsFor: DelegatedTask["waitsFor"];
		if (uncertain) waitsFor = { kind: "uncertain", id: uncertain.id };
		else if (approval) waitsFor = { kind: "approval", id: approval.id };
		else if (site) waitsFor = { kind: "site", host: site.host };
		if (waitsFor) {
			if (watched.checks) this.#tasks.looked(watched, Date.now(), false);
			else this.#tasks.move(task, "waiting", { waitsFor });
			return true;
		}
		for (const answered of approvals) await this.#toldApproval(answered);
		for (const answered of sites) await this.#told(answered);
		for (const { id, action, answer } of lost) {
			if (answer) await this.#toldUncertain({ id, bot, turn, command: action.command, answer });
		}
		return false;
	}

	/** Sends what the tasks owe their bots, in one line. False when some of it has to go again later. */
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

	async #sendTask({ id, task: taskId, kind }: Delivery): Promise<void> {
		const task = this.#tasks.get(taskId);
		const owner = await this.ctx.storage.get<string>("owner");
		if (!task || !owner) return;
		// A deleted bot's own tasks are over: nothing is left to tell it.
		if (kind !== "stop" && !this.#member(kind === "assignment" ? task.bot.id : task.requester.id)) {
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
		await this.#repairBotList();
		if (returned && !returned.failed && !returned.stalled) {
			// What code can tell is missing goes straight back to the specialist, and wakes nobody.
			const missing = await this.#unmet(task);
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
		await this.env.BOT.getByName(task.bot.id).assigned(owner, {
			...assignment,
			...(fromThread ? { fromThread: true } : {}),
		});
		this.#acknowledge("assignment");
		this.#tasks.move(task.id, "assigned");
	}

	/** Stops the bots that have cancelled task `id`, then what they left running on the computer. */
	async #stopWork(id: string): Promise<void> {
		for (const [bot, turns] of this.#tasks.turnsOf(id)) {
			if (turns.length && this.#member(bot)) await this.env.BOT.getByName(bot).withdraw(turns);
		}
		const commands = this.#tasks.actionKeys(id).flatMap((key) => this.#dispatches.of(key));
		for (const sent of commands) {
			if (sent.status === "refused" || sent.exit !== undefined) continue;
			// Its job isn't known until the computer answers; `gated` has this tried again then.
			if (sent.status === "sent") throw new Error("A cancelled command is still being sent");
			await this.#stopJob(sent);
		}
	}

	/** A lost answer can hide a running job. Let an inconclusive stop fail delivery for a retry. */
	async #stopJob(dispatch: Dispatch): Promise<void> {
		let read = await this.#jobOf(dispatch);
		if (!read) return;
		if (!dispatch.job) this.#recovered(dispatch, read.job);
		if (read.state === "running") {
			read = await this.#jobOf({ ...dispatch, job: read.job }, "DELETE");
		}
		if (read?.state === "running") throw new Error("A cancelled command is still running");
		const { task, id } = dispatch;
		const sent = this.#dispatches.get(task, id);
		if (!read || !sent) return;
		this.#dispatches.update(sent, endOf(read));
		this.#tasks.changed(task);
	}

	/**
	 * Rebuilds the workspace's D1 bot list from membership in one batch: removes rows with no
	 * matching member and upserts each member by its stable key, so a replay changes nothing.
	 */
	async reconcileBotList(): Promise<void> {
		const updated = this.#listing.then(() => this.#listBots());
		this.#listing = updated.catch(() => {});
		return updated;
	}

	/**
	 * Brings the bot list in line before a bot is handed work: the bot finds its workspace through
	 * the list, which its creation may have failed to update.
	 */
	async #repairBotList(): Promise<void> {
		const listed = this.ctx.storage.kv.get("listed");
		if (listed !== listedAs(this.#members())) await this.reconcileBotList();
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
		// A fact on its way back to its bot keeps the wording the bot was given.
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
		// One at a time, so a second Undo can't hand the bot a second copy.
		this.#unsharing.add(id);
		try {
			if (!this.#member(by.id)) {
				return { refused: `${by.name} is no longer on the team, so it can't take this back.` };
			}
			// Under the shared fact's own ID, so a retry after a lost answer gets the same fact back.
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
		if (!this.#member(bot)) return { refused: "not-a-member" };
		// One load at a time, so each refusal belongs to the task whose load it happened in.
		const opened = this.#browsing.then(async (): Promise<OpenedPage> => {
			const barred = this.#barred(bot, task);
			if (barred) return barred;
			const loaded = await this.#openPage(bot, task, page);
			const waiting = "blocked" in loaded && loaded.blocked.find((s) => s.status === "pending");
			const delegated = this.#tasks.ofTurn(bot, task);
			if (waiting && delegated) {
				const waitsFor = { kind: "site", host: waiting.host } as const;
				this.#tasks.move(delegated.id, "waiting", { waitsFor });
				this.#spread();
			}
			return loaded;
		});
		this.#browsing = opened.catch(() => {});
		return opened;
	}

	async act(bot: string, turn: string, sent: unknown, lastAsk = false): Promise<ActedOnScreen> {
		const action = parseScreenAction(sent);
		if (typeof action === "string") return { refused: "not-an-action", detail: action };
		// Before it claims a screen or waits for one.
		const barred = this.#barred(bot, turn);
		if (barred) return barred;
		// Nothing awaited before the line, so a turn's last action is in it before its giving back.
		const found = this.#screenFor(bot);
		if ("holders" in found) return this.#waitForScreen(bot, turn, found.holders, lastAsk);
		this.#screenWaits.delete(bot);
		const { screen } = found;
		const acting = { screen, bot };
		this.#screenActions.add(acting);
		try {
			return await this.#inScreenLine(screen, () => this.#actOn(screen, bot, turn, action));
		} finally {
			this.#screenActions.delete(acting);
		}
	}

	async giveBackScreen(bot: string, turn: string): Promise<void> {
		if (!this.#member(bot)) return;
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

	/** The screens `use_screen` acts on. Display 0 stays agent-browser's, with a tab per bot. */
	#screens(): number[] {
		const limit = Number(this.ctx.storage.kv.get("screenLimit") ?? this.env.SCREEN_LIMIT);
		if (!Number.isInteger(limit) || limit < 1 || limit > MOST_SCREENS) {
			throw new Error(`SCREEN_LIMIT must be a whole number from 1 to ${MOST_SCREENS}`);
		}
		return Array.from({ length: limit }, (_, index) => index + 1);
	}

	/**
	 * The screen `bot` acts on next, or who holds them when all are taken. Its own comes first,
	 * then one that already runs, the longest unused first so a page given back lasts, then a new
	 * one, and last one its holder left idle.
	 */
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
			(id) => members.find((each) => each.id === id)?.name ?? "Another bot",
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

	/** Keeps `use` as `screen`'s last; undefined when whose page it shows is unknown. */
	#useScreen(screen: number, use: ScreenUse | undefined): void {
		if (use) this.ctx.storage.kv.put(`screen:${screen}`, use);
		else this.ctx.storage.kv.delete(`screen:${screen}`);
	}

	/** A new instance has no screens yet, so nobody holds or used one. */
	#forgetScreens(): void {
		// Every one kept, past a limit since lowered too.
		const { kv } = this.ctx.storage;
		for (const [key] of kv.list({ prefix: "screen:" })) kv.delete(key);
		this.#screenWaits.clear();
	}

	/**
	 * `action` on `screen`, which `act` found for `bot`'s turn. Takes it first unless the bot holds
	 * it. In its line.
	 */
	async #actOn(
		screen: number,
		bot: string,
		turn: string,
		action: ScreenAction,
	): Promise<ActedOnScreen> {
		// Before the computer is started for it, and again once it has.
		const barred = this.#barred(bot, turn);
		if (barred) return barred;
		const looks = action.kind === "read" || action.kind === "navigate";
		// Input only reaches a page its bot read, and not once another of its turns holds it.
		const takesInput = (use: ScreenUse | undefined) =>
			use?.bot === bot && !use.unread && !(use.held && use.turn !== turn);
		const stopped = !this.#instance.running || this.#starting;
		if (!looks && (stopped || !takesInput(this.#screenUse(screen)))) {
			return { refused: "read-first" };
		}
		if (!(await this.#readyForWork())) return { refused: "stopped" };
		const barredSince = this.#barred(bot, turn);
		if (barredSince) return barredSince;

		// Read again: a computer started meanwhile has no screens.
		const last = this.#screenUse(screen);
		// A new turn can read or navigate before the previous one's give-back arrives.
		// Once it does, even a read from the earlier turn mustn't take the screen back.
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
			// Cut off while its page is cleared, it is nobody's, so whoever comes next clears it.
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
		const barredNow = this.#barred(bot, turn);
		if (barredNow) return barredNow;
		const ended = this.#ended;
		const use: ScreenUse = { bot, turn, held: true, superseded, usedAt: Date.now(), unread, after };
		this.#useScreen(screen, use);
		// Its browser had gone, and its page with it.
		if (unread && !looks) return { refused: "read-first" };
		// Through the control port, so the action renews the idle timer: work holds the computer.
		const response = await this.#instance.control(`/act?screen=${screen}`, {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify(action),
		});
		const answer: unknown = await response.json().catch(() => null);
		if (response.status === 409) return { refused: "stopped" };
		const reported = readActed(answer);
		if (ended === this.#ended && this.#member(bot)) {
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
	): Promise<GatedOutcome> {
		const action = parseGatedAction(sent);
		if (typeof action === "string") return { refused: "not-an-action", detail: action };
		if (!this.#member(bot)) return { refused: "not-a-member" };
		// What the owner decides holds for the whole delegated task, across the turns it takes.
		const delegated = this.#tasks.ofTurn(bot, turn);
		// In a group thread, until the owner writes there again.
		const scope = delegated?.id ?? this.#scopeOf(bot, turn);
		// Outside a task, what was sent is its own bot's and its own turn's, as no task can settle a
		// command nobody can tell ran: a later turn starts afresh, even in the same thread.
		const sentIn = delegated?.id ?? turn;
		const of = delegated ? undefined : bot;
		const digest = await digestOf(bot, scope, action);
		// Check and spend each approval once, even when two identical requests race.
		return this.#inLine(
			async (): Promise<GatedOutcome> => {
				const barred = this.#barred(bot, turn);
				if (barred) return barred;
				// ADR-0015's order: Never allow, then the owner's own answer, then Ask first, Allow and
				// the reviewer.
				const rule = ruleFor(this.#rules(), action);
				if (rule?.effect === "deny") return { refused: "denied", rule };
				const sentBefore = this.#dispatches.latest(sentIn, digest);
				const unheard = sentBefore && (await this.#unheard(sentBefore, turn));
				if (unheard) return unheard;
				// A reworded try never slips past one whose outcome the owner still has to settle.
				for (const open of this.#dispatches.open(sentIn, of)) {
					const earlier = await this.#unheard(open, turn);
					if (delegated && earlier && "refused" in earlier) return earlier;
				}
				// The owner may have cancelled while the computer was asked.
				const barredSince = this.#barred(bot, turn);
				if (barredSince) return barredSince;
				const send = { bot, task: sentIn, turn, call, digest, action };
				if (sentBefore?.status === "unknown") return await this.#run(send, { retry: sentBefore });
				const latest = this.#approvalOf(scope, send);
				if (latest?.status === "declined" || latest?.status === "expired") {
					return { refused: latest.status, approval: latest };
				}
				if (latest?.status === "pending") return { refused: "awaiting-approval", approval: latest };
				if (latest?.status === "approved") return await this.#run(send, { approval: latest });
				// Once the owner denied something in this task, or in one it was handed on from, or
				// something in it may have happened already, they decide the rest of it themselves, so
				// a reworded try neither meets the reviewer nor an Allow rule.
				const line = delegated ? this.#tasks.lineOf(scope, this.#scopeOf) : [scope];
				const denied =
					this.#dispatches.unsettled(sentIn, of) ||
					this.#approvals().some((each) => line.includes(each.task) && each.status === "declined");
				if (!denied && rule?.effect === "allow") return await this.#run(send, { rule });
				if (!denied && !rule && verdict === "allow") return await this.#run(send, {});
				if (!denied && !rule && verdict === "unreviewed") return { refused: "needs-review" };
				const now = Date.now();
				const asked: ActionApproval = {
					id: `approval-${crypto.randomUUID()}`,
					bot,
					task: scope,
					turn,
					action,
					digest,
					status: "pending",
					askedAt: new Date(now).toISOString(),
				};
				this.ctx.storage.kv.put(`approval:${asked.id}`, asked);
				this.#desk.changed();
				if (delegated) {
					const waitsFor = { kind: "approval", id: asked.id } as const;
					this.#tasks.move(delegated.id, "waiting", { waitsFor });
					this.#spread();
				}
				return { refused: "needs-approval", approval: asked };
			},
			// Cancelled while it was being sent: what it started can be stopped now.
			() => (this.#tasks.isCancelled(bot, turn) ? this.#spread() : undefined),
		);
	}

	/** What the owner's decisions on `bot`'s actions in its turn `turn` hold for, outside a task. */
	#scopeOf = (bot: string, turn: string): string => this.#threads.scopeOf(bot, turn) ?? turn;

	/** Runs `work` after every action on the computer queued before it, then `after`. */
	#inLine<T>(work: () => Promise<T>, after?: () => void): Promise<T> {
		const done = this.#acting.then(work);
		this.#acting = done.catch(() => {}).then(after);
		return done;
	}

	async sent(bot: string, turn: string, call: string): Promise<GatedOutcome | null> {
		if (!this.#member(bot)) return null;
		// Where `gated` kept it.
		const task = this.#tasks.ofTurn(bot, turn)?.id ?? turn;
		// Behind whatever is still being sent, so it is settled first.
		return this.#inLine(async () => {
			if (!this.#member(bot)) return null;
			const dispatch = this.#dispatches
				.of(task)
				.find((each) => each.bot === bot && each.call === call);
			if (!dispatch || dispatch.status === "refused") return null;
			// How it ended was kept when it was read, even if that answer was lost on its way.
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
		});
	}

	async uncertainIn(bot: string, turn: string): Promise<Pick<TaskAction, "id" | "command"> | null> {
		const task = this.#member(bot) && this.#tasks.ofTurn(bot, turn);
		if (!task) return null;
		// Behind whatever is still being sent, so it is settled first.
		return this.#inLine(async () => {
			for (const open of this.#dispatches.open(task.id)) {
				const outcome = await this.#unheard(open, turn);
				if (outcome && "refused" in outcome && outcome.refused === "uncertain") {
					return outcome.action;
				}
			}
			return null;
		});
	}

	/**
	 * How `sent`, the last dispatch of an action that turn `turn` now asks for again, went, when its
	 * bot hasn't heard: its job, or that nobody can tell. The computer's runner is asked first.
	 * Undefined when the bot heard, unless the computer stopped on a command it heard was running, or
	 * when the owner allowed one more try and there is still no trace of the first.
	 */
	async #unheard(sent: Dispatch, turn: string): Promise<GatedOutcome | undefined> {
		const heard = sent.status === "started" && sent.read;
		if (sent.status === "refused" || (heard && sent.exit !== undefined)) return undefined;
		// It was still running when its bot last read it. With the job gone, so is how it ended.
		if (heard)
			return (await this.#jobOf(sent).catch(() => null)) ? undefined : this.#lost(sent, turn);
		const found = await this.#findJob(sent);
		if (found) return { ran: { status: 201, answer: found }, by: sent.by, found: true };
		if (sent.status !== "unknown") return this.#lost(sent, turn);
		if (sent.answer === "declined") return { refused: "not-again", action: named(sent) };
		// Like an approval, the owner's word for one more try lapses unused.
		return retryAllowed(sent) ? undefined : this.#lost(sent, turn);
	}

	/**
	 * The job `sent` started, from the runner's own record, which no command on the computer can
	 * write. Null when the runner has none or the instance stopped. An unclear answer throws.
	 */
	async #jobOf(sent: Dispatch, method: "GET" | "DELETE" = "GET"): Promise<ShellJob | null> {
		if (!this.#instance.running) return null;
		const path = sent.job ? `/jobs/${sent.job}` : `/jobs?operation=${sent.id}`;
		const response = await this.#instance.shell(path, { method });
		if (response.status === 404) return null;
		const job = response.ok ? readJob(await response.json()) : null;
		if (!job || (sent.job && job.job !== sent.job)) throw new Error("Unconfirmed job state");
		return job;
	}

	/** The job `sent`, whose answer was lost, turns out to have started, which is kept. */
	async #findJob(sent: Dispatch): Promise<ShellJob | null> {
		const job = await this.#jobOf(sent).catch(() => null);
		if (job) this.#recovered(sent, job.job);
		return job;
	}

	#recovered(sent: Dispatch, job: string): void {
		const { answer: _, answeredAt: __, lostAt: ___, answeredVia: ____, ...found } = sent;
		this.#started(found, job, { recovered: true });
	}

	/** Keeps that `sent` started `job`, which only its bot reads. */
	#started(sent: Dispatch, job: string, also: Partial<Dispatch> = {}): void {
		const { bot, cursor, task, id } = sent;
		this.ctx.storage.transactionSync(() => {
			this.#dispatches.update(sent, { ...also, status: "started", job });
			if (!this.ctx.storage.kv.get(`job:${job}`)) {
				this.ctx.storage.kv.put<KeptJob>(`job:${job}`, { bot, cursor, dispatch: { task, id } });
			}
			const waitsFor = this.#tasks.get(task)?.waitsFor;
			if (waitsFor?.kind === "uncertain" && waitsFor.id === id) this.#tasks.move(task, "running");
		});
		// Found after all, it is no longer a question for the owner.
		if (sent.status === "unknown") this.#desk.changed();
	}

	/**
	 * Keeps that nobody can tell whether `sent` ran, and has the owner of its task asked. `turn`,
	 * which may not be the one that sent it, is told the answer.
	 */
	#lost(sent: Dispatch, turn: string): GatedOutcome {
		const { answer: _, answeredAt: __, answeredVia: ___, ...asked } = sent;
		this.ctx.storage.transactionSync(() => {
			this.#dispatches.update(asked, {
				turn,
				status: "unknown",
				lostAt: sent.lostAt ?? new Date().toISOString(),
			});
			if (this.#tasks.get(sent.task)) {
				this.#tasks.move(sent.task, "waiting", { waitsFor: { kind: "uncertain", id: sent.id } });
			}
		});
		this.#spread();
		return { refused: "uncertain", action: named(sent) };
	}

	/**
	 * Sends `sent`'s action to the computer, let through by the owner's `approval`, which it spends,
	 * by their `rule`, by their word to `retry` an uncertain one, or by none of these, when the
	 * reviewer let it through. Refused before it reaches the computer, it keeps its approval.
	 */
	async #run(
		sent: Pick<Dispatch, "bot" | "task" | "turn" | "call" | "digest" | "action">,
		{ approval, rule, retry }: { approval?: ActionApproval; rule?: ActionRule; retry?: Dispatch },
	): Promise<GatedOutcome> {
		if (!(await this.#readyForWork())) return { refused: "stopped" };
		// Where the filter's record of shell traffic stood before the job could make any.
		const cursor = await this.#shellCursor();
		// Starting the computer takes long enough for the owner to cancel, even just after approving.
		const barred = () => this.#barred(sent.bot, sent.turn);
		const barredBefore = barred();
		if (barredBefore) return barredBefore;
		let used: ActionApproval | undefined;
		if (approval) {
			// Starting the computer and reading its filter can outlast an approval.
			const now = asOfNow(approval);
			if (now.status === "expired") return { refused: "expired", approval: now };
			used = { ...approval, status: "used", usedAt: new Date().toISOString() };
		}
		// The same goes for the owner's word for one more try, which is spent once it is claimed.
		if (retry && !retryAllowed(retry)) return this.#lost(retry, sent.turn);
		const by = used ? "approval" : retry ? "retry" : rule ? "rule" : "review";
		// Spent and written down before dispatch: no reply from the untrusted computer, and no
		// reset before one, can renew an approval or hide that the command went out.
		const dispatch = await this.#dispatches.begin({ ...sent, by, cursor }, used);
		if (used) this.#desk.changed();
		const barredSince = barred();
		if (barredSince) {
			this.#dispatches.update(dispatch, { status: "refused" });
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
		// The runner names what it won't start, and a stopped computer was never reached.
		if (response?.status === 400 || response?.status === 409) {
			this.#dispatches.update(dispatch, { status: "refused" });
			return { refused: "computer-refused", status: response.status, ...permit };
		}
		const found = await this.#findJob(dispatch);
		if (found) return { ran: { status: 201, answer: found }, by, ...permit, found: true };
		return this.#lost(dispatch, sent.turn);
	}

	/** Where the filter's record of shell traffic stands now; null when it can't be read. */
	async #shellCursor(): Promise<KeptJob["cursor"]> {
		const response = await this.#instance.reached(null, Number.MAX_SAFE_INTEGER).catch(() => null);
		const answer: unknown = await response?.json().catch(() => null);
		const { started, latest } = (answer ?? {}) as Record<string, unknown>;
		return typeof started === "string" && typeof latest === "number"
			? { started, after: latest }
			: null;
	}

	/**
	 * The hosts the filter refused since `cursor`: any request from shell command `job`, or from one
	 * that named no job, and a page load on display 0, where agent-browser's tabs are. Empty when
	 * the filter can't say.
	 */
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

	/** The hosts shell traffic reached since `cursor`; null when the filter can't say. */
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
		if (!/^[0-9a-f]{32}$/.test(job)) return null;
		const kept = this.ctx.storage.kv.get<KeptJob>(`job:${job}`);
		if (kept?.bot !== bot || !this.#member(bot)) return null;
		const seconds = Math.min(Math.max(wait, 0), 60);
		const response = await this.#instance.shell(`/jobs/${job}?wait=${seconds}`);
		if (!response.ok) return null;
		const read = readJob(await response.json().catch(() => null));
		if (!read || read.job !== job) return null;
		// Once it ended, what it reached stays as it was then.
		const reached =
			kept.reached !== undefined ? kept.reached : await this.#reachedSince(kept.cursor);
		const blocked = kept.blocked ?? (await this.#blockedSince(kept.cursor, job));
		if (!this.#member(bot)) return null;
		if (read.state !== "running" && kept.reached === undefined) {
			this.ctx.storage.kv.put<KeptJob>(`job:${job}`, { ...kept, reached, blocked });
		}
		const sent = kept.dispatch && this.#dispatches.get(kept.dispatch.task, kept.dispatch.id);
		if (sent && sent.exit === undefined) {
			this.#dispatches.update(sent, {
				read: true,
				...(read.state === "running" ? {} : endOf(read)),
			});
			// How it ended shows on its task, so an open page hears of it once.
			if (read.state !== "running" && this.#tasks.get(sent.task)) {
				this.#tasks.changed(sent.task);
				this.#spread();
			}
		}
		return { ...read, reached, blocked };
	}

	async publish(bot: string, turn: string, path: unknown): Promise<PublishOutcome> {
		if (typeof path !== "string" || path.length === 0 || path.length > MAX_PUBLISHED_PATH) {
			return { refused: "not-a-file", detail: "Send the file's path on the computer." };
		}
		const publisher = this.#member(bot);
		if (!publisher) return { refused: "not-a-member" };
		if (path.startsWith("/") || path.includes("\0") || path.split("/").includes("..")) {
			return { refused: "not-a-file", detail: `There is no file you can read at ${path}.` };
		}
		const workspaceId = await this.#workspaceId();
		const name = path.split("/").at(-1) ?? "";
		// Each publication has a key of its own, so publishing again never changes a link given out.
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
		// One already on its way to R2 is kept: the owner may still want it.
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
			// R2 stores the object whole or not at all, and only a stored one is acknowledged.
			await this.env.FILES.put(key, sized(read.body, bytes), {
				httpMetadata: { contentType: contentTypeOf(name) },
				customMetadata: {
					bot,
					// Kept with the file, which outlives its bot.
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
		// The owner sees it with its task at once, whatever becomes of the turn.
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

	/** Every approval request, oldest first, as each stands now. */
	#approvals(): ActionApproval[] {
		const all = [...this.ctx.storage.kv.list<ActionApproval>({ prefix: "approval:" })].map(
			([, each]) => each,
		);
		return all
			.filter((each) => each.action.kind === "shell")
			.map(asOfNow)
			.sort((a, b) => a.askedAt.localeCompare(b.askedAt));
	}

	approvalsOf(bot: string): ActionApproval[] {
		if (!this.#member(bot)) return [];
		return this.#approvals().filter((each) => each.bot === bot);
	}

	/** Ignore rules for actions this version no longer offers. */
	#rules(): ActionRule[] {
		return [...this.ctx.storage.kv.list<ActionRule>({ prefix: "rule:" })]
			.filter(([, rule]) => rule.kind === "shell")
			.map(([, rule]) => rule)
			.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	}

	/** Keeps `rule` for the owner, unless they keep as many as they may. */
	#addRule(rule: Omit<ActionRule, "id" | "createdAt">): ActionRule | null {
		const rules = this.#rules();
		const same = rules.find(
			(each) =>
				each.effect === rule.effect && each.kind === rule.kind && each.pattern === rule.pattern,
		);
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

	/**
	 * Refusal and expiry hold across a thread. Only the requesting turn can wait for or spend
	 * its approval, unless it belongs to a delegated task that spans turns.
	 */
	#approvalOf(
		scope: string,
		sent: Pick<Dispatch, "bot" | "task" | "digest">,
	): ActionApproval | undefined {
		let latest: ActionApproval | undefined;
		for (const each of this.#approvals()) {
			if (each.bot !== sent.bot || each.task !== scope || each.digest !== sent.digest) continue;
			if (each.status === "declined" || each.status === "expired") return each;
			if (scope === sent.task || each.turn === sent.task) latest = each;
		}
		return latest;
	}

	/**
	 * The owner's decision on approval request `id`, for the version `digest` they were shown
	 * (ADR-0009). Only a pending request takes one, and only for that version.
	 */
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
		const kept = this.ctx.storage.kv.get<ActionApproval>(`approval:${id}`);
		if (!kept || kept.action.kind !== "shell")
			return Response.json({ error: "No such request" }, { status: 404 });
		const request = asOfNow(kept);
		// The answer that came first is sent back, so the owner sees what counted.
		if (request.status !== "pending") {
			return Response.json(
				{ error: `This request is ${request.status}`, approval: request },
				{ status: 409 },
			);
		}
		if (digest !== request.digest) {
			return Response.json(
				{ error: "The action changed since you saw it; review it again" },
				{ status: 409 },
			);
		}
		if (decision === "always") {
			// Always allow this exact action: a star in a command is the command's own.
			const { action } = request;
			const pattern = action.command.replaceAll("*", "\\*");
			if (!this.#addRule({ effect: "allow", kind: action.kind, pattern })) {
				return Response.json({ error: `You keep ${MAX_RULES} rules already` }, { status: 409 });
			}
		}
		const now = Date.now();
		const approved = decision !== "decline";
		const answered: ActionApproval = {
			...request,
			status: approved ? "approved" : "declined",
			answeredAt: new Date(now).toISOString(),
			// An approval stands for its own while, however long the owner took to give it.
			...(approved ? { expiresAt: new Date(now + APPROVAL_MS).toISOString() } : {}),
			...(decision === "always" ? { always: true } : {}),
			answeredVia: via,
		};
		this.ctx.storage.kv.put(`approval:${id}`, answered);
		this.#desk.changed();
		// Its bot's task may be paused on it: told from the outbox, so the answer outlives a reset.
		this.ctx.storage.kv.put(`tellApproval:${id}`, answered);
		const delegated = this.#tasks.get(request.task);
		if (delegated) {
			const { waitsFor } = delegated;
			if (waitsFor?.kind === "approval" && waitsFor.id === id) {
				this.#tasks.move(delegated.id, "running");
			} else this.#tasks.changed(delegated.id);
			this.#spread();
		}
		await this.#tellLater();
		await this.#toldApproval(answered);
		return Response.json(answered);
	}

	/**
	 * The owner's answer about uncertain action `id` of `task`: one further try, or none. Only an
	 * action still waiting for one takes it, while its task is open.
	 */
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
		if (!delegated || !sent) return Response.json({ error: "No such action" }, { status: 404 });
		// The answer that came first, if any, is sent back, so the owner sees what counted.
		const settled = (error: string) => {
			const action = this.#dispatches.effects(task).find((each) => each.id === id);
			return Response.json({ error, ...(action ? { action } : {}) }, { status: 409 });
		};
		if (sent.status !== "unknown" || sent.answer) return settled("This was already settled");
		if (isFinal(delegated)) return settled("This task is over");
		const { bot, turn, action } = sent;
		const told: AnsweredAction = { id, bot, turn, command: action.command, answer };
		this.ctx.storage.transactionSync(() => {
			this.#dispatches.update(sent, {
				answer,
				answeredAt: new Date().toISOString(),
				answeredVia: via,
			});
			this.ctx.storage.kv.put(`tellUncertain:${id}`, told);
			const { waitsFor } = delegated;
			if (waitsFor?.kind === "uncertain" && waitsFor.id === id) this.#tasks.move(task, "running");
			else this.#tasks.changed(task);
		});
		this.#spread();
		await this.#toldUncertain(told);
		const answered = this.#dispatches.effects(task).find((each) => each.id === id);
		return Response.json({ ...told, ...(answered ? { action: answered } : {}) });
	}

	/** Tells the bot that waits for `answered`. False when the bot couldn't be reached. */
	async #toldUncertain(answered: AnsweredAction): Promise<boolean> {
		const owner = await this.ctx.storage.get<string>("owner");
		if (owner && this.#member(answered.bot)) {
			try {
				if (this.#tellFails > 0) {
					this.#tellFails--;
					throw new Error("The test stage made the bot unreachable");
				}
				await this.env.BOT.getByName(answered.bot).uncertainAnswered(owner, answered);
			} catch (error) {
				console.error("The bot wasn't told about its uncertain action:", error);
				return false;
			}
		}
		this.ctx.storage.kv.delete(`tellUncertain:${answered.id}`);
		return true;
	}

	/** Tells `approval`'s bot the owner answered it. False when the bot couldn't be reached. */
	async #toldApproval(approval: ActionApproval): Promise<boolean> {
		const owner = await this.ctx.storage.get<string>("owner");
		if (owner && this.#member(approval.bot)) {
			try {
				await this.env.BOT.getByName(approval.bot).approvalAnswered(owner, approval);
			} catch (error) {
				console.error("The bot wasn't told the owner answered its approval request:", error);
				return false;
			}
		}
		// A cancellation since then is still to be told.
		const key = `tellApproval:${approval.id}`;
		const queued = this.ctx.storage.kv.get<ActionApproval>(key);
		if (queued?.status === approval.status) this.ctx.storage.kv.delete(key);
		return true;
	}

	/**
	 * Cancels task `id` with everything unfinished under it, for the owner. Nothing sent is sent
	 * again or undone: approvals nobody used are withdrawn, and the bots and their commands are
	 * stopped from the outbox, so that outlives a reset. Cancelled again, it changes nothing.
	 */
	async #cancel(id: string): Promise<Response> {
		// Scheduled first, so a reset right after still leaves the work to be stopped.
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

	/**
	 * Cancels root task `id` with everything unfinished under it, and withdraws the approvals nobody
	 * used in it, in one write. Answers those approvals.
	 */
	#cancelTree(id: string): ActionApproval[] {
		const { kv } = this.ctx.storage;
		return this.ctx.storage.transactionSync(() => {
			const cancelled = this.#tasks.cancel(id).flatMap((task) => this.#tasks.actionKeys(task));
			return this.#approvals()
				.filter(
					(each) => cancelled.includes(each.task) && ["pending", "approved"].includes(each.status),
				)
				.map((each): ActionApproval => {
					const withdrawn = { ...each, status: "withdrawn" } as const;
					kv.put(`approval:${each.id}`, withdrawn);
					kv.put(`tellApproval:${each.id}`, withdrawn);
					return withdrawn;
				});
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
		// A task always gets some time to move, so no threshold stands for "the default".
		if (!Number.isSafeInteger(quietMs) || quietMs <= 0) {
			throw new RangeError("quietMs must be a positive whole number of milliseconds");
		}
		this.ctx.storage.kv.put("watchQuietMs", quietMs);
		await this.#watchNext();
	}

	/** Where a message has arrived: the test stage can lose the word that it did. */
	#acknowledge(kind: LostAck): void {
		if (this.#lostAcks.delete(kind)) {
			throw new Error(`The test stage lost the acknowledgement of a task's ${kind}`);
		}
	}

	/** The lifetime deadline, scheduled through the library at start. Public so it can fire. */
	async lifetimeEnded(): Promise<void> {
		// A hard deadline keeps the last successful checkpoint, even if the runner is stalled.
		await this.#stop("deadline");
	}

	override async onActivityExpired(): Promise<void> {
		if (!this.#instance.running || this.#starting || this.#inFlight) return;
		// The job may outlive its tool's wait or the object itself. The lifetime deadline still applies.
		const ended = this.#ended;
		const busy = await this.#instance.busy().catch(() => false);
		if (busy || this.#inFlight || ended !== this.#ended) return;
		await this.#stop();
	}

	/** The library can report an earlier stop after the next start has begun. */
	override async onStop(): Promise<void> {
		if (this.#starting || !this.ctx.storage.kv.get<ComputerPolicy>("instancePolicy")) return;
		await this.#forgetInstance();
	}

	/**
	 * The gateway forwards only the owner's requests, with the server-resolved workspace ID in
	 * `x-ditto-workspace-id`.
	 */
	override async fetch(request: Request): Promise<Response> {
		this.#requests++;
		const upgrading = request.headers.get("upgrade")?.toLowerCase() === "websocket";
		const url = new URL(request.url);
		if (url.pathname === "/computer/screen") {
			if (!upgrading) return Response.json({ error: "Upgrade to a WebSocket" }, { status: 426 });
			// A request to a stopped container would start it.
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
				return Response.json(await this.#stop());
			}
			if (route === "POST /computer/reach") {
				// oxlint-disable-next-line ditto/decode-json -- Baseline: this read predates the rule.
				const { host } = ((await request.json().catch(() => null)) ?? {}) as { host?: unknown };
				const name = exactHost(host);
				if (name === null) {
					return Response.json({ error: "Send { host } as an exact host name" }, { status: 400 });
				}
				// Only a host to try goes in; the instance reads its list and never writes it.
				return await this.#instance.control(`/reach?host=${name}`, { method: "POST" });
			}
			if (route === "GET /hosts") return Response.json(this.#sites());
			if (route === "PUT /hosts") {
				const hosts = parseHosts(await request.json().catch(() => null));
				if (typeof hosts === "string") return Response.json({ error: hosts }, { status: 400 });
				await this.#saveSites({ hosts });
				return Response.json(this.#sites());
			}
			if (route === "PUT /every-site") {
				const everySite = parseEverySite(await request.json().catch(() => null));
				if (typeof everySite === "string") {
					return Response.json({ error: everySite }, { status: 400 });
				}
				const revision = this.#siteRevision() + 1;
				await this.#saveSites({ everySite, siteSettingsRevision: revision }, revision);
				return Response.json(this.#sites());
			}
			if (route === "GET /blocked-sites") {
				const sites = await this.ctx.storage.list<BlockedSite>({ prefix: "blocked:" });
				return Response.json({ sites: [...sites.values()] });
			}
			// Every host the running filter refused since this start, whoever's traffic it was; it
			// leaves the cursor of what the object has kept where it is.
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
				// Several bots' turns can share an ID, so a page names whose request it means.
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
			const cancelling = TASK_CANCEL.exec(url.pathname)?.[1];
			if (cancelling && request.method === "POST") return await this.#cancel(cancelling);
			const [, actionTask, actionId] = TASK_ACTION.exec(url.pathname) ?? [];
			if (actionTask && actionId && request.method === "POST") {
				const body: unknown = await request.json().catch(() => null);
				return await this.#answerUncertain(actionTask, actionId, body);
			}
			if (route === "GET /site-sets") return Response.json(this.#siteSets());
			const setId = /^\/site-sets\/([^/]+)$/.exec(url.pathname)?.[1];
			if (setId && (request.method === "PUT" || request.method === "DELETE")) {
				const chosen = this.#chosenSets().filter((id) => id !== setId);
				if (request.method === "PUT") {
					if (!SITE_SETS.some(({ id }) => id === setId)) {
						return Response.json({ error: "No such site set" }, { status: 404 });
					}
					chosen.push(setId);
				}
				await this.#saveSites({ siteSets: chosen });
				return Response.json(this.#siteSets());
			}
			if (this.env.TEST_HOOKS === "on" && route === "PUT /__test/computer/synthetic") {
				if (this.#container.running) return Response.json({ error: "Running" }, { status: 409 });
				// oxlint-disable-next-line ditto/decode-json -- Baseline: this read predates the rule.
				const answers = (await request.json()) as {
					isolation: IsolationReport;
					unreachable?: number;
					ignoresPolicy?: boolean;
					blocks?: SyntheticBlock[];
					holdsPolicy?: boolean;
					jobResponse?: SyntheticInstance["jobResponse"];
					losesReply?: SyntheticInstance["losesReply"];
					runsOn?: boolean;
					holdsAnswer?: boolean;
					failedStarts?: number;
					probes?: unknown;
					workingFiles?: Record<string, string>;
					failsRestores?: Record<string, number>;
					failsBackups?: string[];
					holdsBackups?: boolean;
					onDisk?: Record<string, string>;
					/** The computer outlived an eviction of the object, as a deployed one does. */
					keptRunning?: boolean;
				};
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
				} = answers;
				// Only its answers change, so a running synthetic instance keeps running.
				if (this.#synthetic) {
					Object.assign(this.#synthetic, { report: isolation, unreachable, ignoresPolicy, blocks });
				} else {
					this.#synthetic = new SyntheticInstance(isolation, unreachable, ignoresPolicy, blocks);
				}
				this.#synthetic.holdsPolicy = holdsPolicy;
				Object.assign(this.#synthetic, { jobResponse, losesReply, runsOn, failedStarts, probes });
				this.#synthetic.holdsAnswer = holdsAnswer;
				Object.assign(this.#synthetic, { failsBackups, holdsBackups });
				// Left as they are unless sent, as a bot's writes would leave them.
				if (answers.workingFiles !== undefined) this.#synthetic.workingFiles = answers.workingFiles;
				if (answers.failsRestores !== undefined)
					this.#synthetic.failsRestores = answers.failsRestores;
				if (answers.onDisk !== undefined) this.#synthetic.onDisk = answers.onDisk;
				if (answers.keptRunning) this.#synthetic.running = true;
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/expire-lifetime") {
				// With `in`, as if only that many seconds of it were left.
				const left = Number(url.searchParams.get("in") ?? 0);
				if (left > 0) {
					this.deleteSchedules("lifetimeEnded");
					await this.schedule(new Date(Date.now() + left * 1000), "lifetimeEnded");
				} else await this.lifetimeEnded();
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/legacy-backup") {
				// As if kept before each bot had its own backup.
				await this.env.FILES.put(await this.#filesKey("backup"), "every folder");
				const savedAt = new Date().toISOString();
				this.ctx.storage.kv.put(SHARED_BACKUP, { savedAt, bytes: 12, fingerprint: "every" });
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
				// Simulate a request from a member bot, including its reviewer's verdict.
				const sent: unknown = await request.json().catch(() => null);
				const { bot, task, action, verdict } = (sent ?? {}) as Record<string, unknown>;
				if (typeof bot !== "string" || typeof task !== "string") {
					return Response.json({ error: "Send { bot, task, action }" }, { status: 400 });
				}
				// The verdict stands in for the reviewer's.
				const reviewed = verdict === "allow" || verdict === "ask" ? verdict : undefined;
				return Response.json(await this.gated(bot, task, action, reviewed));
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/release-answer") {
				this.#synthetic?.releaseAnswer();
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "PUT /__test/computer/screen-limit") {
				// As if this stage's SCREEN_LIMIT were `limit`.
				const sent: unknown = await request.json().catch(() => null);
				const { limit } = (sent ?? {}) as Record<string, unknown>;
				this.ctx.storage.kv.put("screenLimit", limit);
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/screen") {
				// As a bot acts on its screen in a turn, or gives it back when the turn ends.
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
				// As a bot asks right before it starts a turn from a thread message.
				const sent: unknown = await request.json().catch(() => null);
				const { bot, post } = (sent ?? {}) as Record<string, unknown>;
				if (typeof bot !== "string" || typeof post !== "string") {
					return Response.json({ error: "Send { bot, post }" }, { status: 400 });
				}
				return Response.json({ live: await this.threadPostLive(bot, post) });
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/thread-post-started") {
				// As a bot asks right before it stores the turn it starts from a thread message.
				const sent: unknown = await request.json().catch(() => null);
				const { bot, post } = (sent ?? {}) as Record<string, unknown>;
				if (typeof bot !== "string" || typeof post !== "string") {
					return Response.json({ error: "Send { bot, post }" }, { status: 400 });
				}
				return Response.json({ started: await this.threadPostStarted(bot, post) });
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/thread-post-stop") {
				// As a limit that stops the thread of a post `bot` may start from, before it commits.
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
				// Everything kept under a prefix, exactly as kept.
				const prefix = url.searchParams.get("prefix") ?? "";
				return Response.json(Object.fromEntries(this.ctx.storage.kv.list({ prefix })));
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/legacy-sites") {
				// As if kept before each bot had its own key, each with a change its bot wasn't told,
				// then opened again after the upgrade.
				const { kv } = this.ctx.storage;
				const requests = [...kv.list<BlockedSite>({ prefix: "blocked:" })];
				for (const [key, site] of requests) {
					kv.delete(key);
					kv.put(`blocked:${site.task}:${site.host}`, site);
					kv.put(`tell:${site.task}:${site.host}`, site);
				}
				kv.delete(SITES_KEYED_BY_BOT);
				keySitesByBot(this.ctx.storage);
				return new Response(null, { status: 204 });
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
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/pass-time") {
				// As if `ms` had passed since every request was asked and answered, and every screen used.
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

	/**
	 * The approved exact-host list, which starts empty, so a new workspace denies every host, and
	 * whether the owner allowed every site instead.
	 */
	#sites(): Sites {
		return {
			hosts: this.ctx.storage.kv.get<string[]>("hosts") ?? [],
			everySite: this.ctx.storage.kv.get<boolean>("everySite") ?? false,
		};
	}

	/** The IDs of the site sets the owner chose. Only the IDs are kept, so a set's edit reaches them. */
	#chosenSets(): string[] {
		return this.ctx.storage.kv.get<string[]>("siteSets") ?? [];
	}

	#siteSets() {
		const chosen = this.#chosenSets();
		return { sets: SITE_SETS.map((set) => ({ ...set, chosen: chosen.includes(set.id) })) };
	}

	/**
	 * What the computer enforces: the approved list plus the chosen sets' hosts as the server
	 * defines them now, or every site. Sets don't count toward the list's cap.
	 */
	#enforced(): Sites {
		const { hosts, everySite } = this.#sites();
		const chosen = siteSetHosts(this.#chosenSets());
		return { hosts: [...new Set([...hosts, ...chosen])], everySite };
	}

	#siteRevision(): number {
		return this.ctx.storage.kv.get<number>("siteChoiceRevision") ?? 0;
	}

	/** The saved policy and its revision advance together, deleting what is undefined, even if filter delivery is interrupted. */
	async #saveSites(entries: Record<string, unknown>, revision = this.#siteRevision() + 1) {
		const { kv } = this.ctx.storage;
		// An answer can settle any number of requests, and one `put` is documented to take 128 keys.
		this.ctx.storage.transactionSync(() => {
			for (const [key, value] of Object.entries(entries)) {
				if (value === undefined) kv.delete(key);
				else kv.put(key, value);
			}
			kv.put("siteChoiceRevision", revision);
		});
		await this.#sendSites();
	}

	/** Reads only the object's own state, so polling it neither starts nor keeps the instance. */
	async #status(): Promise<ComputerStatus> {
		if (!this.#instance.running)
			return {
				computer: "stopped",
				files: this.#filesBackups(),
				...(this.#starting ? { starting: true } : {}),
			};
		const policy = this.ctx.storage.kv.get<ComputerPolicy>("instancePolicy") ?? null;
		const isolation = this.ctx.storage.kv.get<IsolationCheck>("isolation") ?? null;
		const [deadline] = await this.listSchedules("lifetimeEnded");
		return {
			computer: "running",
			policy,
			deadline: deadline ? new Date(deadline.time * 1000).toISOString() : null,
			isolation,
			network: this.#network(),
			files: this.#filesBackups(),
			filesRestore: this.ctx.storage.kv.get<FilesRestore>("filesRestore") ?? null,
			...(await this.#whoseScreens()),
		};
	}

	async #whoseScreens(): Promise<{ screens: HeldScreen[]; waiting: ScreenWait[] }> {
		const members = await this.members();
		const named = (...ids: string[]) =>
			ids.flatMap((id) => {
				const bot = members.find((member) => member.id === id);
				return bot ? [{ id, name: bot.name }] : [];
			});
		const screens = this.#screens().flatMap((screen): HeldScreen[] => {
			const use = this.#screenUse(screen);
			const [bot] = use?.held ? named(use.bot) : [];
			return bot ? [{ screen, bot, after: use?.after }] : [];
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

	/** An earlier report cannot verify a replacement policy, even when only the revision changed. */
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

	/** Called only after membership, input and any required approval have been checked. */
	async #readyForWork(): Promise<boolean> {
		if (!this.#instance.running || this.#starting) await this.#start(await this.#workspaceId());
		await this.#sending;
		if (!this.#instance.running) return false;
		let network = this.#network();
		// A reset can cut the approved sites off on their way to a computer that keeps running.
		if (!network.verified && network.reason === "list-changed") {
			await this.#sendSites();
			network = this.#network();
		}
		// Local Docker runs the test image without NET_ADMIN. Synthetic tests exercise
		// the same policy checks as a deployment.
		if (
			!network.verified &&
			!(this.env.TEST_HOOKS === "on" && !this.#synthetic && network.reason === "fence-absent")
		) {
			throw new Error(network.detail);
		}
		return true;
	}

	/**
	 * Starts the shared computer under the server-resolved workspace ID and the current sites, or
	 * reuses the running one.
	 */
	async #start(workspaceId: string): Promise<ComputerStatus & { reused: boolean }> {
		if (this.#starting) {
			await this.#starting;
			return { ...(await this.#status()), reused: true };
		}
		if (this.#instance.running) return { ...(await this.#status()), reused: true };

		const lifetime = Number(this.env.COMPUTER_LIFETIME_SECONDS);
		if (!Number.isFinite(lifetime) || lifetime <= 0) {
			throw new Error("COMPUTER_LIFETIME_SECONDS must be a positive number");
		}
		const revision = this.#siteRevision();
		const policy: ComputerPolicy = { workspaceId, ...this.#enforced() };
		this.#starting = (async () => {
			// The last instance's restore never counts for this one, however late its end is told.
			await this.ctx.storage.delete(["isolation", "checkedSiteChoiceRevision", "filesRestore"]);
			this.#forgetScreens();
			await this.ctx.storage.put("instancePolicy", policy);
			this.deleteSchedules("lifetimeEnded");
			await this.schedule(new Date(Date.now() + lifetime * 1000), "lifetimeEnded");
			try {
				// Only retry a failed allocation. Once an instance exists no bot action is replayed.
				const before = this.#ended;
				try {
					await this.#instance.start(policy);
				} catch (error) {
					if (this.#instance.running || before !== this.#ended) throw error;
					await scheduler.wait(500);
					if (before !== this.#ended) throw error;
					await this.#instance.start(policy);
				}
				// Idle time counts from when the instance is ready.
				this.renewActivityTimeout();
				// Before any bot's command can reach the new disk, which has none of its files.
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

	/** Destroys the instance. Everything the object holds, the list included, survives it. */
	async #stop(reason: "orderly" | "deadline" = "orderly"): Promise<ComputerStatus> {
		if (this.#instance.running) {
			if (reason === "orderly") await this.#backUpFiles();
			await this.#instance.destroy();
		}
		await this.#forgetInstance();
		return {
			computer: "stopped",
			files: this.#filesBackups(),
		};
	}

	/** Each bot's last backup of its working folder, never its contents. */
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

	/** Deletes the one archive of every folder from before each bot had its own (#129). */
	async #dropSharedBackup(): Promise<void> {
		const { kv } = this.ctx.storage;
		if (kv.get(SHARED_BACKUP) === undefined) return;
		await this.env.FILES.delete(await this.#filesKey("backup"));
		kv.delete(SHARED_BACKUP);
	}

	/**
	 * Unpacks the last backup of each team member's folder into the instance just started, whose
	 * disk is the image's (#90), trying each twice. Only an instance they were all restored into
	 * backs them up, so one whose restore failed never replaces a backup with less; its status
	 * says so.
	 */
	async #restoreFiles(): Promise<void> {
		const restored = this.#files.then(async () => {
			const ended = this.#ended;
			let outcome: FilesRestore = "restored";
			for (const { id } of await this.members()) {
				if (!(await this.#restoreFolder(id))) outcome = "failed";
				if (ended !== this.#ended) return;
			}
			this.ctx.storage.kv.put("filesRestore", outcome);
		});
		this.#files = restored.catch(() => {});
		await restored;
	}

	/** Whether `bot`'s folder is back as last backed up, or it has no backup. */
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

	/**
	 * Backs up the folder of each bot on the team that changed since its last backup. One that
	 * fails keeps the backup before, is only logged, and doesn't stop the others.
	 */
	async #backUpFiles(): Promise<void> {
		const ended = this.#ended;
		// Checkpoints and the lifetime stop share one alarm. A slow read or upload must yield
		// before the stop is due, including when another backup is still in progress.
		const [deadline] = await this.listSchedules("lifetimeEnded");
		if (!deadline) return;
		const remaining = deadline.time * 1000 - Date.now();
		if (remaining <= 0) return;
		const controller = new AbortController();
		const { signal } = controller;
		const saved = this.#files.then(async () => {
			for (const { id } of await this.members()) {
				if (signal.aborted || ended !== this.#ended || !this.#instance.running) return;
				if (this.ctx.storage.kv.get<FilesRestore>("filesRestore") !== "restored") return;
				await this.#backUpFolder(id, signal).catch((error: unknown) => {
					console.error(`The folder of ${id} wasn't backed up:`, error);
				});
			}
		});
		this.#files = saved.catch((error: unknown) => {
			console.error("The working files weren't backed up:", error);
		});
		const timer = setTimeout(() => controller.abort(), remaining);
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
	}

	/**
	 * Replaces `bot`'s backup in R2 when its folder changed since it was taken. Its `savedAt` is
	 * when the folder was read, so whatever changed after it may be missing.
	 */
	async #backUpFolder(bot: string, signal: AbortSignal): Promise<void> {
		const { kv } = this.ctx.storage;
		const savedAt = new Date().toISOString();
		const last = kv.get<KeptFiles>(FILES_KEPT + bot)?.fingerprint ?? null;
		const now = await this.#instance.files(bot, last, signal);
		if (!now?.archive) return;
		const { body, bytes } = now.archive;
		// R2 replaces the object whole, or not at all, so a failed upload keeps the last backup.
		await this.env.FILES.put(await this.#filesKey(bot), sized(body, bytes, signal), {
			httpMetadata: { contentType: "application/gzip" },
			customMetadata: { savedAt, fingerprint: now.fingerprint },
		});
		kv.put<KeptFiles>(FILES_KEPT + bot, { savedAt, bytes, fingerprint: now.fingerprint });
	}

	async #scheduleCheckpoint(): Promise<void> {
		this.deleteSchedules("checkpointFiles");
		const seconds = Number(this.env.COMPUTER_CHECKPOINT_SECONDS ?? CHECKPOINT_SECONDS);
		if (!Number.isFinite(seconds) || seconds <= 0) {
			throw new Error("COMPUTER_CHECKPOINT_SECONDS must be a positive number");
		}
		await this.schedule(seconds, "checkpointFiles");
	}

	/** Backs up the bots' changed folders on a running computer. Public so its schedule can fire. */
	async checkpointFiles(): Promise<void> {
		if (!this.#instance.running) return;
		await this.#backUpFiles();
		if (this.#instance.running) await this.#scheduleCheckpoint();
	}

	/** Apply the latest policy to a running instance and record its new isolation report. */
	async #sendSites(): Promise<void> {
		const sent = this.#sending.then(async () => {
			// A start in flight took the sites stored before this change.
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

	/**
	 * Checks the filter again after a dropped connection, and records the result only for the
	 * current instance and saved policy. An answer, including an error status, ends the retries.
	 */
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
		// The report's probes ran once, at the start; the fence is judged on probes run now.
		if (report?.status === 200) report = await this.#probedAgain(report);
		if (!current()) return;
		await this.ctx.storage.put({
			instancePolicy: policy,
			isolation: checkIsolation(policy, report),
			checkedSiteChoiceRevision: revision,
		});
	}

	/**
	 * `report` with its users' probes run again by the command runner; with none, which the check
	 * reads as missing evidence, when they can't be. An unreadable report stays as it is.
	 */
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
		// judgeBypass narrows each user's probe; anything else reads as missing.
		return { ...report, body: JSON.stringify({ ...parsed, bypass }) };
	}

	/**
	 * Loads `host` on the running computer as a page, through the same path as the owner's reach,
	 * and records what the filter refused meanwhile against `task`. What it refused before the
	 * load, Chromium's own traffic included, belongs to no task and is skipped.
	 */
	async #openPage(
		bot: string,
		task: string,
		{ host, url }: { host: string; url: string },
	): Promise<OpenedPage> {
		if (!(await this.#readyForWork())) return { refused: "stopped" };
		// What was refused before this load belongs to no task, unless an earlier load's
		// refusals were never read: they are that load's.
		await this.#keepRefusals();
		// The owner may have cancelled while the computer started or its refusals were read.
		const barred = this.#barred(bot, task);
		if (barred) return barred;
		this.ctx.storage.kv.put<Loading>(LOADING, { bot, task });
		let status: number | undefined;
		let error: string | undefined;
		try {
			// The instance loads the page and never writes its list.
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

	/**
	 * Reads the filter's refusals since the cursor, trying up to `tries` times, and keeps those of
	 * the page load under way against its task, in the same write that moves the cursor past them
	 * and ends the load. Until that write, the load keeps its task and its unread refusals, so a
	 * read that fails loses none: the next one keeps them. Answers the records it touched.
	 */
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
			loading && this.#member(loading.bot)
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

	/**
	 * The filter's refusals since the cursor, with the cursor past them. A new instance's filter
	 * numbers from one again, so a cursor of another start reads all of its refusals.
	 */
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

	/**
	 * One record per host `load`'s own page load was refused: a repeat only moves its last
	 * refusal, and makes it a navigation if this one was. What a screen was refused meanwhile
	 * belongs to no task.
	 */
	#blockedRecords({ bot, task }: Loading, refusals: Refusal[]): Map<string, BlockedSite> {
		const touched = new Map<string, BlockedSite>();
		for (const { host, kind, at, screen } of refusals) {
			if (screen !== "load") continue;
			const key = blockedKey({ task, host, bot });
			const kept = touched.get(key) ?? this.ctx.storage.kv.get<BlockedSite>(key);
			touched.set(
				key,
				kept
					? { ...kept, kind: kept.kind === "navigation" ? kept.kind : kind, lastAt: at }
					: { task, bot, host, kind, screen, status: "pending", firstAt: at, lastAt: at },
			);
		}
		return touched;
	}

	async siteRequests(bot: string): Promise<BlockedSite[]> {
		if (!this.#member(bot)) return [];
		const sites = await this.ctx.storage.list<BlockedSite>({ prefix: "blocked:" });
		return [...sites.values()].filter((site) => site.kind === "navigation" && site.bot === bot);
	}

	/**
	 * The site request for `host` in `bot`'s task `task`, under its storage key, if there is one.
	 * Without `bot`, only when one bot's turn of that ID asked. A deleted bot's takes no change.
	 */
	async #siteRequest(task: string, host: string, bot?: string) {
		if (bot !== undefined) {
			const key = blockedKey({ task, host, bot });
			const request = await this.ctx.storage.get<BlockedSite>(key);
			return request?.kind === "navigation" && this.#member(bot) ? { key, request } : null;
		}
		const found = [
			...this.ctx.storage.kv.list<BlockedSite>({ prefix: `blocked:${task}:${host}:` }),
		].flatMap(([key, request]) =>
			request.kind === "navigation" &&
			request.task === task &&
			request.host === host &&
			this.#member(request.bot)
				? [{ key, request }]
				: [],
		);
		return found.length === 1 ? (found[0] ?? null) : null;
	}

	/**
	 * The owner's answer to the request for `host` in task `task` (ADR-0014). It adds what the
	 * answer asks for to the approved sites, records what it added for Undo, sends the sites to a
	 * running computer and tells the bot, whose paused task carries on. Every other request for
	 * a site the answer allows, whichever bot's, is settled by it too. Not now adds nothing and
	 * settles only its own request.
	 */
	async #answer(
		task: string,
		host: string,
		bot: string | undefined,
		body: unknown,
	): Promise<Response> {
		const found = await this.#siteRequest(task, host, bot);
		if (!found) return Response.json({ error: "No such site request" }, { status: 404 });
		// The answer that came first is sent back, so the owner sees what counted.
		if (found.request.status !== "pending") {
			return Response.json(
				{ error: "This request is answered already", request: found.request },
				{ status: 409 },
			);
		}
		const answer = parseAnswer(body);
		if (typeof answer === "string") return Response.json({ error: answer }, { status: 400 });
		const { via: sentVia = "conversation" } = (body ?? {}) as Record<string, unknown>;
		const via = answeredViaSchema.safeParse(sentVia).data;
		if (!via) {
			return Response.json({ error: "Send via: desk | conversation" }, { status: 400 });
		}

		const { hosts, everySite } = this.#sites();
		const chosen = this.#chosenSets();
		const asked = askedBy(host, answer);
		// Choosing a set or a list while every site is allowed brings the restriction back
		// (ADR-0014); the computer takes it once its fence is verified again (#48).
		const restricts = isRestriction(answer);
		const restricted =
			restricts && everySite
				? [...(await this.ctx.storage.list<BlockedSite>({ prefix: "blocked:" }))].flatMap(
						([key, other]) =>
							other.status === "allowed" && askedBy(other.host, other.answer).everySite
								? [key]
								: [],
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
		// One write with no wait before it, so a second answer from another device finds this one.
		// The outbox entries in it tell the bots, again later if one can't be reached now.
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
		return Response.json(answered);
	}

	/**
	 * The other requests still pending for a site `allowed` covers, as `answered`'s answer
	 * settles them. One whose site only an earlier answer allowed keeps waiting:
	 * settled here, it would hold that site open once the earlier answer is undone.
	 */
	#settledWith(answered: BlockedSite, allowed: SitesAdded): BlockedSite[] {
		const { task, host, bot, status, answer, answeredAt, answeredVia } = answered;
		const settledBy = { task, host, bot };
		const hosts = [...allowed.hosts, ...siteSetHosts(allowed.sets)];
		const asked = [...this.ctx.storage.kv.list<BlockedSite>({ prefix: "blocked:" })];
		return asked.flatMap(([key, request]) =>
			key !== blockedKey(answered) &&
			request.kind === "navigation" &&
			request.status === "pending" &&
			(allowed.everySite || hosts.includes(request.host))
				? [{ ...request, status, answer, answeredAt, answeredVia, settledBy }]
				: [],
		);
	}

	/** What to keep for each of `requests` that changed: the request, and its bot's outbox entry. */
	#changedSites(requests: BlockedSite[]): Record<string, BlockedSite> {
		return Object.fromEntries(
			requests.flatMap((each) => [
				[blockedKey(each), each],
				[tellKey(each), each],
			]),
		);
	}

	/** Moves the delegated task `bot` works on in turn `task` on, or on to its next unanswered site. */
	async #moveTaskOn({ bot, task }: BlockedSite): Promise<void> {
		const asked = await this.siteRequests(bot);
		const delegated = this.#tasks.stillIn(bot, task);
		if (delegated?.waitsFor?.kind !== "site") return;
		// One load can be refused more than one site: the task waits while any is unanswered.
		const still = asked.find((each) => each.task === task && each.status === "pending");
		if (!still) this.#tasks.move(delegated.id, "running");
		else if (still.host !== delegated.waitsFor.host) {
			this.#tasks.move(delegated.id, "waiting", { waitsFor: { kind: "site", host: still.host } });
		}
		this.#spread();
	}

	/**
	 * Takes back what the answer to the request for `host` in task `task` added, and nothing a
	 * later answer still stands on: a site another standing answer asked for stays, as that
	 * answer's own, so its Undo takes it away. The request waits for the owner again, and so does
	 * every other one the same answer settled, or they would keep what it added. A deleted bot's
	 * goes instead, as nobody waits for it. A page names the
	 * answer it shows by `answeredAt`, so a card that missed a newer answer never undoes that one.
	 */
	async #undoAnswer(
		task: string,
		host: string,
		bot: string | undefined,
		body: unknown,
	): Promise<Response> {
		const found = await this.#siteRequest(task, host, bot);
		if (!found) return Response.json({ error: "No such site request" }, { status: 404 });
		const { request } = found;
		if (request.status === "pending") {
			return Response.json({ error: "There is no answer to undo" }, { status: 409 });
		}
		const { answeredAt } = (body ?? {}) as Record<string, unknown>;
		if (answeredAt !== undefined && answeredAt !== request.answeredAt) {
			return Response.json(
				{ error: "A newer answer replaced the one you saw", request },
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
		const added = undone.find(({ settledBy }) => !settledBy)?.added ?? {
			hosts: [],
			sets: [],
			everySite: false,
		};
		const changed: Record<string, unknown> = {};
		// A later answer that asked for what this one added keeps it, as if it had added it.
		const keep = (asks: (asked: SitesAdded) => boolean, take: (into: SitesAdded) => void) => {
			for (const [key, other] of standing) {
				// What an answer added is kept on the request it was given to, not on those it settled.
				if (other.status !== "allowed" || other.settledBy) continue;
				if (!asks(askedBy(other.host, other.answer))) continue;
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
		// Pass restoration along to the first later restriction still standing, so its own Undo
		// can restore the grant. An answer that restricted a different grant keeps its own.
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
		const waiting = undone.filter(({ bot }) => this.#member(bot)).map(waitingAgain);
		for (const each of undone) if (!this.#member(each.bot)) changed[blockedKey(each)] = undefined;
		await this.#saveSites({
			...changed,
			hosts: hosts.filter((each) => !removedHosts.includes(each)),
			siteSets: chosen.filter((each) => !removedSets.includes(each)),
			everySite: (everySite && !everySiteOff) || (restores && !next),
			...this.#changedSites(waiting),
		});
		this.#desk.changed();
		await this.#tellBots(waiting);
		return Response.json(waitingAgain(request));
	}

	/** Has the bot whose task raised the request read the owner's pasted `text` into sites. */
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
			found.request.bot,
		).readSiteList(owner, text.trim());
		if ("refused" in read) return Response.json({ error: read.refused }, { status: 409 });
		return Response.json(read);
	}

	/**
	 * Tells the bot whose task raised each of `requests` that it changed, for every open page and
	 * its paused task, which the bot keeps as a job until the task carries on. A retry from the
	 * outbox is scheduled first, which finds it empty once the bots were told.
	 */
	async #tellBots(requests: BlockedSite[]): Promise<void> {
		// Scheduled first, so a reset before the bots answer still leaves them to be told.
		await this.#tellLater();
		await Promise.all(requests.map((each) => this.#told(each)));
	}

	/** Tells each bot what it missed: site requests, approvals, uncertain actions and tasks. Public so its schedule can fire. */
	async tellBotsAgain(): Promise<void> {
		const queued = await this.ctx.storage.list<BlockedSite>({ prefix: "tell:" });
		let missed = false;
		for (const [, approval] of this.ctx.storage.kv.list<ActionApproval>({
			prefix: "tellApproval:",
		})) {
			if (approval.action.kind === "shell")
				missed = !(await this.#toldApproval(approval)) || missed;
		}
		for (const [, answered] of this.ctx.storage.kv.list<AnsweredAction>({
			prefix: "tellUncertain:",
		})) {
			missed = !(await this.#toldUncertain(answered)) || missed;
		}
		for (const request of queued.values()) missed = !(await this.#told(request)) || missed;
		missed = !(await this.#deliver()) || missed;
		missed = !(await this.#post()) || missed;
		await this.#watch();
		// A task kept while this ran found the schedule that is ending now.
		if (missed || this.#tasks.deliveries().length > 0 || this.#threads.outgoing().length > 0) {
			await this.#tellAgainLater();
		}
	}

	/** Has the bots told again later, unless that is scheduled already. */
	async #tellLater(): Promise<void> {
		if ((await this.listSchedules("tellBotsAgain")).length === 0) await this.#tellAgainLater();
	}

	#tellAgainLater(): Promise<unknown> {
		const wait = this.env.TEST_HOOKS === "on" ? TELL_AGAIN_TEST_MS : TELL_AGAIN_MS;
		return this.schedule(new Date(Date.now() + wait), "tellBotsAgain");
	}

	/**
	 * Moves the task that waited for `changed` on and tells its bot, as the request stands now: a
	 * later change may have been told while this one waited. Takes it out of the outbox unless
	 * another change came meanwhile. Telling a bot twice changes nothing. False when the bot
	 * couldn't be reached; a workspace with no owner has no one to tell for, so its entry just goes.
	 */
	async #told(changed: BlockedSite): Promise<boolean> {
		const { kv } = this.ctx.storage;
		if (!this.#member(changed.bot)) {
			kv.delete(tellKey(changed));
			return true;
		}
		const owner = await this.ctx.storage.get<string>("owner");
		const standing = () => kv.get<BlockedSite>(blockedKey(changed)) ?? changed;
		if (standing().status !== "pending") await this.#moveTaskOn(changed);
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

	/** An undone answer whose turn hadn't carried on yet leaves its task waiting for the site again. */
	async #waitsAgain(request: BlockedSite, waits: boolean): Promise<void> {
		const { task, host, bot } = request;
		const delegated = this.#tasks.stillIn(bot, task);
		if (!waits || request.status !== "pending" || delegated?.state !== "running") return;
		// The owner may have answered again meanwhile.
		if ((await this.#siteRequest(task, host, bot))?.request.status !== "pending") return;
		this.#tasks.move(delegated.id, "waiting", { waitsFor: { kind: "site", host } });
		this.#spread();
	}

	async #forgetInstance(): Promise<void> {
		this.#ended++;
		this.deleteSchedules("lifetimeEnded");
		this.deleteSchedules("checkpointFiles");
		// A pass belongs to one instance, so it never carries over to the next.
		await this.ctx.storage.delete([
			"instancePolicy",
			"isolation",
			"checkedSiteChoiceRevision",
			"filesRestore",
		]);
		this.#forgetScreens();
	}
}
