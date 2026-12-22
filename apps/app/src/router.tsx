import { createRouter } from "@tanstack/react-router";

import { routeTree } from "./routeTree.gen";

/** The team timeline's own URL, which the home page shows as its `view=timeline`. */
const TIMELINE = "/timeline";

export function getRouter() {
	return createRouter({
		routeTree,
		scrollRestoration: true,
		// One page holds every bot's conversation and the timeline, so moving between them keeps
		// the conversations open; the timeline still has a URL of its own to link and reload.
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
}

declare module "@tanstack/react-router" {
	interface Register {
		router: ReturnType<typeof getRouter>;
	}
}
