import { useState } from "react";

import { BotApps, LoadingBotApps, UnreadBotApps } from "#/components/bot-apps.tsx";
import type { BotApp } from "#/lib/apps.ts";
import type { ModelAccess } from "#/lib/model-access.ts";

import { REPOSITORIES } from "./-apps-sample.ts";

export const PREVIEW_ACCESS: ModelAccess = {
	connections: [
		{
			id: "oc",
			kind: "opencode",
			name: "OpenCode",
			url: "https://opencode.ai/inference/openai/v1",
			models: [
				{ id: "Model A", contextWindow: 128_000 },
				{ id: "Model B", contextWindow: 128_000 },
			],
		},
	],
};
export function BotAppsPreview({
	bot,
	read: readAtFirst = "ready",
	start,
	onOpenApps,
}: {
	bot: string;
	read?: "loading" | "unread" | "ready";
	start: readonly BotApp[];
	onOpenApps: () => void;
}) {
	const [read, setRead] = useState(readAtFirst);
	const [apps, setApps] = useState(start);
	const change = async (id: string, next: (app: BotApp) => BotApp) => {
		setApps((was) => was.map((app) => (app.connection.id === id ? next(app) : app)));
		return undefined;
	};
	if (read === "loading") return <LoadingBotApps bot={bot} />;
	if (read === "unread") return <UnreadBotApps bot={bot} onReload={() => setRead("ready")} />;
	return (
		<BotApps
			bot={bot}
			apps={apps}
			initialOpen
			onSwitch={(id, on) => change(id, (app) => ({ ...app, on }))}
			onRepository={(id, name, on) =>
				change(id, (app) => {
					if (!app.repositories) return app;
					const others = app.repositories.chosen.filter((each) => each !== name);
					return {
						...app,
						repositories: { ...app.repositories, chosen: on ? [...others, name] : others },
					};
				})
			}
			onReloadRepositories={(id) =>
				void change(id, ({ repositories, ...app }) => ({
					...app,
					...(repositories && { repositories: { ...repositories, available: REPOSITORIES } }),
				}))
			}
			onOpenApps={onOpenApps}
		/>
	);
}
