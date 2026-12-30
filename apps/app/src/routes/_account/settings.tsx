import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import {
	LINK_OUTCOMES,
	linkOutcomeToast,
	METHOD_KEYS,
	SETTINGS_SECTIONS,
	SettingsView,
	type LinkOutcome,
	type Method,
	type SettingsSection,
} from "#/components/account.tsx";
import { ActionRulesSection } from "#/components/action-rules.tsx";
import { ApprovedSitesSection } from "#/components/approved-sites.tsx";
import { oneOf, PROVIDERS, type Provider } from "#/components/auth.tsx";
import { IdleBotsSection, lastTidiedOf } from "#/components/idle-bots.tsx";
import { ModelConnections } from "#/components/model-connections.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { AllSchedules } from "#/components/schedules.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { usePolling } from "#/hooks/use-polling.ts";
import { useTeamSchedules } from "#/hooks/use-schedules.tsx";
import { actionRules, addActionRule, removeActionRule } from "#/lib/action-rules-api.ts";
import {
	allowSite,
	approvedSites,
	leaveEverySite,
	removeSite,
	removeSiteSet,
} from "#/lib/approved-sites-api.ts";
import { authClient, useSignOut } from "#/lib/auth-client.ts";
import { resendAtFrom, sendLinkEmailCode } from "#/lib/email-code-client.ts";
import {
	accessOf,
	checkConnection,
	checkKey,
	chooseDefaultPair,
	connectProvider,
	disconnectModel,
	getIdleBots,
	getModelAccess,
	letIdleBotsTidy,
	listModels,
	type Refused,
	saveConnection,
} from "#/lib/model-access-api.ts";
import type { Pair } from "#/lib/model-access.ts";
import { providerName } from "#/lib/model-connections.ts";
import { openWorkspace } from "#/lib/workspace.ts";
import type { ActionRule, ApprovedSites } from "#/workspace-rpc.ts";

const SITES_POLL_MS = 10_000;

type SettingsSearch = { section?: SettingsSection; outcome?: LinkOutcome; method?: Method };

export const Route = createFileRoute("/_account/settings")({
	head: () => ({ meta: [{ title: "Settings · Ditto" }] }),
	validateSearch: (search): SettingsSearch => ({
		section: oneOf(SETTINGS_SECTIONS, search.section) ?? (search.method ? "account" : undefined),
		outcome: search.error ? oauthLinkOutcome(search.error) : oneOf(LINK_OUTCOMES, search.outcome),
		method: oneOf(METHOD_KEYS, search.method),
	}),
	loader: async () => {
		const [access, idleBots, workspace] = await Promise.all([
			getModelAccess(),
			getIdleBots(),
			openWorkspace(),
		]);
		return { access, idleBots, workspaceId: workspace.workspaceId };
	},
	component: Settings,
});

function oauthLinkOutcome(error: unknown): LinkOutcome {
	switch (error) {
		case "access_denied":
			return "cancelled";
		case "email_does_not_match":
		case "email_not_verified":
		case "email_not_found":
			return "email-mismatch";
		case "account_already_linked_to_different_user":
			return "linked-elsewhere";
		default:
			return "interrupted";
	}
}

function failureOf(refused: Refused) {
	if ("failure" in refused) return refused.failure;
	toast({
		id: "notice-model-connection",
		state: "error",
		message: "Nothing was saved",
		description: refused.unsent,
	});
	return "unsent" as const;
}

