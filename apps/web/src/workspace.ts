import { Container } from "@cloudflare/containers";
import { and, eq, notInArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";

import type { Fact, FactChange, FactEdit, MovedFact } from "./bot-rpc.ts";
import { workspaceBot } from "./db/workspace-schema.ts";
import { reclaimRestarts, type RestartFailures, restartFailed } from "./held-restart.ts";
import type { AuthEnv } from "./lib/auth.ts";
import { exactHost } from "./lib/hosts.ts";
import { exactOrigin, seal, type SealedLogin, unseal } from "./lib/saved-logins.ts";
import {
	type Cookie,
	readCookies,
	type SealedSessions,
	sealSessions,
	unsealSessions,
} from "./lib/site-sessions.ts";
import { SITE_SETS, siteSetHosts } from "./lib/site-sets.ts";
import { testStageOnly } from "./lib/test-stage.ts";
import { fileKey } from "./lib/workspace-files.ts";
import { SharedProfile } from "./shared-profile.ts";
import {
	type ActedOnScreen,
	SCREEN_KEYS,
	SCREEN_LIMITS,
	SCREEN_SIZE,
	type ScreenAction,
	type ScreenHold,
} from "./workspace-rpc.ts";
import type {
	ActionApproval,
	ActionRule,
	BlockedKind,
	BlockedSite,
	BlockedSource,
	ChiefOfStaff,
	ComputerPolicy,
	ComputerStatus,
	FilesBackup,
	FilesRestore,
	GatedAction,
	GatedOutcome,
	IsolationCheck,
	IsolationReport,
	Member,
	OpenedPage,
	OpenFaults,
	OpenedWorkspace,
	PrivateSessions,
	PrivateSessionsRefusal,
	PrivateSessionsRefused,
	PublishOutcome,
	ReadSiteList,
	ShellJob,
	SignInAsked,
	SignInRequest,
	SiteAnswer,
	SitesAdded,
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
/** The image's view-only screen: its VNC server ignores every key and pointer event sent to it. */
const VIEW_PORT = 6081;
/** The image's input screen, which only the owner reaches, and only during their take-over. */
const INPUT_PORT = 6080;
/**
 * The command runner, which runs a bot's shell command as the shell user (ADR-0015). The fence
 * keeps every local process off it, so only this object, from outside, runs one.
 */
const SHELL_PORT = 8085;
/**
 * The DevTools gate's lock, which ends every bot's DevTools session at take-over, and through
 * which this object alone reads and sets the main screen's cookies (#89).
 */
const GATE_PORT = 8082;
/** Who holds the screen, as the image records it; take-over suspends bot shells through it. */
const HOLD_PORT = 8084;
const READY_TIMEOUT_MS = 180_000;
const IDLE_SECONDS = 5 * 60;
/**
 * How often a running computer's working files are backed up when they changed (#90), which bounds
 * what an abrupt loss can take: what changed since the last one.
 */
const CHECKPOINT_SECONDS = 60;
/** The one backup of a workspace's working files, replaced whole by each newer one. */
const FILES_BACKUP = "backup.tar.gz";
/** A restore that fails is tried once more before the status reports it. */
const RESTORE_ATTEMPTS = 2;
/** As the command runner takes it. */
const MAX_PUBLISHED_PATH = 1_000;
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
	/** The running instance's view-only screen, for the owner's `upgrade`. Doesn't count as use. */
	view(upgrade: Request): Promise<Response>;
	/** The running instance's input screen, for the owner's `upgrade` during their take-over. */
	input(upgrade: Request): Promise<Response>;
	/**
	 * Records who holds the running instance's screen. For the owner it locks the DevTools gate,
	 * closing every bot's session, then suspends every bot shell process; for a bot, the reverse.
	 * Throws unless the instance confirmed both. Doesn't count as use.
	 */
	hold(hold: Pick<ScreenHold, "generation" | "holder">): Promise<void>;
	/**
	 * The cookies the running instance's main screen holds, as its browser reports them. Throws
	 * unless it answered. Doesn't count as use.
	 */
	cookies(): Promise<unknown>;
	/** Sets `cookies` in the running instance's main screen. Throws unless it confirmed. */
	setCookies(cookies: Cookie[]): Promise<void>;
	/**
	 * The running instance's working files, `/work` and the shell user's home, as a gzipped tar with
	 * their fingerprint; only the fingerprint while it is still `since`. Throws unless it answered.
	 * Doesn't count as use.
	 */
	files(since: string | null): Promise<WorkingFiles>;
	/** Unpacks `archive`, `bytes` long, over the running instance's working files. */
	restoreFiles(archive: ReadableStream<Uint8Array>, bytes: number): Promise<void>;
}

/** What the instance's working files are now, and the archive of them when they changed. */
interface WorkingFiles {
	fingerprint: string;
	archive: { body: ReadableStream<Uint8Array>; bytes: number } | null;
}

/** The backup the Workspace object keeps a record of, with the fingerprint it was taken at. */
interface KeptFiles extends FilesBackup {
	fingerprint: string;
}

/** `body` as a stream whose length is known to be `bytes`, as R2 and an upload both need. */
function sized(body: ReadableStream<Uint8Array>, bytes: number): ReadableStream<Uint8Array> {
	const { readable, writable } = new FixedLengthStream(bytes);
	// A failure reaches whoever reads it, as a short stream.
	body.pipeTo(writable).catch(() => {});
	return readable;
}

/**
 * Relays `upgraded`'s socket to a new client socket, both ways. Unlike the library's own relay,
 * no message renews the idle timer, so watching alone never holds the computer. A message from
 * the client goes on only while `admits()`; the first it refuses closes both sides, so nothing
 * sent after it reaches the screen. While it is open, `closers` holds what closes it.
 */
function relay(
	upgraded: Response,
	admits: () => boolean = () => true,
	closers?: Set<() => void>,
): Response {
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
	const closeBoth = () => {
		closers?.delete(closeBoth);
		end(server, HANDED_BACK, "The screen changed hands");
		end(upstream, 1000, "The screen changed hands");
	};
	const pipe = (from: WebSocket, to: WebSocket) => {
		// Sent in order: a frame waits for the one before it, whose bytes may still be read.
		let sending = Promise.resolve();
		from.addEventListener("message", ({ data }) => {
			// Checked as it arrives, so input sent after the screen changed hands is dropped.
			if (from === server && !admits()) {
				closeBoth();
				return;
			}
			sending = sending.then(async () => {
				try {
					to.send(data instanceof Blob ? await data.arrayBuffer() : data);
				} catch {
					end(from, 1011, "The other side closed");
				}
			});
		});
		from.addEventListener("close", ({ code, reason }) => {
			closers?.delete(closeBoth);
			// 1005 and 1006 can't be sent in a close frame.
			end(to, code === 1005 || code === 1006 ? 1000 : code, reason);
		});
		from.addEventListener("error", () => end(to, 1011, "The other side failed"));
	};
	pipe(upstream, server);
	pipe(server, upstream);
	closers?.add(closeBoth);
	return new Response(null, { status: 101, webSocket: client });
}

/** The close code an owner's input socket gets once the screen changed hands. */
const HANDED_BACK = 4001;

/** The screen before any take-over: the bots hold it under the first generation. */
const BOTS_HOLD: ScreenHold = { generation: 0, holder: "bot", ready: true };

/** The take-over whose input socket opened; at most one does. `restarted` once its instance ended. */
interface ScreenInput {
	generation: number;
	restarted?: true;
}

/** A bot turn whose screen action the owner's take-over refused, waiting for the hand-back. */
interface ScreenWait {
	bot: string;
	task: string;
}

/** One host the filter refused, as it reports it: numbered within its start, latest first seen. */
interface Refusal {
	seq: number;
	host: string;
	kind: BlockedKind;
	at: string;
	screen: BlockedSource;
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
		const { seq, host, kind, at, screen } = each as Record<string, unknown>;
		if (typeof seq !== "number" || typeof host !== "string" || !isKind(kind)) return null;
		if (typeof at !== "string") return null;
		// A filter that names no source predates sources: its refusals came from Chrome.
		const source =
			screen === "load" || screen === "shell" || typeof screen === "number" ? screen : 0;
		refusals.push({ seq, host, kind, at, screen: source });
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

const STOPPED: PrivateSessions = {
	available: false,
	reason: "stopped",
	detail: "The computer is stopped. Start it to check its isolation.",
};

const EVERY_SITE_DETAIL =
	"Every site is allowed, so any page the computer opens can act on your signed-in accounts.";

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
	const failed = (reason: PrivateSessionsRefusal, detail: string): IsolationCheck => ({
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

/** Thrown by the private-session gate; its `refusal` says why. */
export class PrivateSessionsUnavailable extends Error {
	constructor(readonly refusal: PrivateSessionsRefused) {
		super(refusal.detail);
	}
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
	/** Every login it filled, in order, which `/fills` answers. */
	#fills: unknown[] = [];
	/** The page its screen shows, which a fill checks its origin against. */
	page = "about:blank";
	/** How many more shell commands it refuses without taking, as the image does a stale one. */
	refusesActions = 0;
	/** What its users' probes find when run again: unset, what its report says they found. */
	probes: unknown = undefined;
	/** Every job its runner started, each exited at once, saying what it ran. */
	#jobs = new Map<string, ShellJob>();
	/** Its browser's cookies, which its disk loses at each start, as the real one's does. */
	#cookies: Cookie[] = [];
	#releasePolicyAck: (() => void) | undefined;
	constructor(
		public report: IsolationReport,
		public unreachable = 0,
		public ignoresPolicy = false,
		public blocks: (Pick<Refusal, "host" | "kind"> & { screen?: BlockedSource })[] = [],
	) {}
	async start({ hosts, everySite }: ComputerPolicy): Promise<void> {
		this.running = true;
		this.#started = crypto.randomUUID();
		this.#refusals = [];
		this.#reachedHosts = [];
		this.#seq = 0;
		this.#sites = { hosts, everySite };
		this.#cookies = [];
		this.workingFiles = "";
	}
	async destroy(): Promise<void> {
		this.running = false;
		this.#releasePolicyAck?.();
	}
	async control(path: string, init?: RequestInit): Promise<Response> {
		this.#reach();
		if (path === "/loads") return Response.json(this.#loads);
		if (path === "/shells") return Response.json(this.#shells);
		if (path === "/fills") return Response.json(this.#fills);
		if (path.startsWith("/page")) {
			const origin = new URL(path, "http://instance").searchParams.get("origin");
			if (origin && new URL(this.page).origin !== origin) {
				return Response.json({ error: "No tab is on that origin" }, { status: 404 });
			}
			return Response.json({ url: this.page, title: "" });
		}
		if (path === "/fill" && typeof init?.body === "string") {
			const sent: unknown = JSON.parse(init.body);
			const { origin, username, password } = (sent ?? {}) as Record<string, unknown>;
			// The real image checks the origin in the page itself, in the same step that fills it.
			if (new URL(this.page).origin !== origin) {
				return Response.json({ error: "The page is on another origin" }, { status: 409 });
			}
			this.#fills.push({ origin, username, password });
			return Response.json({ filled: ["password"] });
		}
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
		if (path !== "/isolation" || this.report === null) return new Response(null, { status: 404 });
		return new Response(this.report.body, { status: this.report.status });
	}
	async shell(path: string, init?: RequestInit): Promise<Response> {
		if (path === "/probe") {
			if (this.probes !== undefined) return Response.json(this.probes);
			const report: unknown = JSON.parse(this.report?.body ?? "null");
			return Response.json((report as { bypass?: unknown } | null)?.bypass ?? {});
		}
		this.#reach();
		if (path === "/jobs" && init?.method === "POST" && typeof init.body === "string") {
			if (this.refusesActions > 0) {
				this.refusesActions--;
				return Response.json(
					{ error: "Sent under another generation", held: true },
					{ status: 409 },
				);
			}
			const sent: unknown = JSON.parse(init.body);
			const command = String((sent as { command?: unknown } | null)?.command);
			this.#shells.push(command);
			// As the filter would see the command reach each https host it names, or refuse one
			// scripted as blocked, from the block's source.
			const at = new Date().toISOString();
			for (const [, host = ""] of command.matchAll(/https:\/\/([a-z0-9.-]+)/g)) {
				const block = this.blocks.find((each) => each.host === host);
				if (block) {
					const { screen = "shell", ...refused } = block;
					this.#refusals.push({ ...refused, screen, seq: ++this.#seq, at });
				} else this.#reachedHosts.push({ seq: ++this.#seq, host });
			}
			const job: ShellJob = {
				job: crypto.randomUUID().replaceAll("-", ""),
				state: "exited",
				exit: 0,
				output: `ran: ${String((sent as { command?: unknown } | null)?.command)}\n`,
				truncated: false,
			};
			this.#jobs.set(job.job, job);
			return Response.json(job, { status: 201 });
		}
		const job = this.#jobs.get(/^\/jobs\/([0-9a-f]{32})/.exec(path)?.[1] ?? "");
		return job ? Response.json(job) : Response.json({ error: "No such job" }, { status: 404 });
	}
	async view(_upgrade: Request): Promise<Response> {
		return Response.json({ error: "The synthetic computer has no screen" }, { status: 501 });
	}
	async input(upgrade: Request): Promise<Response> {
		return this.view(upgrade);
	}
	async hold(): Promise<void> {
		this.#reach();
	}
	// `unreachable` drops only the control and shell ports' asks; cookies go through the gate's.
	async cookies(): Promise<unknown> {
		return this.#cookies;
	}
	/** Its working files as one text, which its disk loses at each start; tests of bytes run the image. */
	workingFiles = "";
	/** How many more restores of its working files fail. */
	failsRestores = 0;
	async files(since: string | null): Promise<WorkingFiles> {
		const fingerprint = `synthetic:${this.workingFiles}`;
		if (since === fingerprint) return { fingerprint, archive: null };
		const archive = new TextEncoder().encode(this.workingFiles);
		return { fingerprint, archive: { body: new Blob([archive]).stream(), bytes: archive.length } };
	}
	async restoreFiles(archive: ReadableStream<Uint8Array>): Promise<void> {
		const restored = await new Response(archive).text();
		if (this.failsRestores > 0) {
			this.failsRestores--;
			throw new Error("The synthetic instance refused the restore");
		}
		this.workingFiles = restored;
	}
	async setCookies(cookies: Cookie[]): Promise<void> {
		// A cookie set again replaces the one of its name, domain and path, as a browser's does.
		const key = ({ name, domain, path }: Cookie) => `${name};${domain};${path ?? "/"}`;
		const set = new Set(cookies.map(key));
		this.#cookies = [...this.#cookies.filter((each) => !set.has(key(each))), ...cookies];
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
			const page = typeof action.url === "string" ? pageToLoad(action.url) : null;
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
		const order = request.added?.restrictionRevision ?? 0;
		// If two legacy answers have unknown order, leave the remaining restriction in effect.
		if (order < revision || (next && order >= next.revision)) continue;
		next = { key, request, revision: order };
	}
	return next;
}

/** Where the outbox keeps a site-request change its bot hasn't been told yet. */
const tellKey = ({ task, host }: Pick<BlockedSite, "task" | "host">) => `tell:${task}:${host}`;

/** How long a bot that couldn't be told about its site request waits to be told again. */
const TELL_AGAIN_MS = 30_000;

/** The same wait on the test stage, so a test sees the bot told again. */
const TELL_AGAIN_TEST_MS = 2_000;

/** How long an approval stands unused once given. */
const APPROVAL_MS = 15 * 60_000;
/** The longest shell command a bot may ask to run. */
const MAX_COMMAND = 2_000;
/** The longest username or password a saved login holds. */
const MAX_LOGIN_FIELD = 500;
const APPROVAL = /^\/approvals\/(approval-[a-f0-9-]+)$/;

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
	if (action.kind === "fill-login") {
		const origin = exactOrigin(action.origin);
		return origin ? { kind: "fill-login", origin } : "fill-login takes one exact https origin";
	}
	return "No such action: send shell or fill-login";
}

/** Names `action` in `bot`'s turn `task` exactly, so any change to it names another. */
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
const LOGIN = /^\/logins\/([^/]+)$/;
/** Ships with every workspace, so a saved-login fill asks until the owner removes it (ADR-0015). */
const FILLS_ASK: ActionRule = {
	id: "rule-fills-ask-first",
	effect: "ask",
	kind: "fill-login",
	pattern: "*",
	createdAt: "1970-01-01T00:00:00.000Z",
};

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
	const text = action.kind === "shell" ? action.command : action.origin;
	const matching = rules.filter((rule) => rule.kind === action.kind && matches(rule.pattern, text));
	for (const effect of ["deny", "ask", "allow"] as const) {
		const rule = matching.find((each) => each.effect === effect);
		if (rule) return rule;
	}
	return undefined;
}

/** `sent` as a rule for the owner to keep, or why not. */
function parseRule(sent: unknown): Omit<ActionRule, "id" | "createdAt"> | string {
	const { effect, kind, pattern } = (sent ?? {}) as Record<string, unknown>;
	if (effect !== "ask" && effect !== "allow" && effect !== "deny") {
		return "effect takes ask, allow or deny";
	}
	if (kind !== "shell" && kind !== "fill-login") return "kind takes shell or fill-login";
	if (typeof pattern !== "string" || pattern.trim() === "" || pattern.length > MAX_COMMAND) {
		return `pattern takes up to ${MAX_COMMAND} characters`;
	}
	if (kind === "fill-login" && pattern !== "*" && exactOrigin(pattern) !== pattern) {
		return "A fill rule takes one exact https origin, or *";
	}
	return { effect, kind, pattern };
}

/** A shell job as this object keeps it: whose, and where the filter's shell record stood. */
interface KeptJob {
	bot: string;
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
	if (typeof job !== "string" || typeof state !== "string" || !states.includes(state)) return null;
	if (typeof output !== "string" || (exit !== null && typeof exit !== "number")) return null;
	return {
		job,
		state: state as ShellJob["state"],
		exit,
		output,
		truncated: truncated === true,
	};
}

const SIGN_IN = /^\/sign-ins\/([a-z0-9-]+)$/;
const SITE_REQUEST = /^\/site-requests\/([a-z0-9-]+)\/([a-z0-9.-]+)(\/undo|\/read-list)?$/;

/**
 * One per workspace, owning who may open it, its bot membership (the permanent Chief of Staff
 * so far), the shared profile every bot follows and its shared computer.
 */
export class Workspace extends Container<AuthEnv> implements WorkspaceRpc {
	readonly #container: Instance;
	/** Test stage only: replaces the container once a test supplies an isolation report. */
	#synthetic: SyntheticInstance | undefined;
	/** Test stage only: how many more times telling a bot about its site request fails. */
	#tellFails = 0;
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
	/** Counts the owner's stops, so a restart they stopped midway isn't tried again. */
	#stops = 0;
	/** Page loads for bots run one at a time. */
	#browsing: Promise<unknown> = Promise.resolve();
	/** Actions on the screen run one at a time. */
	#acting: Promise<unknown> = Promise.resolve();
	/** What the owner asked every bot to follow, kept by Ditto (ADR-0006). */
	readonly #profile: SharedProfile;
	/** Shared facts on their way back to the bot that passed them on. */
	readonly #unsharing = new Set<string>();
	/** Take-overs and hand-backs run one at a time. */
	#holding: Promise<unknown> = Promise.resolve();
	/** Closes each of the owner's open input sockets. */
	readonly #inputs = new Set<() => void>();
	/** The generation being handed back: its input is refused while the instance takes the change. */
	#handingBack: number | undefined;
	/** The owner's site sessions are saved and restored one at a time. */
	#sessions: Promise<unknown> = Promise.resolve();
	/** The working files are backed up and restored one at a time. */
	#files: Promise<unknown> = Promise.resolve();

	constructor(ctx: DurableObjectState<{}>, env: AuthEnv) {
		super(ctx, env);
		this.#profile = new SharedProfile(ctx.storage.sql);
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
			this.renewActivityTimeout();
			try {
				return await container().getTcpPort(port).fetch(`http://instance${path}`, init);
			} finally {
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
			view: async (upgrade) =>
				relay(await container().getTcpPort(VIEW_PORT).fetch("http://instance/websockify", upgrade)),
			input: (upgrade) =>
				container().getTcpPort(INPUT_PORT).fetch("http://instance/websockify", upgrade),
			hold: async ({ generation, holder }) => {
				const lock = () =>
					container()
						.getTcpPort(GATE_PORT)
						.fetch(`http://instance/${holder === "owner" ? "lock" : "unlock"}`, { method: "POST" });
				const record = () =>
					container()
						.getTcpPort(HOLD_PORT)
						.fetch("http://instance/hold", {
							method: "PUT",
							headers: { "content-type": "application/json" },
							body: JSON.stringify({ generation, holder }),
						});
				// The owner's take-over closes the bots' DevTools first; the hand-back opens it last.
				for (const step of holder === "owner" ? [lock, record] : [record, lock]) {
					const answer = await step();
					if (!answer.ok) throw new Error(`The screen's hold answered ${answer.status}`);
				}
			},
			cookies: async () => {
				const answer = await container().getTcpPort(GATE_PORT).fetch("http://instance/cookies");
				if (!answer.ok) throw new Error(`The browser's cookies answered ${answer.status}`);
				const reported: unknown = await answer.json();
				return reported;
			},
			setCookies: async (cookies) => {
				const answer = await container()
					.getTcpPort(GATE_PORT)
					.fetch("http://instance/cookies", {
						method: "PUT",
						headers: { "content-type": "application/json" },
						body: JSON.stringify(cookies),
					});
				if (!answer.ok) {
					const why = await answer.text().catch(() => "");
					throw new Error(`Setting the browser's cookies answered ${answer.status}: ${why}`);
				}
			},
			// The command runner's port, which the fence keeps every local process off.
			files: async (since) => {
				const asked = since ? `?since=${encodeURIComponent(since)}` : "";
				const answer = await container()
					.getTcpPort(SHELL_PORT)
					.fetch(`http://instance/home${asked}`);
				const fingerprint = answer.headers.get("x-fingerprint");
				const bytes = Number(answer.headers.get("content-length"));
				if (answer.status === 304 && fingerprint) return { fingerprint, archive: null };
				if (answer.status !== 200 || !fingerprint || !answer.body || !Number.isSafeInteger(bytes)) {
					const why = await answer.text().catch(() => "");
					throw new Error(`The working files answered ${answer.status}: ${why}`);
				}
				return { fingerprint, archive: { body: answer.body, bytes } };
			},
			restoreFiles: async (archive, bytes) => {
				const answer = await container()
					.getTcpPort(SHELL_PORT)
					.fetch("http://instance/home", {
						method: "PUT",
						headers: { "content-type": "application/gzip" },
						body: sized(archive, bytes),
					});
				if (!answer.ok) {
					const why = await answer.text().catch(() => "");
					throw new Error(`Restoring the working files answered ${answer.status}: ${why}`);
				}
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

		return {
			workspaceId,
			chiefOfStaff,
			computer: (await this.#status()).computer,
		};
	}

	async members(): Promise<Member[]> {
		const chiefOfStaff = await this.ctx.storage.get<ChiefOfStaff>("chiefOfStaff");
		const specialists = (await this.ctx.storage.get<Member[]>("specialists")) ?? [];
		return chiefOfStaff ? [chiefOfStaff, ...specialists] : specialists;
	}

	async addSpecialist(member: Member): Promise<void> {
		testStageOnly(this.env, "Specialists can't be created yet");
		const specialists = (await this.ctx.storage.get<Member[]>("specialists")) ?? [];
		await this.ctx.storage.put("specialists", [...specialists, member]);
		await this.reconcileBotList();
	}

	/**
	 * Rebuilds the workspace's D1 bot list from membership in one batch: removes rows with no
	 * matching member and upserts each member by its stable key, so a replay changes nothing.
	 */
	async reconcileBotList(): Promise<void> {
		const workspaceId = await this.ctx.storage.get<string>("workspaceId");
		if (workspaceId === undefined) return;
		const members = await this.members();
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
	}

	sharedProfile(): Fact[] {
		return this.#profile.facts();
	}

	sharedPreferences(): string[] {
		return this.#profile.memory.current();
	}

	async share(
		bot: string,
		fact: MovedFact,
		turnId: string,
		origin: string,
	): Promise<{ shared: string } | { refused: string }> {
		const member = (await this.members()).find((each) => each.id === bot);
		if (!member) return { refused: "This bot is not a member of the workspace." };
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
			if (!(await this.members()).some((member) => member.id === by.id)) {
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
		if (!(await this.members()).some((member) => member.id === bot)) {
			return { refused: "not-a-member" };
		}
		// One load at a time, so each refusal belongs to the task whose load it happened in.
		const opened = this.#browsing.then(() => this.#openPage(bot, task, page));
		this.#browsing = opened.catch(() => {});
		return opened;
	}

	async act(bot: string, task: string, sent: unknown): Promise<ActedOnScreen> {
		const action = parseScreenAction(sent);
		if (typeof action === "string") return { refused: "not-an-action", detail: action };
		if (!(await this.members()).some((member) => member.id === bot)) {
			return { refused: "not-a-member" };
		}
		// The generation it was sent under: if the screen changes hands before it runs, it never does.
		const sentUnder = this.#hold().generation;
		// One screen, so one action at a time; each reaches the instance after the last ended.
		const acted = this.#acting.then(async (): Promise<ActedOnScreen> => {
			const hold = this.#hold();
			if (hold.holder === "owner") {
				// Read and written with no wait between, so a hand-back finds it and tells the bot.
				this.ctx.storage.kv.put<ScreenWait>(`screenWait:${task}`, { bot, task });
				return { refused: "taken-over" };
			}
			// Handed back since it was sent: the screen may show another page now.
			if (hold.generation !== sentUnder) return { refused: "read-first" };
			const read = this.ctx.storage.kv.get<Record<string, number>>("screenRead") ?? {};
			if (hold.generation > 0 && action.kind !== "read" && read[bot] !== hold.generation) {
				return { refused: "read-first" };
			}
			if (!this.#instance.running) return { refused: "stopped" };
			// Through the control port, so the action renews the idle timer: work holds the computer.
			const response = await this.#instance.control("/act", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ ...action, generation: hold.generation }),
			});
			const answer: unknown = await response.json().catch(() => null);
			if (response.status === 409 && (answer as { held?: unknown } | null)?.held !== true) {
				return { refused: "stopped" };
			}
			const reported = readActed(answer);
			if (reported) {
				if (action.kind === "read") {
					const current = this.ctx.storage.kv.get<Record<string, number>>("screenRead") ?? {};
					this.ctx.storage.kv.put("screenRead", { ...current, [bot]: hold.generation });
				}
				return reported;
			}
			// The instance's own hold refused it, though this object's didn't: they disagree, which
			// the next start or hand-back settles.
			const why = (answer as { error?: unknown } | null)?.error;
			throw new Error(typeof why === "string" ? why : `The screen answered ${response.status}`);
		});
		this.#acting = acted.catch(() => {});
		return acted;
	}

	async askToSignIn(bot: string, task: string, origin: unknown): Promise<SignInAsked> {
		const exact = exactOrigin(origin);
		if (exact === null) return { refused: "not-an-origin" };
		if (!(await this.members()).some((member) => member.id === bot)) {
			return { refused: "not-a-member" };
		}
		if (!this.#instance.running) return { refused: "stopped" };
		// A sign-in on a computer that can't hold private sessions would be neither safe nor kept.
		const sessions = this.#privateSessions();
		if (!sessions.available) {
			const { reason, detail } = sessions;
			return { refused: "private-sessions-unavailable", reason, detail };
		}
		const request: SignInRequest = {
			bot,
			task,
			origin: exact,
			status: "pending",
			askedAt: new Date().toISOString(),
		};
		// The owner's next hand-back tells the bot, whether they hold the screen now or take it later.
		const { kv } = this.ctx.storage;
		this.ctx.storage.transactionSync(() => {
			kv.put<ScreenWait>(`screenWait:${task}`, { bot, task });
			kv.put(`signIn:${task}`, request);
		});
		return { waiting: true, request };
	}

	signInsOf(bot: string): SignInRequest[] {
		return [...this.ctx.storage.kv.list<SignInRequest>({ prefix: "signIn:" })]
			.map(([, request]) => request)
			.filter((request) => request.bot === bot);
	}

	/**
	 * The owner's Not now on turn `task`'s sign-in request: the task no longer waits for a
	 * hand-back, and its bot carries it on without the sign-in. Only a pending request takes it.
	 */
	async #declineSignIn(task: string, body: unknown): Promise<Response> {
		if ((body as { decision?: unknown } | null)?.decision !== "decline") {
			return Response.json({ error: "Send { decision: decline }" }, { status: 400 });
		}
		const { kv } = this.ctx.storage;
		const kept = kv.get<SignInRequest>(`signIn:${task}`);
		if (!kept) return Response.json({ error: "No such request" }, { status: 404 });
		if (kept.status !== "pending") {
			return Response.json({ error: `This request is ${kept.status}` }, { status: 409 });
		}
		const declined: SignInRequest = { ...kept, status: "declined" };
		this.ctx.storage.transactionSync(() => {
			kv.put(`signIn:${task}`, declined);
			kv.delete(`screenWait:${task}`);
			// Told from the outbox, so the answer outlives a reset.
			kv.put(`tellSignIn:${task}`, declined);
		});
		if ((await this.listSchedules("tellBotsAgain")).length === 0) await this.#tellAgainLater();
		await this.#toldSignIn(declined);
		return Response.json(declined);
	}

	/** Tells `request`'s bot it changed. False when the bot couldn't be reached. */
	async #toldSignIn(request: SignInRequest): Promise<boolean> {
		const owner = await this.ctx.storage.get<string>("owner");
		if (owner) {
			try {
				await this.env.BOT.getByName(request.bot).signInAnswered(owner, request);
			} catch (error) {
				console.error("The bot wasn't told its sign-in request changed:", error);
				return false;
			}
		}
		const queued = this.ctx.storage.kv.get<SignInRequest>(`tellSignIn:${request.task}`);
		if (queued?.status === request.status) this.ctx.storage.kv.delete(`tellSignIn:${request.task}`);
		return true;
	}

	async gated(
		bot: string,
		task: string,
		sent: unknown,
		verdict?: Verdict | "unreviewed",
	): Promise<GatedOutcome> {
		const action = parseGatedAction(sent);
		if (typeof action === "string") return { refused: "not-an-action", detail: action };
		if (!(await this.members()).some((member) => member.id === bot)) {
			return { refused: "not-a-member" };
		}
		const digest = await digestOf(bot, task, action);
		// One at a time, so one approval runs one action; and in line with screen actions, so a
		// take-over waits for a command under way to reach the computer before it suspends every
		// shell.
		const ran = this.#acting.then(async (): Promise<GatedOutcome> => {
			// What can't run here asks the owner nothing.
			const unrunnable = action.kind === "fill-login" ? this.#unfillable(action.origin) : null;
			if (unrunnable) return unrunnable;
			// ADR-0015's order: Never allow, then the owner's own answer, then Ask first, Allow and
			// the reviewer.
			const rule = ruleFor(this.#rules(), action);
			if (rule?.effect === "deny") return { refused: "denied", rule };
			const latest = this.#approvalOf(bot, task, digest);
			if (latest?.status === "declined" || latest?.status === "expired") {
				return { refused: latest.status, approval: latest };
			}
			if (latest?.status === "pending") return { refused: "awaiting-approval", approval: latest };
			if (latest?.status === "approved") return await this.#run(bot, action, { approval: latest });
			// Once the owner denied something in this task, they decide the rest of it themselves,
			// so a reworded try neither meets the reviewer nor an Allow rule.
			const denied = this.#approvals().some(
				(each) => each.bot === bot && each.task === task && each.status === "declined",
			);
			if (!denied && rule?.effect === "allow") return await this.#run(bot, action, { rule });
			if (!denied && !rule && verdict === "allow") return await this.#run(bot, action, {});
			if (!denied && !rule && verdict === "unreviewed") return { refused: "needs-review" };
			const now = Date.now();
			const asked: ActionApproval = {
				id: `approval-${crypto.randomUUID()}`,
				bot,
				task,
				action,
				digest,
				status: "pending",
				askedAt: new Date(now).toISOString(),
			};
			this.ctx.storage.kv.put(`approval:${asked.id}`, asked);
			return { refused: "needs-approval", approval: asked };
		});
		this.#acting = ran.catch(() => {});
		return ran;
	}

	/**
	 * Sends `action` to the computer for `bot`, let through by the owner's `approval`, which it
	 * spends, by their `rule`, or by neither, when the reviewer let it through. Refused before it
	 * reaches the computer, it keeps its approval.
	 */
	async #run(
		bot: string,
		action: GatedAction,
		by: { approval?: ActionApproval; rule?: ActionRule },
	): Promise<GatedOutcome> {
		// A start in flight restores the working files first.
		await this.#starting?.catch(() => {});
		if (!this.#instance.running) return { refused: "stopped" };
		const hold = this.#hold();
		if (hold.holder === "owner") return { refused: "taken-over" };
		if (action.kind === "fill-login") {
			const sent = await this.#fillRequest(action.origin, hold.generation);
			if ("refused" in sent) return sent;
			return await this.#send(by, () =>
				this.#instance.control(sent.path, {
					method: "POST",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(sent.body),
				}),
			);
		}
		// Where the filter's record of shell traffic stood before the job could make any.
		const cursor = await this.#shellCursor();
		const outcome = await this.#send(by, () =>
			this.#instance.shell("/jobs", {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({ command: action.command, bot, generation: hold.generation }),
			}),
		);
		// Only the bot that started a job reads it.
		const job = "ran" in outcome ? (outcome.ran.answer as { job?: unknown } | null)?.job : null;
		if (typeof job === "string") this.ctx.storage.kv.put<KeptJob>(`job:${job}`, { bot, cursor });
		return outcome;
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
	 * The hosts the filter refused since `cursor`: any request from a shell command, and a page
	 * load in the shared Chrome, where agent-browser's tabs are. Empty when the filter can't say.
	 */
	async #blockedSince(cursor: KeptJob["cursor"]): Promise<string[]> {
		if (!cursor) return [];
		const response = await this.#instance.blocked(cursor.started, cursor.after).catch(() => null);
		const refusals = readRefusals(await response?.json().catch(() => null));
		if (!response?.ok || !refusals) return [];
		const hosts = refusals.blocked
			.filter(
				({ screen, kind }) => screen === "shell" || (screen !== "load" && kind === "navigation"),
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

	/**
	 * Sends an action through `send`. An approval is spent before it goes, so one that may have
	 * reached the computer never runs again, even if this object stops before the answer; it is
	 * given back only when the computer refused it without acting (a 4xx), as the image does for
	 * another page's origin or a stale generation.
	 */
	async #send(
		{ approval, rule }: { approval?: ActionApproval; rule?: ActionRule },
		send: () => Promise<Response>,
	): Promise<GatedOutcome> {
		const { kv } = this.ctx.storage;
		let used: ActionApproval | undefined;
		if (approval) {
			// Checked again here: a fill waited for the page and the login since it was read.
			const now = asOfNow(approval);
			if (now.status === "expired") return { refused: "expired", approval: now };
			used = { ...approval, status: "used", usedAt: new Date().toISOString() };
			kv.put(`approval:${used.id}`, used);
		}
		const response = await send();
		const answer: unknown = await response.json().catch(() => null);
		if (response.status >= 400 && response.status < 500) {
			if (approval) kv.put(`approval:${approval.id}`, approval);
			const why = (answer as { error?: unknown } | null)?.error;
			return {
				refused: "computer-refused",
				status: response.status,
				...(approval ? { approval } : {}),
				...(typeof why === "string" ? { detail: why } : {}),
			};
		}
		return {
			ran: { status: response.status, answer },
			by: used ? "approval" : rule ? "rule" : "review",
			...(used ? { approval: used } : {}),
			...(rule && !used ? { rule } : {}),
		};
	}

	async job(bot: string, job: string, wait = 0): Promise<ShellJob | null> {
		if (!/^[0-9a-f]{32}$/.test(job)) return null;
		const kept = this.ctx.storage.kv.get<KeptJob>(`job:${job}`);
		if (kept?.bot !== bot) return null;
		const seconds = Math.min(Math.max(wait, 0), 60);
		const response = await this.#instance.shell(`/jobs/${job}?wait=${seconds}`);
		if (!response.ok) return null;
		const read = readJob(await response.json().catch(() => null));
		if (!read) return null;
		// Once it ended, what it reached stays as it was then.
		const reached =
			kept.reached !== undefined ? kept.reached : await this.#reachedSince(kept.cursor);
		const blocked = kept.blocked ?? (await this.#blockedSince(kept.cursor));
		if (read.state !== "running" && kept.reached === undefined) {
			this.ctx.storage.kv.put<KeptJob>(`job:${job}`, { ...kept, reached, blocked });
		}
		return { ...read, reached, blocked };
	}

	async publish(bot: string, task: string, path: unknown): Promise<PublishOutcome> {
		if (typeof path !== "string" || path.length === 0 || path.length > MAX_PUBLISHED_PATH) {
			return { refused: "not-a-file", detail: "Send the file's path on the computer." };
		}
		if (!(await this.members()).some((member) => member.id === bot)) {
			return { refused: "not-a-member" };
		}
		// A start in flight restores the working files first.
		await this.#starting?.catch(() => {});
		if (!this.#instance.running) return { refused: "stopped" };
		const workspaceId = await this.#workspaceId();
		const name = path.split("/").at(-1) ?? "";
		// Each publication has a key of its own, so publishing again never changes a link given out.
		const id = crypto.randomUUID();
		const key = fileKey(workspaceId, "published", `${id}/${name}`);
		if (key === null) {
			return { refused: "not-a-file", detail: `${path} names no file that can be published.` };
		}
		const read = await this.#instance.shell(
			`/files/${encodeURIComponent(bot)}?path=${encodeURIComponent(path)}`,
		);
		const bytes = Number(read.headers.get("content-length"));
		if (read.status !== 200 || !read.body || !Number.isSafeInteger(bytes)) {
			const why = await read.text().catch(() => "");
			if (read.status === 404) {
				return { refused: "not-a-file", detail: `There is no file you can read at ${path}.` };
			}
			return { refused: read.status === 413 ? "too-large" : "computer-refused", detail: why };
		}
		const publishedAt = new Date().toISOString();
		try {
			if (this.#uploadFails > 0 && this.env.TEST_HOOKS === "on") {
				this.#uploadFails--;
				throw new Error("The test stage failed the upload");
			}
			// R2 stores the object whole or not at all, and only a stored one is acknowledged.
			await this.env.FILES.put(key, sized(read.body, bytes), {
				httpMetadata: { contentType: contentTypeOf(name) },
				customMetadata: { bot, task, path, publishedAt },
			});
		} catch (error) {
			await read.body.cancel().catch(() => {});
			const why = error instanceof Error ? error.message : String(error);
			console.error(`Publishing ${path} failed:`, error);
			return { refused: "upload-failed", detail: why };
		}
		const link = `/api/workspaces/${workspaceId}/files/published/${id}/${encodeURIComponent(name)}`;
		return { published: { name, bytes, link, publishedAt } };
	}

	/** Why the owner's login for `origin` can't be filled at all, or null. */
	#unfillable(origin: string): GatedOutcome | null {
		if (!this.ctx.storage.kv.get<SealedLogin>(`login:${origin}`)) {
			return { refused: "no-login", detail: `You saved no login for ${origin}.` };
		}
		const { hosts, everySite } = this.#enforced();
		if (!everySite && !hosts.includes(new URL(origin).hostname)) {
			return { refused: "not-approved-site", detail: `${origin} is not an approved site.` };
		}
		return null;
	}

	/**
	 * What fills the owner's login for `origin` into the screen under `generation`, once it passes
	 * the private-session gate and the screen shows that origin; or why not. The image checks the
	 * origin again in the page as it fills, so a navigation between the two fills nothing.
	 */
	async #fillRequest(
		origin: string,
		generation: number,
	): Promise<{ path: string; body: object } | Extract<GatedOutcome, { refused: unknown }>> {
		const sessions = this.#privateSessions();
		if (!sessions.available) {
			const { reason, detail } = sessions;
			return { refused: "private-sessions-unavailable", reason, detail };
		}
		// The one tab on the origin, whichever bot's it is.
		const asked = `/page?${new URLSearchParams({ origin }).toString()}`;
		const found = await this.#instance.control(asked);
		const shown: unknown = await found.json().catch(() => null);
		const url = (shown as { url?: unknown } | null)?.url;
		if (
			!found.ok ||
			typeof url !== "string" ||
			!URL.canParse(url) ||
			new URL(url).origin !== origin
		) {
			const why = (shown as { error?: unknown } | null)?.error;
			const detail = typeof why === "string" ? why : `No tab is on ${origin}.`;
			return { refused: "wrong-page", detail };
		}
		// #unfillable found it in this same turn of the queue, and nothing removes a login.
		const kept = this.ctx.storage.kv.get<SealedLogin>(`login:${origin}`);
		if (!kept) throw new Error(`The saved login for ${origin} went missing`);
		const login = await unseal(this.#loginSecret(), await this.#workspaceId(), kept);
		return { path: "/fill", body: { origin, ...login, generation } };
	}

	/** The deployment's secret that every saved login is sealed under. */
	#loginSecret(): string {
		const secret: unknown = this.env.LOGIN_ENCRYPTION_KEY;
		if (typeof secret !== "string" || secret.length === 0) {
			throw new Error("LOGIN_ENCRYPTION_KEY must be set to keep saved logins");
		}
		return secret;
	}

	/** The deployment's secret that the owner's site sessions are sealed under, apart from logins. */
	#cookieSecret(): string {
		const secret: unknown = this.env.COOKIE_ENCRYPTION_KEY;
		if (typeof secret !== "string" || secret.length === 0) {
			throw new Error("COOKIE_ENCRYPTION_KEY must be set to keep site sessions");
		}
		return secret;
	}

	async #workspaceId(): Promise<string> {
		const workspaceId = await this.ctx.storage.get<string>("workspaceId");
		if (workspaceId === undefined) throw new Error("The workspace was never opened");
		return workspaceId;
	}

	/** The origins the owner saved a login for; never the login itself. */
	#logins(): { origin: string; savedAt: string }[] {
		return [...this.ctx.storage.kv.list<SealedLogin>({ prefix: "login:" })].map(
			([, { origin, savedAt }]) => ({ origin, savedAt }),
		);
	}

	/** Seals and keeps the owner's login for one exact origin, replacing any saved before. */
	async #saveLogin(body: unknown): Promise<Response> {
		const { origin, username, password } = (body ?? {}) as Record<string, unknown>;
		const exact = exactOrigin(origin);
		const fits = (value: unknown): value is string =>
			typeof value === "string" && value.length <= MAX_LOGIN_FIELD && !/\p{Cc}/u.test(value);
		if (exact === null || !fits(username) || !fits(password) || password.length === 0) {
			return Response.json(
				{ error: "Send { origin: https://host, username, password }" },
				{ status: 400 },
			);
		}
		const sealed = await seal(this.#loginSecret(), await this.#workspaceId(), exact, {
			username,
			password,
		});
		this.ctx.storage.kv.put(`login:${exact}`, sealed);
		return Response.json({ origin: exact, savedAt: sealed.savedAt });
	}

	/** Every approval request, oldest first, as each stands now. */
	#approvals(): ActionApproval[] {
		const all = [...this.ctx.storage.kv.list<ActionApproval>({ prefix: "approval:" })].map(
			([, each]) => each,
		);
		return all.map(asOfNow).sort((a, b) => a.askedAt.localeCompare(b.askedAt));
	}

	approvalsOf(bot: string): ActionApproval[] {
		return this.#approvals().filter((each) => each.bot === bot);
	}

	/** The owner's rules, oldest first, with the built-in one until the owner removes it. */
	#rules(): ActionRule[] {
		const { kv } = this.ctx.storage;
		if (!kv.get("rulesSeeded")) {
			kv.put(`rule:${FILLS_ASK.id}`, FILLS_ASK);
			kv.put("rulesSeeded", true);
		}
		return [...kv.list<ActionRule>({ prefix: "rule:" })]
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

	/** The latest request for the action `digest` names in `bot`'s turn `task`, if any. */
	#approvalOf(bot: string, task: string, digest: string): ActionApproval | undefined {
		return this.#approvals()
			.filter((each) => each.bot === bot && each.task === task && each.digest === digest)
			.at(-1);
	}

	/**
	 * The owner's decision on approval request `id`, for the version `digest` they were shown
	 * (ADR-0009). Only a pending request takes one, and only for that version.
	 */
	async #decide(id: string, body: unknown): Promise<Response> {
		const { decision, digest } = (body ?? {}) as Record<string, unknown>;
		const answers = ["approve", "always", "decline"];
		if (typeof decision !== "string" || !answers.includes(decision) || typeof digest !== "string") {
			return Response.json(
				{ error: "Send { decision: approve | always | decline, digest }" },
				{ status: 400 },
			);
		}
		const kept = this.ctx.storage.kv.get<ActionApproval>(`approval:${id}`);
		if (!kept) return Response.json({ error: "No such request" }, { status: 404 });
		const request = asOfNow(kept);
		if (request.status !== "pending") {
			return Response.json({ error: `This request is ${request.status}` }, { status: 409 });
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
			const pattern =
				action.kind === "shell" ? action.command.replaceAll("*", "\\*") : action.origin;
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
		};
		this.ctx.storage.kv.put(`approval:${id}`, answered);
		// Its bot's task may be paused on it: told from the outbox, so the answer outlives a reset.
		this.ctx.storage.kv.put(`tellApproval:${id}`, answered);
		if ((await this.listSchedules("tellBotsAgain")).length === 0) await this.#tellAgainLater();
		await this.#toldApproval(answered);
		return Response.json(answered);
	}

	/** Tells `approval`'s bot the owner answered it. False when the bot couldn't be reached. */
	async #toldApproval(approval: ActionApproval): Promise<boolean> {
		const owner = await this.ctx.storage.get<string>("owner");
		if (owner) {
			try {
				await this.env.BOT.getByName(approval.bot).approvalAnswered(owner, approval);
			} catch (error) {
				console.error("The bot wasn't told the owner answered its approval request:", error);
				return false;
			}
		}
		this.ctx.storage.kv.delete(`tellApproval:${approval.id}`);
		return true;
	}

	screenHeld(): boolean {
		return this.#hold().holder === "owner";
	}

	/** Who holds the screen now. */
	#hold(): ScreenHold {
		return this.ctx.storage.kv.get<ScreenHold>("screenHold") ?? BOTS_HOLD;
	}

	/**
	 * The owner takes over the running computer's screen under a new generation (ADR-0007). From
	 * the moment it is stored, every bot action is refused; the one under way finishes first, then
	 * the instance closes every bot's DevTools session and suspends every bot shell, and only then
	 * is take-over ready for the owner's input. A take-over already held is reclaimed under the
	 * next generation, and one whose drain failed drains again.
	 */
	#takeOver(): Promise<ScreenHold | null> {
		const taken = this.#holding.then(async (): Promise<ScreenHold | null> => {
			await this.#starting?.catch(() => {});
			// A reclaim doesn't wait for the next try at a failed restart, nor stay stopped once
			// tries gave up: it tries again at once.
			if (this.#restartFailed()) await this.#restartIfTakenOver();
			if (!this.#instance.running) return null;
			const held = this.#hold();
			const hold: ScreenHold =
				held.holder === "owner" && !held.ready
					? held
					: { generation: held.generation + 1, holder: "owner", ready: false };
			this.ctx.storage.kv.put("screenHold", hold);
			this.#closeInputs();
			// Actions sent before it finish; those after it are refused, and wait for the hand-back.
			await this.#acting;
			await this.#instance.hold(hold);
			const ready: ScreenHold = { ...hold, ready: true };
			this.ctx.storage.kv.put("screenHold", ready);
			return ready;
		});
		this.#holding = taken.catch(() => {});
		return taken;
	}

	/**
	 * The owner hands the screen of take-over `generation` back. Their input closes first, so none
	 * sent after it lands, then the instance lets the bots' shells run again, and the bots hold the
	 * screen under the next generation. Each bot whose turn waited is told, and must read the
	 * screen before it acts again. Null when `generation` isn't the take-over held now.
	 */
	#handBack(generation: number): Promise<ScreenHold | null> {
		const back = this.#holding.then(async (): Promise<ScreenHold | null> => {
			const held = this.#hold();
			if (held.holder !== "owner" || held.generation !== generation) return null;
			this.#handingBack = generation;
			try {
				this.#closeInputs();
				const next: ScreenHold = { generation: generation + 1, holder: "bot", ready: true };
				// A stopped computer takes the hold at its next start.
				if (this.#instance.running) await this.#instance.hold(next);
				const { kv } = this.ctx.storage;
				// With no wait since the hold was read, so a refusal recorded meanwhile is told too.
				this.ctx.storage.transactionSync(() => {
					kv.put("screenHold", next);
					for (const [key, wait] of kv.list<ScreenWait>({ prefix: "screenWait:" })) {
						kv.delete(key);
						kv.put(`handBack:${wait.task}`, wait);
						// The owner signed in, or chose not to; either way the hand-back answers the ask.
						const asked = kv.get<SignInRequest>(`signIn:${wait.task}`);
						if (asked?.status === "pending") {
							const done: SignInRequest = { ...asked, status: "done" };
							kv.put(`signIn:${wait.task}`, done);
							kv.put(`tellSignIn:${wait.task}`, done);
						}
					}
				});
				// What the owner signed in to during take-over outlives this instance.
				await this.#saveSessions();
				let told = true;
				for (const [, request] of kv.list<SignInRequest>({ prefix: "tellSignIn:" })) {
					told = (await this.#toldSignIn(request)) && told;
				}
				// One the bot missed is told again later, as a site request's answer is.
				if (!(await this.#tellHandedBack()) || !told) {
					if ((await this.listSchedules("tellBotsAgain")).length === 0)
						await this.#tellAgainLater();
				}
				return next;
			} finally {
				this.#handingBack = undefined;
			}
		});
		this.#holding = back.catch(() => {});
		return back;
	}

	/**
	 * Whether a new input socket may open under `generation`: one per take-over, so a tab whose
	 * socket closed has lost its input, and only a reclaim gives the owner input again.
	 */
	#opensInput(generation: number): boolean {
		return (
			this.#admitsInput(generation) &&
			this.ctx.storage.kv.get<ScreenInput>("screenInput")?.generation !== generation
		);
	}

	/** Ends every input socket of the owner's, so nothing more they send reaches the screen. */
	#closeInputs(): void {
		for (const close of this.#inputs) close();
	}

	/** Whether the owner's input under `generation` may reach the screen now. */
	#admitsInput(generation: number): boolean {
		const hold = this.#hold();
		return (
			hold.holder === "owner" &&
			hold.ready &&
			hold.generation === generation &&
			this.#handingBack !== generation
		);
	}

	/** Tells each bot whose turn waited for the hand-back. False if one couldn't be reached. */
	async #tellHandedBack(): Promise<boolean> {
		const owner = await this.ctx.storage.get<string>("owner");
		let missed = false;
		for (const [key, { bot, task }] of this.ctx.storage.kv.list<ScreenWait>({
			prefix: "handBack:",
		})) {
			try {
				if (owner) await this.env.BOT.getByName(bot).screenHandedBack(owner, task);
				this.ctx.storage.kv.delete(key);
			} catch (error) {
				console.error("The bot wasn't told the screen was handed back:", error);
				missed = true;
			}
		}
		return !missed;
	}

	evict(): void {
		testStageOnly(this.env);
		this.ctx.abort("evicted by the test stage");
	}

	failTellingBots(count: number): void {
		testStageOnly(this.env);
		this.#tellFails = count;
	}

	/** The lifetime deadline, scheduled through the library at start. Public so it can fire. */
	async lifetimeEnded(): Promise<void> {
		await this.#stop();
		await this.#restartIfTakenOver();
	}

	/**
	 * A computer the owner has taken over starts again in place of one that ended, other than by
	 * an explicit stop, so the take-over and the turns waiting on it outlive it (ADR-0007).
	 */
	async #restartIfTakenOver(): Promise<void> {
		const workspaceId = await this.ctx.storage.get<string>("workspaceId");
		if (this.#hold().holder !== "owner" || workspaceId === undefined) return;
		const stops = this.#stops;
		this.deleteSchedules("restartTakenOver");
		try {
			await this.#start(workspaceId);
		} catch (error) {
			// Tried again, less and less often, until it starts or the owner stops it; once handed
			// back, a try does nothing. Failing for long enough, it stays stopped until the owner
			// reclaims it, which tries again from scratch.
			if (stops === this.#stops) {
				const { kv } = this.ctx.storage;
				const failed = kv.get<RestartFailures>("restartFailures");
				const { failures, wait } = restartFailed(failed, Date.now());
				kv.put("restartFailures", failures);
				if (wait !== null) await this.schedule(wait, "restartTakenOver");
			}
			throw error;
		}
	}

	/** Whether a taken-over computer whose restart failed waits for its next try. */
	async #restartPending(): Promise<boolean> {
		if (this.#hold().holder !== "owner" || this.#instance.running) return false;
		return (await this.listSchedules("restartTakenOver")).length > 0;
	}

	/** Whether a taken-over computer stopped after its restart failed, however long ago. */
	#restartFailed(): boolean {
		if (this.#hold().holder !== "owner" || this.#instance.running) return false;
		return reclaimRestarts(this.ctx.storage.kv.get<RestartFailures>("restartFailures"));
	}

	/** The next try at starting a taken-over computer again. Public so its schedule can fire. */
	async restartTakenOver(): Promise<void> {
		await this.#restartIfTakenOver();
	}

	override async onActivityExpired(): Promise<void> {
		// The owner's take-over holds the computer however long they take; only its lifetime ends it.
		if (this.#hold().holder === "owner") return;
		await this.#stop();
	}

	/**
	 * However the instance ended, nothing about it carries over to the next one. The library tells
	 * of an ended instance as late as the next start, by which time that start has set up its own,
	 * or after a stop that forgot it already. Lost any other way, as with the object's own restart,
	 * it starts again if the owner has taken it over.
	 */
	override async onStop(): Promise<void> {
		if (this.#starting || !this.ctx.storage.kv.get<ComputerPolicy>("instancePolicy")) return;
		await this.#forgetInstance();
		await this.#restartIfTakenOver();
	}

	/**
	 * The gateway forwards only the owner's requests, with the server-resolved workspace ID in
	 * `x-ditto-workspace-id`.
	 */
	override async fetch(request: Request): Promise<Response> {
		this.#requests++;
		const upgrading = request.headers.get("upgrade")?.toLowerCase() === "websocket";
		if (new URL(request.url).pathname === "/computer/screen") {
			if (!upgrading) return Response.json({ error: "Upgrade to a WebSocket" }, { status: 426 });
			// A request to a stopped container would start it.
			if (!this.#instance.running) return Response.json({ error: "Stopped" }, { status: 409 });
			return this.#instance.view(request);
		}
		if (new URL(request.url).pathname === "/computer/control") {
			if (!upgrading) return Response.json({ error: "Upgrade to a WebSocket" }, { status: 426 });
			const generation = Number(new URL(request.url).searchParams.get("generation"));
			// Only the take-over held now, once ready, and only its first socket: a stale, early or
			// disconnected tab gets no input.
			if (!this.#opensInput(generation)) {
				return Response.json({ error: "You don't hold the screen" }, { status: 409 });
			}
			if (!this.#instance.running) return Response.json({ error: "Stopped" }, { status: 409 });
			// Spent before the wait, so a second socket can't open meanwhile; given back if the
			// instance refused it, so a display still coming up doesn't cost the owner a reclaim.
			const { kv } = this.ctx.storage;
			kv.put<ScreenInput>("screenInput", { generation });
			const upgraded = await this.#instance.input(request);
			if (!upgraded.webSocket && kv.get<ScreenInput>("screenInput")?.generation === generation) {
				kv.delete("screenInput");
			}
			return relay(upgraded, () => this.#admitsInput(generation), this.#inputs);
		}
		if (upgrading) {
			const { 0: client, 1: server } = new WebSocketPair();
			server.accept();
			server.addEventListener("message", (event) => server.send(event.data));
			return new Response(null, { status: 101, webSocket: client });
		}
		const url = new URL(request.url);
		const route = `${request.method} ${url.pathname}`;
		try {
			if (route === "GET /computer") return Response.json(await this.#status());
			if (route === "POST /computer/start") {
				const workspaceId = request.headers.get("x-ditto-workspace-id");
				if (!workspaceId) return Response.json({ error: "No workspace" }, { status: 400 });
				return Response.json(await this.#start(workspaceId));
			}
			if (route === "POST /computer/stop") {
				// A restart under way that fails now isn't tried again.
				this.#stops++;
				this.deleteSchedules("restartTakenOver");
				this.ctx.storage.kv.delete("restartFailures");
				return Response.json(await this.#stop());
			}
			if (route === "POST /computer/take-over") {
				const taken = await this.#takeOver();
				return taken
					? Response.json(taken)
					: Response.json({ error: "The computer is stopped" }, { status: 409 });
			}
			if (route === "POST /computer/hand-back") {
				const sent: unknown = await request.json().catch(() => null);
				const generation = (sent as { generation?: unknown } | null)?.generation;
				if (typeof generation !== "number") {
					return Response.json({ error: "Send { generation }" }, { status: 400 });
				}
				const back = await this.#handBack(generation);
				return back
					? Response.json(back)
					: Response.json({ error: "That take-over isn't held now" }, { status: 409 });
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
				const body: unknown = await request.json().catch(() => null);
				if (action === "/undo") return await this.#undoAnswer(task, host);
				if (action === "/read-list") return await this.#readList(task, host, body);
				return await this.#answer(task, host, body);
			}
			if (route === "GET /logins") return Response.json({ logins: this.#logins() });
			if (route === "PUT /logins") {
				return await this.#saveLogin(await request.json().catch(() => null));
			}
			const login = LOGIN.exec(url.pathname)?.[1];
			if (login && request.method === "DELETE") {
				let origin: string | null = null;
				try {
					origin = exactOrigin(decodeURIComponent(login));
				} catch {
					// A malformed escape names no origin.
				}
				const gone = origin !== null && this.ctx.storage.kv.delete(`login:${origin}`);
				return gone
					? new Response(null, { status: 204 })
					: Response.json({ error: "No login is saved for that origin" }, { status: 404 });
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
				this.#rules();
				if (!this.ctx.storage.kv.delete(`rule:${ruleId}`)) {
					return Response.json({ error: "No such rule" }, { status: 404 });
				}
				return new Response(null, { status: 204 });
			}
			const signIn = SIGN_IN.exec(url.pathname)?.[1];
			if (signIn && request.method === "POST") {
				return await this.#declineSignIn(signIn, await request.json().catch(() => null));
			}
			const approval = APPROVAL.exec(url.pathname)?.[1];
			if (approval && request.method === "POST") {
				return await this.#decide(approval, await request.json().catch(() => null));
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
					blocks?: Pick<Refusal, "host" | "kind">[];
					holdsPolicy?: boolean;
					page?: string;
					refusesActions?: number;
					probes?: unknown;
					workingFiles?: string;
					failsRestores?: number;
				};
				const {
					isolation,
					unreachable = 0,
					ignoresPolicy = false,
					blocks = [],
					holdsPolicy = false,
					page = "about:blank",
					refusesActions = 0,
					probes,
				} = answers;
				// Only its answers change, so a running synthetic instance keeps running.
				if (this.#synthetic) {
					Object.assign(this.#synthetic, { report: isolation, unreachable, ignoresPolicy, blocks });
				} else {
					this.#synthetic = new SyntheticInstance(isolation, unreachable, ignoresPolicy, blocks);
				}
				this.#synthetic.holdsPolicy = holdsPolicy;
				Object.assign(this.#synthetic, { page, refusesActions, probes });
				// Left as they are unless sent, as a bot's writes would leave them.
				if (answers.workingFiles !== undefined) this.#synthetic.workingFiles = answers.workingFiles;
				if (answers.failsRestores !== undefined)
					this.#synthetic.failsRestores = answers.failsRestores;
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
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/private-session") {
				// Stands in for #20's cookie restore: does nothing but pass the gate.
				try {
					this.#privateSessionGate();
				} catch (error) {
					if (!(error instanceof PrivateSessionsUnavailable)) throw error;
					return Response.json(error.refusal, { status: 409 });
				}
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/action") {
				// Stands in for a bot's turn, until a bot has a tool that takes gated actions.
				const sent: unknown = await request.json().catch(() => null);
				const { bot, task, action, verdict } = (sent ?? {}) as Record<string, unknown>;
				if (typeof bot !== "string" || typeof task !== "string") {
					return Response.json({ error: "Send { bot, task, action }" }, { status: 400 });
				}
				// The verdict stands in for the reviewer's.
				const reviewed = verdict === "allow" || verdict === "ask" ? verdict : undefined;
				return Response.json(await this.gated(bot, task, action, reviewed));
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
			if (this.env.TEST_HOOKS === "on" && route === "POST /__test/computer/expire-approvals") {
				const { kv } = this.ctx.storage;
				const now = new Date().toISOString();
				for (const [key, each] of kv.list<ActionApproval>({ prefix: "approval:" })) {
					if (each.expiresAt) kv.put(key, { ...each, expiresAt: now });
				}
				return new Response(null, { status: 204 });
			}
			if (this.env.TEST_HOOKS === "on" && url.pathname === "/__test/computer/cookies") {
				// Reads the browser's cookies, or sets some as the owner signing in would.
				if (!this.#instance.running) return Response.json({ error: "Stopped" }, { status: 409 });
				if (request.method === "GET") return Response.json(await this.#instance.cookies());
				const cookies = readCookies(await request.json().catch(() => null));
				if (!cookies) return Response.json({ error: "Send a list of cookies" }, { status: 400 });
				await this.#instance.setCookies(cookies);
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

	/** The saved policy and its revision advance together, even if filter delivery is interrupted. */
	async #saveSites(entries: Record<string, unknown>, revision = this.#siteRevision() + 1) {
		await this.ctx.storage.put({ ...entries, siteChoiceRevision: revision });
		await this.#sendSites();
	}

	/** Who holds the screen, and for the owner, where their input stands. */
	#screen(): ComputerStatus["screen"] {
		const hold = this.#hold();
		if (hold.holder !== "owner") return { ...hold, holder: hold.holder };
		const opened = this.ctx.storage.kv.get<ScreenInput>("screenInput");
		if (opened?.generation !== hold.generation) return { ...hold, input: "unopened" };
		if (opened.restarted) return { ...hold, input: "restarted" };
		// Sockets live only in memory, so one the object's restart dropped counts as disconnected.
		return { ...hold, input: this.#inputs.size > 0 ? "open" : "disconnected" };
	}

	/** Reads only the object's own state, so polling it neither starts nor keeps the instance. */
	async #status(): Promise<ComputerStatus> {
		const privateSessions = this.#privateSessions();
		const screen = this.#screen();
		if (!this.#instance.running) {
			// A taken-over computer whose restart failed is starting too, at its next try.
			const starting =
				this.#starting || (await this.#restartPending()) ? { starting: true as const } : {};
			return {
				computer: "stopped",
				privateSessions,
				screen,
				siteSessions: this.#siteSessions(),
				files: this.#filesBackup(),
				...starting,
			};
		}
		const policy = this.ctx.storage.kv.get<ComputerPolicy>("instancePolicy") ?? null;
		const isolation = this.ctx.storage.kv.get<IsolationCheck>("isolation") ?? null;
		const [deadline] = await this.listSchedules("lifetimeEnded");
		return {
			computer: "running",
			screen,
			policy,
			deadline: deadline ? new Date(deadline.time * 1000).toISOString() : null,
			isolation,
			privateSessions,
			siteSessions: this.#siteSessions(),
			files: this.#filesBackup(),
			filesRestore: this.ctx.storage.kv.get<FilesRestore>("filesRestore") ?? null,
		};
	}

	/**
	 * The gate for private sessions. Restoring a private cookie or exposing a signed-in computer
	 * (#20) must call this first and go no further if it throws. It passes only while an instance
	 * runs that confirmed this workspace's current sites behind the fence (ADR-0004), at its start
	 * or after the last change. With every site allowed it still passes (ADR-0014).
	 */
	#privateSessionGate(): void {
		const sessions = this.#privateSessions();
		if (!sessions.available) throw new PrivateSessionsUnavailable(sessions);
	}

	/** Whether the gate would pass, and why not. Reads only the object's own state. */
	#privateSessions(): PrivateSessions {
		const refused = (reason: PrivateSessionsRefusal, detail: string): PrivateSessionsRefused => ({
			available: false,
			reason,
			detail,
		});
		if (!this.#instance.running) return STOPPED;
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
		if (isolation.problem) return { available: false, ...isolation.problem };
		if (policy.everySite) {
			return { available: true, reason: "every-site", detail: EVERY_SITE_DETAIL };
		}
		return { available: true };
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
			await this.ctx.storage.delete([
				"isolation",
				"checkedSiteChoiceRevision",
				"sessionsRestored",
				"filesRestore",
			]);
			await this.ctx.storage.put("instancePolicy", policy);
			this.deleteSchedules("lifetimeEnded");
			await this.schedule(new Date(Date.now() + lifetime * 1000), "lifetimeEnded");
			try {
				await this.#instance.start(policy);
				// Idle time counts from when the instance is ready.
				this.renewActivityTimeout();
				// Before any bot's command can reach the new disk, which has none of its files.
				await this.#restoreFiles();
				await this.#scheduleCheckpoint();
				// A new instance holds nothing yet: it takes the hold that outlived the last one, and has
				// no bot work to drain.
				const hold = this.#hold();
				if (hold.generation > 0) {
					await this.#instance.hold(hold);
					this.ctx.storage.kv.put("screenHold", { ...hold, ready: true });
				}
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
		this.ctx.storage.kv.delete("restartFailures");
		await this.#restoreSessions();
		return { ...(await this.#status()), reused: false };
	}

	/** Destroys the instance. Everything the object holds, the list included, survives it. */
	async #stop(): Promise<ComputerStatus> {
		if (this.#instance.running) {
			await this.#saveSessions();
			await this.#backUpFiles();
			await this.#instance.destroy();
		}
		await this.#forgetInstance();
		return {
			computer: "stopped",
			privateSessions: STOPPED,
			screen: this.#screen(),
			siteSessions: this.#siteSessions(),
			files: this.#filesBackup(),
		};
	}

	/** The last backup of the working files, never their contents. */
	#filesBackup(): FilesBackup | null {
		const kept = this.ctx.storage.kv.get<KeptFiles>("filesBackup");
		return kept ? { savedAt: kept.savedAt, bytes: kept.bytes } : null;
	}

	async #filesKey(): Promise<string> {
		const key = fileKey(await this.#workspaceId(), "home", FILES_BACKUP);
		if (!key) throw new Error("The workspace ID makes no file key");
		return key;
	}

	/**
	 * Unpacks the last backup of the working files into the instance just started, whose disk is
	 * the image's (#90), trying twice. Only an instance they were restored into backs them up, so
	 * one whose restore failed never replaces the backup with less; its status says so.
	 */
	async #restoreFiles(): Promise<void> {
		const restored = this.#files.then(async () => {
			const ended = this.#ended;
			for (let attempt = 1; ; attempt++) {
				try {
					const backup = await this.env.FILES.get(await this.#filesKey());
					if (backup) await this.#instance.restoreFiles(backup.body, backup.size);
					break;
				} catch (error) {
					console.error(`The working files weren't restored (attempt ${attempt}):`, error);
					if (attempt === RESTORE_ATTEMPTS) {
						if (ended === this.#ended) this.ctx.storage.kv.put("filesRestore", "failed");
						return;
					}
				}
			}
			if (ended === this.#ended) this.ctx.storage.kv.put("filesRestore", "restored");
		});
		this.#files = restored.catch(() => {});
		await restored;
	}

	/**
	 * Replaces the backup of the working files in R2 when they changed since it was taken. Its
	 * `savedAt` is when they were read, so whatever changed after it may be missing. A failure
	 * keeps the backup before, and is only logged.
	 */
	async #backUpFiles(): Promise<void> {
		const saved = this.#files.then(async () => {
			const { kv } = this.ctx.storage;
			if (!this.#instance.running || kv.get<FilesRestore>("filesRestore") !== "restored") return;
			const savedAt = new Date().toISOString();
			const now = await this.#instance.files(kv.get<KeptFiles>("filesBackup")?.fingerprint ?? null);
			if (!now.archive) return;
			const { body, bytes } = now.archive;
			// R2 replaces the object whole, or not at all, so a failed upload keeps the last backup.
			await this.env.FILES.put(await this.#filesKey(), sized(body, bytes), {
				httpMetadata: { contentType: "application/gzip" },
				customMetadata: { savedAt, fingerprint: now.fingerprint },
			});
			kv.put<KeptFiles>("filesBackup", { savedAt, bytes, fingerprint: now.fingerprint });
		});
		this.#files = saved.catch(() => {});
		await saved.catch((error: unknown) => {
			console.error("The working files weren't backed up:", error);
		});
	}

	async #scheduleCheckpoint(): Promise<void> {
		this.deleteSchedules("checkpointFiles");
		const seconds = Number(this.env.COMPUTER_CHECKPOINT_SECONDS ?? CHECKPOINT_SECONDS);
		if (!Number.isFinite(seconds) || seconds <= 0) {
			throw new Error("COMPUTER_CHECKPOINT_SECONDS must be a positive number");
		}
		await this.schedule(seconds, "checkpointFiles");
	}

	/** Backs up a running computer's changed working files. Public so its schedule can fire. */
	async checkpointFiles(): Promise<void> {
		if (!this.#instance.running) return;
		await this.#backUpFiles();
		if (this.#instance.running) await this.#scheduleCheckpoint();
	}

	/** Which sites the owner's kept sessions sign in to, and when they were saved; never the cookies. */
	#siteSessions(): ComputerStatus["siteSessions"] {
		const kept = this.ctx.storage.kv.get<SealedSessions>("siteSessions");
		return kept ? { savedAt: kept.savedAt, sites: kept.sites } : null;
	}

	/**
	 * Sets the owner's kept site sessions in the running instance's browser, once per instance and
	 * only through the private-session gate (#89). A start whose gate didn't pass restores them
	 * once a later policy check passes it. A failure is only logged: the instance then never saves
	 * over what is kept.
	 */
	async #restoreSessions(): Promise<void> {
		const restored = this.#sessions.then(async () => {
			const { kv } = this.ctx.storage;
			if (!this.#instance.running || kv.get<boolean>("sessionsRestored")) return;
			if (!this.#privateSessions().available) return;
			const ended = this.#ended;
			const kept = kv.get<SealedSessions>("siteSessions");
			if (kept) {
				const cookies = await unsealSessions(this.#cookieSecret(), await this.#workspaceId(), kept);
				await this.#instance.setCookies(cookies);
			}
			if (ended === this.#ended) kv.put("sessionsRestored", true);
		});
		this.#sessions = restored.catch(() => {});
		await restored.catch((error: unknown) => {
			console.error("The owner's site sessions weren't restored:", error);
		});
	}

	/**
	 * Keeps the running instance's cookies, sealed, in place of the sessions kept before (#89).
	 * Only from an instance they were restored into, so one whose isolation was never verified
	 * never replaces them. A failure keeps what was kept, and is only logged.
	 */
	async #saveSessions(): Promise<void> {
		const saved = this.#sessions.then(async () => {
			if (!this.#instance.running || !this.ctx.storage.kv.get<boolean>("sessionsRestored")) return;
			const ended = this.#ended;
			const cookies = readCookies(await this.#instance.cookies());
			if (!cookies) throw new Error("The browser's cookies are unreadable");
			const sealed = await sealSessions(this.#cookieSecret(), await this.#workspaceId(), cookies);
			if (ended === this.#ended) this.ctx.storage.kv.put("siteSessions", sealed);
		});
		this.#sessions = saved.catch(() => {});
		await saved.catch((error: unknown) => {
			console.error("The owner's site sessions weren't saved:", error);
		});
	}

	/**
	 * Sends a running instance the enforced sites without a restart (ADR-0014), then records the
	 * filter's answer as the instance's isolation check, judged like the start's. Until it is
	 * recorded the gate says `list-changed`, and an answer that doesn't confirm the sites behind
	 * the fence, or none, refuses private sessions. So leaving every site restricts again only
	 * once the fence is verified again. A stopped computer gets the sites at its next start.
	 */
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
		await this.#restoreSessions();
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
		// A request to a stopped container would start it.
		if (!this.#instance.running) return { refused: "stopped" };
		// What was refused before this load belongs to no task, unless an earlier load's
		// refusals were never read: they are that load's.
		await this.#keepRefusals();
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
		const touched: Map<string, BlockedSite> = loading
			? this.#blockedRecords(loading, read.refusals)
			: new Map();
		this.ctx.storage.transactionSync(() => {
			for (const [key, site] of touched) kv.put(key, site);
			kv.put<RefusalCursor>("refusalCursor", read.cursor);
			kv.delete(LOADING);
		});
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
			const key = `blocked:${task}:${host}`;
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
		const sites = await this.ctx.storage.list<BlockedSite>({ prefix: "blocked:" });
		return [...sites.values()].filter((site) => site.kind === "navigation" && site.bot === bot);
	}

	/** The site request for `host` in task `task`, under its storage key, if there is one. */
	async #siteRequest(task: string, host: string) {
		const key = `blocked:${task}:${host}`;
		const request = await this.ctx.storage.get<BlockedSite>(key);
		return request?.kind === "navigation" ? { key, request } : null;
	}

	/**
	 * The owner's answer to the request for `host` in task `task` (ADR-0014). It adds what the
	 * answer asks for to the approved sites, records what it added for Undo, sends the sites to a
	 * running computer and tells the bot, whose paused task carries on. Not now adds nothing.
	 */
	async #answer(task: string, host: string, body: unknown): Promise<Response> {
		const found = await this.#siteRequest(task, host);
		if (!found) return Response.json({ error: "No such site request" }, { status: 404 });
		if (found.request.status !== "pending") {
			return Response.json({ error: "This request is answered already" }, { status: 409 });
		}
		const answer = parseAnswer(body);
		if (typeof answer === "string") return Response.json({ error: answer }, { status: 400 });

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
		};
		// One write with no wait before it, so a second answer from another device finds this one.
		// The outbox entry in it tells the bot, again later if it can't be reached now.
		await this.#saveSites(
			{
				hosts: [...hosts, ...added.hosts],
				siteSets: [...chosen, ...added.sets],
				everySite: !restricts && (everySite || added.everySite),
				[found.key]: answered,
				[tellKey(answered)]: answered,
			},
			revision,
		);
		await this.#tellBot(answered);
		return Response.json(answered);
	}

	/**
	 * Takes back what the answer to the request for `host` in task `task` added, and nothing a
	 * later answer still stands on: a site another standing answer asked for stays, as that
	 * answer's own, so its Undo takes it away. The request waits for the owner again.
	 */
	async #undoAnswer(task: string, host: string): Promise<Response> {
		const found = await this.#siteRequest(task, host);
		if (!found) return Response.json({ error: "No such site request" }, { status: 404 });
		const { request } = found;
		if (request.status === "pending") {
			return Response.json({ error: "There is no answer to undo" }, { status: 409 });
		}
		const added = request.added ?? { hosts: [], sets: [], everySite: false };
		const standing = await this.ctx.storage.list<BlockedSite>({ prefix: "blocked:" });
		standing.delete(found.key);
		const changed: Record<string, unknown> = {};
		// A later answer that asked for what this one added keeps it, as if it had added it.
		const keep = (asks: (asked: SitesAdded) => boolean, take: (into: SitesAdded) => void) => {
			for (const [key, other] of standing) {
				if (other.status !== "allowed" || !asks(askedBy(other.host, other.answer))) continue;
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
		const { answer: _, added: __, ...asked } = request;
		const waiting: BlockedSite = { ...asked, status: "pending" };
		await this.#saveSites({
			...changed,
			hosts: hosts.filter((each) => !removedHosts.includes(each)),
			siteSets: chosen.filter((each) => !removedSets.includes(each)),
			everySite: (everySite && !everySiteOff) || (restores && !next),
			[found.key]: waiting,
			[tellKey(waiting)]: waiting,
		});
		await this.#tellBot(waiting);
		return Response.json(waiting);
	}

	/** Has the bot whose task raised the request read the owner's pasted `text` into sites. */
	async #readList(task: string, host: string, body: unknown): Promise<Response> {
		const found = await this.#siteRequest(task, host);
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
	 * Tells the bot whose task raised `request` that it changed, for every open page and its
	 * paused task, which the bot keeps as a job until the task carries on. A retry from the
	 * outbox is scheduled first, which finds it empty once the bot was told.
	 */
	async #tellBot(request: BlockedSite): Promise<void> {
		// Scheduled first, so a reset before the bot answers still leaves it to be told.
		if ((await this.listSchedules("tellBotsAgain")).length === 0) await this.#tellAgainLater();
		await this.#told(request);
	}

	/** Tells each bot the site-request changes it missed. Public so its schedule can fire. */
	async tellBotsAgain(): Promise<void> {
		const queued = await this.ctx.storage.list<BlockedSite>({ prefix: "tell:" });
		let missed = !(await this.#tellHandedBack());
		for (const [, approval] of this.ctx.storage.kv.list<ActionApproval>({
			prefix: "tellApproval:",
		})) {
			missed = !(await this.#toldApproval(approval)) || missed;
		}
		for (const [, request] of this.ctx.storage.kv.list<SignInRequest>({
			prefix: "tellSignIn:",
		})) {
			missed = !(await this.#toldSignIn(request)) || missed;
		}
		for (const request of queued.values()) missed = !(await this.#told(request)) || missed;
		if (missed) await this.#tellAgainLater();
	}

	#tellAgainLater(): Promise<unknown> {
		const wait = this.env.TEST_HOOKS === "on" ? TELL_AGAIN_TEST_MS : TELL_AGAIN_MS;
		return this.schedule(new Date(Date.now() + wait), "tellBotsAgain");
	}

	/**
	 * Tells `request`'s bot that it changed, and takes it out of the outbox unless a later change
	 * to it waits there. Telling a bot twice changes nothing. False when the bot couldn't be
	 * reached; a workspace with no owner has no one to tell for, so its entry just goes.
	 */
	async #told(request: BlockedSite): Promise<boolean> {
		const owner = await this.ctx.storage.get<string>("owner");
		if (owner) {
			try {
				if (this.#tellFails > 0) {
					this.#tellFails--;
					throw new Error("The test stage made the bot unreachable");
				}
				await this.env.BOT.getByName(request.bot).siteRequestChanged(owner, request);
			} catch (error) {
				console.error("The bot wasn't told about its site request:", error);
				return false;
			}
		}
		const key = tellKey(request);
		const queued = await this.ctx.storage.get<BlockedSite>(key);
		if (JSON.stringify(queued) === JSON.stringify(request)) await this.ctx.storage.delete(key);
		return true;
	}

	async #forgetInstance(): Promise<void> {
		// The owner's input ends with the instance: only a reclaim gives them the next one's.
		const hold = this.#hold();
		if (hold.holder === "owner") {
			this.#closeInputs();
			this.ctx.storage.kv.put<ScreenInput>("screenInput", {
				generation: hold.generation,
				restarted: true,
			});
		}
		this.#ended++;
		this.deleteSchedules("lifetimeEnded");
		this.deleteSchedules("checkpointFiles");
		// A pass belongs to one instance, so it never carries over to the next.
		await this.ctx.storage.delete([
			"instancePolicy",
			"isolation",
			"checkedSiteChoiceRevision",
			"sessionsRestored",
			"filesRestore",
		]);
	}
}
