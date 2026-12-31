import { randomUUID } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";

const API = "/composio/api/v3.1";
const PAGE = "/composio/link/";
export const COMPOSIO_API_KEY = "ak_KEYMARKER_test";

export type ComposioRequest = { method: string; path: string; body: Record<string, unknown> };

export type AppConsent =
	| {
			who?: string;
			providerId?: string;
			label?: string;
			accountInReturn?: string;
			elsewhere?: true;
	  }
	| { cancel: true }
	| { fail: true };

export type ComposioPlan = {
	consent?: AppConsent;
	linkExpiresAt?: string;
	setups?: Record<string, FakeSetup[]>;
	catalogueDown?: boolean;
	repositories?: Record<string, number>;
	repositoriesDown?: boolean;
	answers?: Record<string, FakeAnswer[]>;
	marks?: Record<string, string[]>;
	opensNoneExpired?: boolean;
	whenExpired?: { status?: number; failed?: number };
	revoke?: 400 | 404 | 409 | 500 | "hold";
	deleteDown?: boolean;
};

type FakeSetup = "own" | "managed" | "disabled";

export type FakeAnswer = {
	data?: unknown;
	status?: number;
	slug?: string;
	retryAfter?: number;
	failed?: number;
	afterMs?: number;
	drops?: true;
	type?: string;
};

type FakeAuthConfig = { id: string; toolkit: string; kind: FakeSetup };

const SETUPS: Record<string, FakeSetup[]> = {
	github: ["managed"],
	gmail: ["own"],
	stripe: ["managed"],
};

type FakeAccount = {
	id: string;
	owner: string;
	toolkit: string;
	config: string;
	status: "INITIATED" | "ACTIVE" | "FAILED" | "REVOKED" | "EXPIRED";
	who?: string;
	providerId?: string;
	label?: string;
	alias?: string;
	error?: string;
};

const toolkit = (
	slug: string,
	name: string,
	category: string,
	description: string,
	managed: string[] = ["OAUTH2"],
) => ({
	slug,
	name,
	app: name,
	type: "native",
	auth_schemes: managed.length ? managed : ["API_KEY"],
	composio_managed_auth_schemes: managed,
	meta: {
		description,
		logo: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E",
		categories: [{ id: category.toLowerCase(), slug: category.toLowerCase(), name: category }],
	},
});

const TOOLKITS = [
	toolkit(
		"github",
		"GitHub",
		"Developer Tools",
		"GitHub is a code hosting platform for version control, offering issue tracking",
	),
	toolkit(
		"gmail",
		"Gmail",
		"Email",
		"Gmail is Google’s email service, featuring spam protection and search functions",
	),
	toolkit(
		"googlecalendar",
		"Google Calendar",
		"Scheduling",
		"Google Calendar is a scheduling service, offering reminders",
	),
	toolkit(
		"stripe",
		"Stripe",
		"Payments",
		"Stripe offers online payment infrastructure, with invoices and subscriptions",
	),
	toolkit("keyonly", "Key Only", "Email", "Key Only needs an API key", []),
];

const REPOSITORY = {
	required: ["owner", "repo"],
	properties: {
		owner: { type: "string" },
		repo: { type: "string" },
		issue_number: { type: "integer" },
		title: { type: "string" },
		body: { type: "string" },
	},
};

const GMAIL = "https://www.googleapis.com/auth/gmail";
const READS_MAIL = ["https://mail.google.com/", `${GMAIL}.modify`, `${GMAIL}.readonly`];
const SENDS_MAIL = ["https://mail.google.com/", `${GMAIL}.modify`, `${GMAIL}.send`];

const mailAction = (
	slug: string,
	mark: string,
	description: string,
	names: string[],
	access: string[],
	more: Record<string, unknown> = {},
) => ({
	slug,
	name: slug.toLowerCase(),
	description,
	tags: ["Email", mark],
	input_parameters: {
		type: "object",
		properties: {
			...Object.fromEntries(names.map((name) => [name, {}])),
			...more,
			user_id: { type: "string", default: "me" },
		},
	},
	output_parameters: { type: "object" },
	scope_requirements: { all_of: [{ any_of: access }] },
	toolkit: { slug: "gmail", name: "Gmail" },
	is_deprecated: false,
});

