import type {
	App,
	AppApproval,
	AppConnection,
	AppUse,
	BotApp,
	UncertainAppChange,
} from "#/lib/apps.ts";

const LOGOS = import.meta.glob<string>("./-app-logos/*.svg", {
	query: "?url",
	import: "default",
	eager: true,
});

const app = (
	id: string,
	name: string,
	kind: string,
	what: string,
	more?: Pick<App, "accessPage" | "hasRepositories">,
): App => ({ id, name, kind, what, logo: LOGOS[`./-app-logos/${id}.svg`] ?? "", ...more });

export const APPS: readonly App[] = [
	app("github", "GitHub", "Code", "Issues, pull requests and files", {
		accessPage: "https://github.com/settings/applications",
		hasRepositories: true,
	}),
	app("gmail", "Gmail", "Mail and calendar", "Read and send email", {
		accessPage: "https://myaccount.google.com/connections",
	}),
	app("linear", "Linear", "Tasks", "Issues, projects and cycles"),
	app("notion", "Notion", "Docs", "Pages and databases"),
	app("googlecalendar", "Google Calendar", "Mail and calendar", "Events and free time"),
	app("googledrive", "Google Drive", "Docs", "Files and folders"),
	app("slack", "Slack", "Chat", "Channels and messages"),
	app("jira", "Jira", "Tasks", "Issues, boards and sprints"),
	app("figma", "Figma", "Docs", "Files and comments"),
	app("stripe", "Stripe", "Sales and money", "Payments, customers and invoices"),
	app("airtable", "Airtable", "Docs", "Bases and records"),
	app("asana", "Asana", "Tasks", "Tasks and projects"),
	app("discord", "Discord", "Chat", "Servers and messages"),
	app("dropbox", "Dropbox", "Docs", "Files and shared links"),
	app("hubspot", "HubSpot", "Sales and money", "Contacts, deals and tickets"),
	app("sentry", "Sentry", "Code", "Errors and releases"),
	app("todoist", "Todoist", "Tasks", "Tasks and reminders"),
	app("trello", "Trello", "Tasks", "Boards and cards"),
	app("outlook", "Outlook", "Mail and calendar", "Read and send email"),
	app("microsoft_teams", "Microsoft Teams", "Chat", "Chats and channels"),
	app("salesforce", "Salesforce", "Sales and money", "Accounts and opportunities"),
	app("quickbooks", "QuickBooks", "Sales and money", "Invoices and expenses"),
	app("calendly", "Calendly", "Mail and calendar", "Booked meetings"),
	app("bitbucket", "Bitbucket", "Code", "Repositories and pull requests"),
	app("supabase", "Supabase", "Code", "Projects, tables and queries"),
	app("vercel", "Vercel", "Code", "Projects, deployments and logs"),
	app("cloudflare", "Cloudflare", "Code", "Workers, zones and DNS"),
	app("gitlab", "GitLab", "Code", "Issues, merge requests and pipelines"),
	app("posthog", "PostHog", "Code", "Events, funnels and feature flags"),
	app("datadog", "Datadog", "Code", "Monitors, logs and incidents"),
	app("canva", "Canva", "Docs", "Designs and folders"),
	app("miro", "Miro", "Docs", "Boards and sticky notes"),
	app("googlesheets", "Google Sheets", "Docs", "Rows, sheets and formulas"),
	app("googledocs", "Google Docs", "Docs", "Read and write documents"),
	app("webflow", "Webflow", "Docs", "Sites and collections"),
	app("typeform", "Typeform", "Docs", "Forms and responses"),
	app("zoom", "Zoom", "Mail and calendar", "Meetings and recordings"),
	app("mailchimp", "Mailchimp", "Mail and calendar", "Audiences and campaigns"),
	app("monday", "monday.com", "Tasks", "Boards, items and updates"),
	app("clickup", "ClickUp", "Tasks", "Tasks, lists and docs"),
	app("intercom", "Intercom", "Chat", "Conversations and contacts"),
	app("zendesk", "Zendesk", "Chat", "Tickets and customers"),
	app("telegram", "Telegram", "Chat", "Chats and messages"),
	app("reddit", "Reddit", "Chat", "Posts and comments"),
	app("youtube", "YouTube", "Chat", "Videos, comments and channels"),
	app("shopify", "Shopify", "Sales and money", "Orders, products and customers"),
	app("pipedrive", "Pipedrive", "Sales and money", "Deals, people and activities"),
	app("google_analytics", "Google Analytics", "Sales and money", "Traffic and conversions"),
];

