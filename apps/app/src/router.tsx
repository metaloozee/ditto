import { createRouter } from "@tanstack/react-router";

import { followAccount } from "#/lib/known-account.ts";

import { routeTree } from "./routeTree.gen";

const TIMELINE = "/timeline";

export function getRouter() {
	const router = createRouter({
		routeTree,
		scrollRestoration: true,
		rewrite: {
			input: ({ url }) => {
				if (url.pathname !== TIMELINE) return undefined;
				const home = new URL(url);
				home.pathname = "/";
				home.searchParams.set("view", "timeline");
				return home;
			},
			output: ({ url }) => {
				if (url.pathname !== "/" || url.searchParams.get("view") !== "timeline") return undefined;
				const timeline = new URL(url);
				timeline.pathname = TIMELINE;
				timeline.searchParams.delete("view");
				return timeline;
			},
		},
	});
	followAccount({
		rendered: () =>
			router.state.matches.find((match) => match.routeId === "/_account")?.context.account,
		changed: () => void router.invalidate(),
	});
	return router;
}

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof getRouter>;
	}
}