const RELEASE = {
	required: REPOSITORY.required,
	properties: {
		...REPOSITORY.properties,
		settings: { $ref: "#/$defs/Settings" },
		assets: { $ref: "https://example.com/assets.json" },
	},
	$defs: { Settings: { properties: { draft: { default: true }, note: { default: "" } } } },
};

const action = (
	slug: string,
	tags: string[],
	description: string,
	parameters: typeof REPOSITORY = REPOSITORY,
) => ({
	slug,
	name: slug.toLowerCase(),
	description,
	tags: ["Issues", ...tags],
	input_parameters: { type: "object", ...parameters },
	output_parameters: { type: "object" },
	toolkit: { slug: "github", name: "GitHub" },
	is_deprecated: false,
});

const ACTIONS = [
	mailAction(
		"GMAIL_FETCH_EMAILS",
		"readOnlyHint",
		"Fetches emails that match a search",
		["query", "max_results", "page_token"],
		READS_MAIL,
	),
	mailAction(
		"GMAIL_FETCH_MESSAGE_BY_MESSAGE_ID",
		"readOnlyHint",
		"Fetches one email",
		["message_id", "format"],
		READS_MAIL,
	),
	mailAction(
		"GMAIL_GET_ATTACHMENT",
		"readOnlyHint",
		"Fetches an attachment",
		["message_id", "attachment_id", "file_name"],
		READS_MAIL,
	),
	mailAction(
		"GMAIL_GET_CONTACTS",
		"readOnlyHint",
		"Lists contacts",
		["page_token"],
		["https://www.googleapis.com/auth/contacts.readonly"],
	),
	mailAction(
		"GMAIL_SEND_EMAIL",
		"createHint",
		"Sends an email",
		["recipient_email", "subject", "body", "from_email", "attachment"],
		SENDS_MAIL,
		{
			extra_recipients: { items: { type: "string" }, default: [] },
			cc: { items: { type: "string" }, default: [] },
			bcc: { items: { type: "string" }, default: [] },
			is_html: { type: "boolean", default: false },
			include_signature: { type: "boolean", default: true },
		},
	),
	mailAction(
		"GMAIL_REPLY_TO_THREAD",
		"createHint",
		"Replies in an email's thread",
		["thread_id", "recipient_email", "message_body"],
		SENDS_MAIL,
	),
	mailAction(
		"GMAIL_FORWARD_MESSAGE",
		"createHint",
		"Forwards an email",
		["message_id", "recipient_email"],
		SENDS_MAIL,
	),
	action("GITHUB_LIST_REPOSITORY_ISSUES", ["readOnlyHint"], "Lists a repository's issues"),
	action("GITHUB_GET_AN_ISSUE", ["readOnlyHint"], "Gets one issue"),
	action("GITHUB_CREATE_AN_ISSUE", ["createHint"], "Creates an issue"),
	action("GITHUB_CREATE_AN_ISSUE_COMMENT", ["createHint"], "Comments on an issue"),
	action("GITHUB_REMOVE_ALL_LABELS_FROM_AN_ISSUE", ["updateHint"], "Takes labels off an issue"),
	action("GITHUB_CREATE_A_RELEASE", ["createHint"], "Creates a release", RELEASE),
	action("GITHUB_CLOSE_ISSUES_UNMARKED", [], "Closes issues, though nobody marked it"),
	action(
		"GITHUB_DEPENDENCY_GRAPH_GENERATE_SBOM_REPORT",
		["readOnlyHint"],
		"Generates a report of the repository's dependencies",
	),
];

type FakeSession = {
	id: string;
	owner: string;
	toolkit: string;
	account: string;
	tools?: string[];
	tags?: string[];
};

async function text(req: IncomingMessage) {
	const parts: Buffer[] = [];
	for await (const part of req) parts.push(part as Buffer);
	return Buffer.concat(parts).toString();
}