export function appNamed(id: string): App {
	const found = APPS.find((each) => each.id === id);
	if (!found) throw new Error(`No sample app is called ${id}`);
	return found;
}

export const GITHUB = appNamed("github");
export const GMAIL = appNamed("gmail");

export const WITHOUT_GMAIL = APPS.map((each) =>
	each.id === "gmail"
		? {
				...each,
				missingSetup:
					"Gmail needs a Google app of its own, and whoever runs this Ditto hasn’t added one.",
			}
		: each,
);

export const UNCONFIRMED_GMAIL = APPS.map((each) =>
	each.id === "gmail" ? { ...each, hasUnconfirmedAccess: true } : each,
);

export const CONNECTIONS: readonly AppConnection[] = [
	{
		id: "github-ada",
		app: GITHUB,
		who: "ada-lovelace",
		connectedAt: "2026-12-02T12:00:00Z",
		bots: ["Researcher", "Tester"],
		rules: [
			{ id: "comment", action: "Comment on an issue", effect: "allow" },
			{ id: "label", action: "Add labels to an issue", effect: "ask" },
			{ id: "merge", action: "Merge a pull request", effect: "deny" },
		],
	},
	{
		id: "gmail-home",
		app: GMAIL,
		who: "ada@example.com",
		connectedAt: "2026-12-03T12:00:00Z",
		bots: ["Support"],
		rules: [],
	},
	{
		id: "gmail-work",
		app: GMAIL,
		who: "ada@acme.example",
		expired: true,
		connectedAt: "2026-12-09T12:00:00Z",
		bots: ["Scheduler"],
		rules: [],
	},
	{
		id: "linear",
		app: appNamed("linear"),
		connectedAt: "2026-12-12T12:00:00Z",
		bots: [],
		rules: [],
	},
];

const names = (owner: string, list: string) => list.split(" ").map((name) => `${owner}/${name}`);
export const REPOSITORIES: readonly string[] = [
	...names(
		"acme",
		"web api billing mobile design-tokens docs infra status-page marketing-site data-pipeline auth-service search-index email-templates feature-flags release-notes sdk-js sdk-python sdk-go terraform-modules on-call",
	),
	...names(
		"ada-lovelace",
		"analytical-engine notes dotfiles blog bernoulli recipes homelab reading-list",
	),
	...names("difference-club", "website newsletter events member-list"),
];

const botApps = (
	bot: string,
	chosen: readonly string[],
	connections = CONNECTIONS,
): readonly BotApp[] =>
	connections.map((connection) => ({
		connection,
		on: connection.bots.includes(bot),
		...(connection.app.id === "github"
			? {
					repositories: {
						chosen,
						available: REPOSITORIES,
					},
				}
			: {}),
	}));

export const RESEARCHER_APPS = botApps("Researcher", ["acme/web", "acme/api", "acme/old-billing"]);
export const UNREAD_REPOSITORIES: readonly BotApp[] = RESEARCHER_APPS.map(
	({ repositories, ...app }) => ({
		...app,
		...(repositories && { repositories: { ...repositories, available: "unavailable" } }),
	}),
);
export const CUT_REPOSITORIES: readonly BotApp[] = RESEARCHER_APPS.map(
	({ repositories, ...app }) => ({
		...app,
		...(repositories && { repositories: { ...repositories, isCut: true } }),
	}),
);
export const NO_REPOSITORIES = botApps("Researcher", []);
export const OTHER_ACCOUNT = "ada@home.example";
export const SUPPORT_APPS = botApps(
	"Support",
	[],
	[
		...CONNECTIONS,
		{
			id: "gmail-other",
			app: GMAIL,
			who: OTHER_ACCOUNT,
			connectedAt: "2026-12-14T12:00:00Z",
			bots: [],
			rules: [],
		},
	],
);
export const WRITER_APPS = botApps("Writer", []);

const READ: AppUse = {
	app: GITHUB,
	who: "ada-lovelace",
	kind: "read",
	phase: "done",
	at: "9:12 AM",
	steps: ["Listed 24 open issues in acme/web", "Read #482, #479 and #465"],
};