function Settings() {
	const { account } = Route.useRouteContext();
	const { section, outcome, method } = Route.useSearch();
	const { access: modelAccess, idleBots, workspaceId } = Route.useLoaderData();
	const navigate = useNavigate();
	const router = useRouter();
	const signOut = useSignOut();
	const [idleOn, setIdleOn] = useState(idleBots.on);
	const [rules, setRules] = useState<ActionRule[] | null>([]);
	const reloadRules = async () => setRules(await actionRules(workspaceId));
	useEffect(() => {
		let current = true;
		void actionRules(workspaceId).then((listed) => current && setRules(listed));
		return () => {
			current = false;
		};
	}, [workspaceId]);

	const [sites, setSites] = useState<ApprovedSites | null>();
	const { readNow: readSites } = usePolling({
		read: () => approvedSites(workspaceId),
		onAnswer: setSites,
		onNoAnswer: () => setSites((shown) => shown ?? null),
		everyMs: SITES_POLL_MS,
		subject: workspaceId,
	});
	const schedules = useTeamSchedules(workspaceId, section === "schedules");
	async function thenReadSites(change: Promise<string | undefined>) {
		const refused = await change;
		await readSites();
		return refused;
	}

	async function chooseIdle(on: boolean) {
		setIdleOn(on);
		const refused = await letIdleBotsTidy(on);
		if (refused) {
			setIdleOn(!on);
			toast({
				id: "notice-idle-bots",
				state: "error",
				message: "Idle bots didn’t change",
				description: refused,
			});
		}
		await router.invalidate();
	}

	async function chooseDefault(pair: Pair) {
		const refused = await chooseDefaultPair(pair);
		if (refused) {
			toast({
				id: "notice-default-model",
				state: "error",
				message: "The default model didn’t change",
				description: refused,
			});
		}
		await router.invalidate();
	}

	async function disconnect(connectionId: string) {
		const name = modelAccess.connections.find((each) => each.id === connectionId)?.name;
		const refused = await disconnectModel(connectionId);
		if (refused) {
			toast({
				id: "notice-disconnect",
				state: "error",
				message: "The connection is still there",
				description: refused,
			});
		} else toast(`${name} is disconnected`);
		await router.invalidate();
	}

	useEffect(() => {
		if (!outcome || !method) return;
		if (outcome !== "linked" || account.methods.includes(method)) {
			toast(linkOutcomeToast(outcome, method, account.email));
		}
		void navigate({ to: "/settings", search: { section: "account" }, replace: true });
	}, [outcome, method, navigate, account.email, account.methods]);

	async function linkProvider(provider: Provider) {
		try {
			const { error } = await authClient.linkSocial({
				provider,
				callbackURL: `/settings?outcome=linked&method=${provider}`,
				errorCallbackURL: `/settings?method=${provider}`,
			});
			if (!error) return;
		} catch {}
		toast(linkOutcomeToast("interrupted", provider, account.email));
	}

	async function linkEmail() {
		const result = await sendLinkEmailCode();
		if (result.ok || result.error.code === "CODE_RECENTLY_SENT") {
			await navigate({ to: "/settings/verify-email", state: { resendAt: resendAtFrom(result) } });
			return;
		}
		if (result.error.code === "INVALID_EMAIL") {
			const linked = account.methods.flatMap((method) =>
				method === "email" ? [] : [PROVIDERS[method].name],
			);
			toast({
				id: "notice-email-unsupported",
				state: "error",
				message: "Email sign-in isn’t available",
				description: `Codes can’t be sent to ${account.email}. Keep signing in with ${linked.join(" or ")}.`,
			});
			return;
		}
		toast({
			id: "notice-delivery-failed",
			state: "error",
			message: "We couldn’t send your code",
			description: "Wait a moment, then try again.",
		});
	}

	return (
		<SettingsView
			account={account}
			section={section}
			onLink={(next) => void (next === "email" ? linkEmail() : linkProvider(next))}
			onSignOut={() => void signOut()}
			panels={{
				models: (
					<>
						<ModelConnections
							{...accessOf(modelAccess)}
							defaultModel={modelAccess.defaultPair ?? undefined}
							onDefaultModelChange={(pair) => void chooseDefault(pair)}
							onCheckKey={async (access) => {
								const answer = await checkKey(access);
								return "accepted" in answer ? answer : failureOf(answer);
							}}
							onConnect={async (asked) => {
								const refused = await connectProvider(asked);
								if (refused) return failureOf(refused);
								await router.invalidate();
								const name = providerName(asked.kind, asked.url);
								toast({ message: `${name} is connected`, state: "success" });
							}}
							onListModels={listModels}
							onSave={async (id, edit) => {
								const refused = await saveConnection(id, edit);
								if (refused) return failureOf(refused);
								await router.invalidate();
							}}
							onCheck={async (id) => {
								await checkConnection(id);
								await router.invalidate();
							}}
							onDisconnect={disconnect}
						/>
						<IdleBotsSection
							on={idleOn}
							onChange={(on) => void chooseIdle(on)}
							lastTidied={idleBots.last && lastTidiedOf(idleBots.last)}
						/>
					</>
				),
				rules: (
					<ActionRulesSection
						rules={rules && rules.filter((rule) => rule.kind === "shell")}
						onAdd={async (rule) => {
							const refused = await addActionRule(workspaceId, rule);
							if (!refused) await reloadRules();
							return refused;
						}}
						onRemove={async (id) => {
							const refused = await removeActionRule(workspaceId, id);
							if (refused) {
								toast({
									id: "notice-remove-rule",
									state: "error",
									message: "The rule is still there",
									description: refused,
								});
							}
							await reloadRules();
						}}
					/>
				),
				sites: (
					<ApprovedSitesSection
						sites={sites}
						onAdd={(host) => thenReadSites(allowSite(workspaceId, host))}
						onRemoveSite={(host) => thenReadSites(removeSite(workspaceId, host))}
						onRemoveSet={(id) => thenReadSites(removeSiteSet(workspaceId, id))}
						onLeaveEverySite={() => thenReadSites(leaveEverySite(workspaceId))}
					/>
				),
				schedules: (
					<>
						<PageHeader title="Schedules" />
						<AllSchedules
							read={schedules.read}
							doors={schedules.doors}
							onRetry={schedules.retry}
							here={schedules.here}
							now={schedules.now}
						/>
						{schedules.sheets}
					</>
				),
			}}
		/>
	);
}