export function fakeComposio() {
	const requests: ComposioRequest[] = [];
	const accounts = new Map<string, FakeAccount>();
	const links = new Map<string, { account: FakeAccount; callback: string }>();
	const sessions = new Map<string, FakeSession>();
	let plan: ComposioPlan = {};
	const configs = (): FakeAuthConfig[] =>
		Object.entries({ ...SETUPS, ...plan.setups }).flatMap(([slug, kinds]) =>
			kinds.map((kind) => ({ id: `ac_${kind}_${slug}`, toolkit: slug, kind })),
		);
	const marked = (found: (typeof ACTIONS)[number]) => ({
		...found,
		tags: plan.marks?.[found.slug] ?? found.tags,
	});

	return async function serve(
		req: IncomingMessage,
		res: ServerResponse,
		url: URL,
	): Promise<boolean> {
		const json = (status: number, data: unknown) => {
			res.writeHead(status, { "content-type": "application/json" });
			res.end(JSON.stringify(data));
			return true;
		};
		if (url.pathname === "/__composio/plan" && req.method === "PUT") {
			plan = JSON.parse(await text(req)) as ComposioPlan;
			return json(204, null);
		}
		if (url.pathname === "/__composio/requests") return json(200, requests);
		if (url.pathname === "/__composio/expire" && req.method === "POST") {
			const { owner } = JSON.parse(await text(req)) as { owner: string };
			for (const account of accounts.values()) {
				if (account.owner === owner && account.status === "ACTIVE") account.status = "EXPIRED";
			}
			return json(204, null);
		}
		if (url.pathname === "/__composio/accounts") return json(200, [...accounts.values()]);

		if (url.pathname.startsWith(PAGE)) {
			const token = url.pathname.slice(PAGE.length);
			const link = links.get(token);
			links.delete(token);
			if (!link) return json(410, { message: "This link was already used" });
			const { account, callback } = link;
			const consent = plan.consent ?? {};
			const back = new URL(callback);
			if ("cancel" in consent || "fail" in consent) {
				account.status = "FAILED";
				account.error = "cancel" in consent ? "access_denied" : "server_error";
				back.searchParams.set("status", "failed");
				back.searchParams.set("connected_account_id", account.id);
			} else {
				account.status = "ACTIVE";
				account.who = consent.who;
				account.providerId = consent.providerId ?? consent.who;
				account.label = consent.label;
				if (consent.elsewhere) account.owner = "somebody-else";
				back.searchParams.set("status", "success");
				back.searchParams.set("connected_account_id", consent.accountInReturn ?? account.id);
			}
			res.writeHead(302, { location: back.toString() });
			res.end();
			return true;
		}

		if (!url.pathname.startsWith(`${API}/`)) return false;
		const path = url.pathname.slice(API.length);
		const method = req.method ?? "GET";
		const sent = await text(req);
		const body = (sent ? JSON.parse(sent) : {}) as Record<string, unknown>;
		requests.push({ method, path: `${path}${url.search}`, body });
		const refuse = (status: number, slug: string) =>
			json(status, { error: { message: "Simulated", slug, status } });
		const list = (items: unknown[]) => json(200, { items, next_cursor: null });
		if (req.headers["x-api-key"] !== COMPOSIO_API_KEY) return refuse(401, "Unauthorized");

		if (path === "/toolkits") {
			if (plan.catalogueDown) return refuse(500, "Internal");
			const second = url.searchParams.get("cursor") === "second";
			return json(200, {
				items: second ? TOOLKITS.slice(2) : TOOLKITS.slice(0, 2),
				next_cursor: second ? null : "second",
			});
		}
		if (path.startsWith("/toolkits/")) {
			const found = TOOLKITS.find(({ slug }) => slug === path.slice("/toolkits/".length));
			return found ? json(200, found) : refuse(404, "Toolkit_NotFound");
		}
		if (path === "/tools" && method === "GET") {
			const app = url.searchParams.get("toolkit_slug");
			return list(ACTIONS.filter((each) => each.toolkit.slug === app).map(marked));
		}
		if (path.startsWith("/tools/") && method === "GET") {
			const found = ACTIONS.find(({ slug }) => slug === path.slice("/tools/".length));
			return found ? json(200, marked(found)) : refuse(404, "Tool_NotFound");
		}
		if (path === "/tool_router/session" && method === "POST") {
			const pinned = Object.entries((body.connected_accounts ?? {}) as Record<string, string[]>);
			const [named, [account = ""]] = pinned[0] ?? ["", []];
			const isExpired = accounts.get(account)?.status === "EXPIRED";
			if (accounts.get(account)?.owner !== body.user_id || (plan.opensNoneExpired && isExpired)) {
				return refuse(400, "ToolRouterV2_InvalidConnectedAccountIds");
			}
			const id = `trs_${randomUUID()}`;
			const { enable: tags } = (body.tags ?? {}) as { enable?: string[] };
			const tools = (body.tools as Record<string, { enable?: string[] }> | undefined)?.[named];
			const owner = String(body.user_id);
			sessions.set(id, { id, owner, toolkit: named, account, tools: tools?.enable, tags });
			return json(201, { session_id: id });
		}
		const executed = /^\/tool_router\/session\/([^/]+)\/execute$/.exec(path);
		if (executed && method === "POST") {
			const session = sessions.get(executed[1] ?? "");
			if (!session) return refuse(404, "ToolRouterV2_SessionNotFound");
			if (accounts.get(session.account)?.status === "EXPIRED") {
				const { status, failed } = plan.whenExpired ?? { status: 400 };
				if (status) return refuse(status, "Simulated");
				const data = { ...(failed && { status_code: failed }), message: "Simulated" };
				return json(200, { result_type: "failed", data, error: "Simulated" });
			}
			const run = ACTIONS.find(({ slug }) => slug === body.tool_slug);
			if (session.tools && !session.tools.includes(String(body.tool_slug))) {
				return refuse(400, "ToolRouterV2_ToolNotInEnabledList");
			}
			if (session.tags && !session.tags.some((tag) => run?.tags.includes(tag))) {
				return refuse(400, "ToolRouterV2_ToolTagNotAllowed");
			}
			const answer = plan.answers?.[String(body.tool_slug)]?.shift() ?? { data: {} };
			if (answer.afterMs) await new Promise((resolve) => setTimeout(resolve, answer.afterMs));
			if (answer.drops) {
				req.socket.destroy();
				return true;
			}
			if (answer.type) return json(200, { result_type: answer.type, data: answer.data });
			if (answer.status) {
				if (answer.retryAfter) res.setHeader("retry-after", answer.retryAfter);
				return refuse(answer.status, answer.slug ?? "Simulated");
			}
			if (answer.failed) {
				const data = { status_code: answer.failed, message: "Simulated", http_error: "Simulated" };
				return json(200, { result_type: "failed", data, error: "Simulated" });
			}
			return json(200, { result_type: "completed", data: answer.data, error: null });
		}
		if (path === "/auth_configs" && method === "GET") {
			const wanted = url.searchParams.get("toolkit_slug");
			return list(
				configs()
					.filter((each) => !wanted || each.toolkit === wanted)
					.map((each) => ({
						id: each.id,
						toolkit: { slug: each.toolkit },
						auth_scheme: "OAUTH2",
						is_composio_managed: each.kind !== "own",
						status: each.kind === "disabled" ? "DISABLED" : "ENABLED",
						credentials: { client_id: "SECRETMARKER" },
					})),
			);
		}
		if (path === "/connected_accounts/link" && method === "POST") {
			const config = configs().find(({ id }) => id === body.auth_config_id);
			if (!config) return refuse(404, "AuthConfig_NotFound");
			const account: FakeAccount = {
				id: `ca_${randomUUID()}`,
				owner: String(body.user_id),
				toolkit: config.toolkit,
				config: config.id,
				status: "INITIATED",
			};
			accounts.set(account.id, account);
			const token = `lk_LINKMARKER_${randomUUID()}`;
			links.set(token, { account, callback: String(body.callback_url) });
			return json(201, {
				link_token: token,
				redirect_url: `http://${req.headers.host}${PAGE}${token}`,
				expires_at: plan.linkExpiresAt ?? new Date(Date.now() + 600_000).toISOString(),
				connected_account_id: account.id,
			});
		}
		if (path === "/connected_accounts" && method === "GET") {
			const asked = (name: string, value: string) => {
				const values = url.searchParams.getAll(name);
				return values.length === 0 || values.includes(value);
			};
			return list(
				[...accounts.values()]
					.filter(
						(each) =>
							asked("connected_account_ids", each.id) &&
							asked("user_ids", each.owner) &&
							asked("toolkit_slugs", each.toolkit) &&
							asked("auth_config_ids", each.config) &&
							asked("statuses", each.status),
					)
					.map((each) => ({
						id: each.id,
						status: each.status,
						status_reason: null,
						alias: each.alias ?? null,
						is_disabled: false,
						toolkit: { slug: each.toolkit },
						auth_config: { id: each.config, auth_scheme: "OAUTH2", is_disabled: false },
						state: {
							authScheme: "OAUTH2",
							val: {
								status: each.status,
								access_token: "TOKENMARKER",
								...(each.label && { displayName: each.label }),
								...(each.error && { error: each.error }),
							},
						},
					})),
			);
		}
		const revoking = /^\/connected_accounts\/([^/]+)\/revoke$/.exec(path)?.[1];
		if (revoking && method === "POST") {
			if (plan.revoke === "hold") return true;
			if (plan.revoke) return refuse(plan.revoke, "ConnectedAccount_NotRevoked");
			const account = accounts.get(revoking);
			if (!account) return refuse(404, "ConnectedAccount_NotFound");
			if (account.status === "EXPIRED") return refuse(409, "ConnectedAccount_NotRevoked");
			const revoked_tokens = account.status === "REVOKED" ? [] : ["access_token"];
			account.status = "REVOKED";
			const connected_account = { id: account.id, status: account.status };
			return json(200, { revoked_tokens, connected_account });
		}
		if (path.startsWith("/connected_accounts/") && method === "PATCH") {
			const account = accounts.get(path.slice("/connected_accounts/".length));
			if (!account) return refuse(404, "ConnectedAccount_NotFound");
			const alias = String(body.alias);
			const isTaken = [...accounts.values()].some(
				(each) =>
					each !== account &&
					alias !== "" &&
					each.owner === account.owner &&
					each.toolkit === account.toolkit &&
					each.alias === alias,
			);
			if (isTaken) return refuse(409, "ConnectedAccount_DuplicateAlias");
			account.alias = alias || undefined;
			return json(200, { success: true, id: account.id, status: account.status });
		}
		if (path.startsWith("/connected_accounts/") && method === "DELETE") {
			if (plan.deleteDown) return refuse(500, "Internal");
			const gone = accounts.delete(path.slice("/connected_accounts/".length));
			return gone ? json(200, { success: true }) : refuse(404, "ConnectedAccount_NotFound");
		}
		if (path === "/tools/execute/GITHUB_WHO_AM_I" && method === "POST") {
			const account = accounts.get(String(body.connected_account_id));
			if (account?.owner !== body.user_id || !account?.who) {
				return refuse(404, "Tool_ToolNotFound");
			}
			const data = {
				display_name: account.who,
				data: { id: account.providerId, login: account.who },
			};
			return json(200, { data, error: null, successful: true });
		}
		if (/^\/tools\/execute\/[A-Z_]+_WHO_AM_I$/.test(path)) return refuse(404, "Tool_ToolNotFound");
		if (
			path === "/tools/execute/GITHUB_LIST_REPOSITORIES_FOR_THE_AUTHENTICATED_USER" &&
			method === "POST"
		) {
			const account = accounts.get(String(body.connected_account_id));
			if (account?.owner !== body.user_id) return refuse(404, "ConnectedAccount_NotFound");
			if (plan.repositoriesDown) {
				return json(200, { data: {}, error: "Simulated", successful: false });
			}
			const { page, per_page: size } = body.arguments as { page: number; per_page: number };
			const repositories = Object.entries(plan.repositories ?? {})
				.map(([full_name, id]) => ({ id, full_name, private: true }))
				.slice((page - 1) * size, page * size);
			return json(200, { data: { repositories }, error: null, successful: true });
		}
		if (path === "/tools/execute/GITHUB_GET_A_REPOSITORY" && method === "POST") {
			const account = accounts.get(String(body.connected_account_id));
			if (account?.owner !== body.user_id) return refuse(404, "ConnectedAccount_NotFound");
			const { owner, repo } = body.arguments as { owner: string; repo: string };
			const id = plan.repositories?.[`${owner}/${repo}`];
			if (id === undefined) {
				const data = { status_code: 404, message: "Not Found" };
				return json(200, { data, error: "Not Found", successful: false });
			}
			const data = { id, full_name: `${owner}/${repo}`, private: true };
			return json(200, { data, error: null, successful: true });
		}
		return refuse(404, "NoSuchRoute");
	};
}