export const USES: Record<"read" | "working" | "earlier" | "failed" | "changed", AppUse> = {
	read: READ,
	working: { ...READ, phase: "working" },
	earlier: { ...READ, phase: "earlier", steps: ["Looked again at the 24 open issues"] },
	failed: {
		app: GMAIL,
		who: "ada@acme.example",
		kind: "read",
		phase: "failed",
		at: "9:15 AM",
		steps: ["Searched for “482”, three times"],
	},
	changed: {
		...READ,
		kind: "change",
		at: "9:18 AM",
		steps: ["Commented on #482 in acme/web"],
	},
};

const EMAIL = `Hi Marco,

Thanks for your patience with this. We found why checkout failed for you on Safari 19. A change we shipped on Thursday reused a payment session after it had expired, so the last step never finished. You weren’t charged for any of the three attempts, and I’ve checked that with our payment provider.

The fix went out this morning. Before you try again, please reload the page once so your browser picks up the new version. Your cart is still there, with the 40 seats and the annual discount we agreed on.

Two more things while I have you:

1. Your invoice for November shows 19% tax. It should be 0%, since your VAT number is on file. A corrected invoice will reach you by Friday, and you don’t need to do anything.

2. You asked whether you can add seats halfway through the year. You can. We charge only for the months that are left, and they renew together with the rest.

If checkout still gives you trouble, reply here and I’ll set up the order by hand today.

Best,
Ada`;

const once = (change: AppApproval["change"]): AppApproval => ({ change, status: "pending" });

export const EMAIL_CHANGE = once({
	app: GMAIL,
	who: "ada@acme.example",
	action: "Send an email",
	effect: "change",
	content: {
		kind: "email",
		to: "marco@northwind.example",
		cc: "billing@acme.example",
		bcc: "deals@acme.example",
		subject: "Checkout on Safari is fixed, and your November invoice",
		body: EMAIL,
	},
});

export const COMMENT = once({
	app: GITHUB,
	who: "ada-lovelace",
	action: "Comment on an issue",
	effect: "change",
	content: {
		kind: "record",
		place: "acme/web",
		object: "#482",
		body: "Found it. The checkout reuses a payment session after it has expired, so Safari 19 never finishes the last step.\n\nThe fix is in #491. It asks for a new session when the old one is older than 30 minutes. I’ll close this once it’s live.",
	},
});

export const RULESET = once({
	app: GITHUB,
	who: "ada-lovelace",
	action: "Update a repository ruleset",
	effect: "unmarked",
	content: {
		kind: "record",
		place: "acme/web",
		object: "Protect main",
		groups: [
			{
				title: "Ruleset",
				fields: [
					["Ruleset ID", "482913"],
					["Target", "branch"],
					["Enforcement", "active"],
				],
			},
			{
				title: "Conditions, ref name",
				fields: [["Include", ["refs/heads/main", "refs/heads/release/*"]]],
			},
			{
				title: "Rules, pull request",
				fields: [
					["Required approving review count", 1],
					["Dismiss stale reviews on push", true],
					["Require code owner review", false],
				],
			},
			{ title: "Rules, status checks", fields: [["Required", ["check", "test", "build"]]] },
		],
		empty: ["exclude", "bypass actors"],
	},
});

export const DELETION = once({
	app: GITHUB,
	who: "ada-lovelace",
	action: "Delete a branch",
	effect: "delete",
	content: { kind: "record", place: "acme/web", object: "release/2.8" },
});

export const RELEASE = once({
	app: GITHUB,
	who: "ada-lovelace",
	action: "Create a release",
	effect: "change",
	content: {
		kind: "record",
		place: "acme/web",
		groups: [
			{ title: "Details", fields: [["Tag name", "v2.9.0"]] },
			{ title: "Not set, so the app’s default applies", fields: [["Draft", false]] },
		],
		empty: ["Name"],
		emptyDefaults: ["Discussion category name"],
		mayAddMore: true,
	},
});

export const NOT_SENT: readonly AppApproval[] = [
	{ ...COMMENT, status: "approved", tooLate: "turn-over" },
	{ ...DELETION, status: "approved", tooLate: "access-ended" },
];

export const UNCERTAIN: UncertainAppChange = {
	change: EMAIL_CHANGE.change,
	sentAt: "2:10 PM",
	risk: "trying again could send it twice.",
	status: "waiting",
};
