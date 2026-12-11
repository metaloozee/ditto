import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import {
	LINK_OUTCOMES,
	linkOutcomeToast,
	METHOD_KEYS,
	SettingsView,
	type LinkOutcome,
	type Method,
} from "#/components/account.tsx";
import { ActionRulesSection } from "#/components/action-rules.tsx";
import { oneOf, PROVIDERS, type Provider } from "#/components/auth.tsx";
import { IdleBotsSection, lastTidiedOf } from "#/components/idle-bots.tsx";
import { ModelAccessSection } from "#/components/model-access.tsx";
import { SavedLoginsSection } from "#/components/saved-logins.tsx";
import { toast } from "#/components/ui/toast.tsx";
import { actionRules, addActionRule, removeActionRule } from "#/lib/action-rules-api.ts";
import { authClient, useSignOut } from "#/lib/auth-client.ts";
import { resendAtFrom, sendLinkEmailCode } from "#/lib/email-code-client.ts";
import {
	accessOf,
	checkConnection,
	chooseDefaultPair,
	connectOpenCodeKey,
	disconnectModel,
	getChatGPTOffered,
	getIdleBots,
	getModelAccess,
	letIdleBotsTidy,
} from "#/lib/model-access-api.ts";
import { OPENCODE_MODELS } from "#/lib/model-access.ts";
import { removeLogin, saveLogin, savedLogins, type SavedLogin } from "#/lib/saved-logins-api.ts";
import { openWorkspace } from "#/lib/workspace.ts";
import type { ActionRule } from "#/workspace-rpc.ts";

type SettingsSearch = { outcome?: LinkOutcome; method?: Method };

export const Route = createFileRoute("/_account/settings")({
	head: () => ({ meta: [{ title: "Settings · Ditto" }] }),
	validateSearch: (search): SettingsSearch => ({
		outcome: search.error ? oauthLinkOutcome(search.error) : oneOf(LINK_OUTCOMES, search.outcome),
		method: oneOf(METHOD_KEYS, search.method),
	}),
	loader: async () => {
		const [access, chatgptOffered, idleBots, workspace] = await Promise.all([
			getModelAccess(),
			getChatGPTOffered(),
			getIdleBots(),
			openWorkspace(),
		]);
		return { access, chatgptOffered, idleBots, workspaceId: workspace.workspaceId };
	},
	component: Settings,
});

function showChatGPTImport() {
	toast({
		id: "chatgpt-import",
		state: "info",
		message: "Import your ChatGPT sign-in",
		description: `On your computer, set DITTO_COOKIE to your signed-in session cookie and run pnpm chatgpt:import ${window.location.origin} from the Ditto repository.`,
	});
}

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

function Settings() {
	const { account } = Route.useRouteContext();
	const { outcome, method } = Route.useSearch();
	const { access: modelAccess, chatgptOffered, idleBots, workspaceId } = Route.useLoaderData();
	const navigate = useNavigate();
	const router = useRouter();
	const signOut = useSignOut();
	// The switch moves at once; a refusal puts it back.
	const [idleOn, setIdleOn] = useState(idleBots.on);
	// Read in the browser, from the workspace itself; undefined until they arrive.
	const [logins, setLogins] = useState<SavedLogin[] | null>();
	const reloadLogins = async () => setLogins(await savedLogins(workspaceId));
	const [rules, setRules] = useState<ActionRule[] | null>([]);
	const reloadRules = async () => setRules(await actionRules(workspaceId));
	useEffect(() => {
		let current = true;
		void savedLogins(workspaceId).then((listed) => current && setLogins(listed));
		void actionRules(workspaceId).then((listed) => current && setRules(listed));
		return () => {
			current = false;
		};
	}, [workspaceId]);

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

	// A linking outcome shows once as a toast, then leaves the URL.
	useEffect(() => {
		if (!outcome || !method) return;
		if (outcome !== "linked" || account.methods.includes(method)) {
			toast(linkOutcomeToast(outcome, method, account.email));
		}
		void navigate({ to: "/settings", replace: true });
	}, [outcome, method, navigate, account.email, account.methods]);

	async function linkProvider(provider: Provider) {
		try {
			const { error } = await authClient.linkSocial({
				provider,
				callbackURL: `/settings?outcome=linked&method=${provider}`,
				errorCallbackURL: `/settings?method=${provider}`,
			});
			if (!error) return;
		} catch {
			// The request failed before the provider could open.
		}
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
			onLink={(next) => void (next === "email" ? linkEmail() : linkProvider(next))}
			onSignOut={() => void signOut()}
			modelAccess={
				<>
					<ModelAccessSection
						access={accessOf(modelAccess)}
						chatgptOffered={chatgptOffered}
						opencodeModels={OPENCODE_MODELS}
						defaultPair={modelAccess.defaultPair ?? undefined}
						onDefaultPairChange={async (pair) => {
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
						}}
						onConnectKey={async (key, model) => {
							const refused = await connectOpenCodeKey(key, model);
							if (!refused) await router.invalidate();
							return refused;
						}}
						onDisconnect={async (connectionId) => {
							const refused = await disconnectModel(connectionId);
							if (refused) {
								toast({
									id: "notice-disconnect",
									state: "error",
									message: "The connection is still there",
									description: refused,
								});
							}
							await router.invalidate();
						}}
						onCheck={async (connectionId) => {
							await checkConnection(connectionId);
							await router.invalidate();
						}}
						onConnectChatGPT={showChatGPTImport}
						onReconnect={showChatGPTImport}
					/>
					<IdleBotsSection
						on={idleOn}
						onChange={(on) => void chooseIdle(on)}
						lastTidied={idleBots.last && lastTidiedOf(idleBots.last)}
					/>
					<SavedLoginsSection
						logins={logins === undefined ? [] : logins}
						onSave={async (login) => {
							const refused = await saveLogin(workspaceId, login);
							if (!refused) await reloadLogins();
							return refused;
						}}
						onRemove={async (origin) => {
							const refused = await removeLogin(workspaceId, origin);
							if (refused) {
								toast({
									id: "notice-remove-login",
									state: "error",
									message: "The login is still saved",
									description: refused,
								});
							}
							await reloadLogins();
						}}
					/>
					<ActionRulesSection
						rules={rules}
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
				</>
			}
		/>
	);
}
