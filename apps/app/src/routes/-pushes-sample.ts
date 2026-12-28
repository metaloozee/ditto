import type { ChangedFile, OpenedPullRequest, ProposedPush, WorkflowPush } from "#/lib/pushes.ts";

const changed = (path: string, added: number, removed: number): ChangedFile => ({
	path,
	added,
	removed,
});

export const PUSH: ProposedPush = {
	repository: "acme/web",
	branch: "ditto/checkout-timer",
	into: "main",
	commit: "4f2c91e07ab35d28c6f19e40b7d5832ac1e6f094",
	files: [
		changed("apps/shop/tests/checkout.test.ts", 24, 17),
		changed("apps/shop/src/checkout/timer.ts", 11, 3),
		changed("apps/shop/tests/clock.ts", 18, 0),
		changed("apps/shop/README.md", 2, 1),
	],
	title: "Fix the flaky checkout test",
	body: "checkout.test.ts failed about once in ten runs. It waited on a real 30-second timer, which could fire during the redirect.\n\nThe timer now takes its clock as an argument, and the test passes its own. 50 runs in a row passed.\n\nNothing changes for customers: the shop still uses the real clock.",
};

export const NEWER_PUSH: ProposedPush = {
	...PUSH,
	commit: "9be07d35c1f84a2e6d90b7318fa52ce4d6087b1f",
};

export const MANY_FILES: ProposedPush = {
	...PUSH,
	branch: "ditto/rename-session",
	commit: "c07ab52e913fd6480b2ac75e1f8d3694e05b7ca2",
	title: "Rename PaymentSession to CheckoutSession",
	body: "Payments and checkout used two names for the same thing. This uses CheckoutSession everywhere.\n\nIt only renames. The tests pass, and no behaviour changes.",
	files: ["cart", "checkout", "invoices", "orders", "refunds", "subscriptions"].flatMap((area) =>
		["index.ts", "session.ts", "types.ts", "events.ts", "session.test.ts", "README.md"].map(
			(name, index) => changed(`packages/payments/src/${area}/${name}`, 4 + index * 3, 2 + index),
		),
	),
};

export const WORKFLOW_PUSH: WorkflowPush = {
	workflowFiles: [".github/workflows/check.yml"],
	patch: {
		name: "checkout-timer.patch",
		bytes: 3_481,
		link: "/design/files?file=checkout-timer.patch",
	},
};

export const PULL_REQUEST: OpenedPullRequest = {
	repository: "acme/web",
	number: 214,
	title: PUSH.title,
	url: "https://github.example/acme/web/pull/214",
};

export const LONG_PULL_REQUEST: OpenedPullRequest = {
	...PULL_REQUEST,
	title:
		"Drive the checkout timer from the test’s own clock so that the redirect can’t race the 30-second payment timeout on slow machines",
};

export const OTHER_PULL_REQUEST: OpenedPullRequest = {
	repository: "acme/api",
	number: 87,
	title: MANY_FILES.title,
	url: "https://github.example/acme/api/pull/87",
};
