import { randomUUID } from "node:crypto";

import { inject } from "vite-plus/test";

import type { ModelReply } from "../auth/fake-model.ts";
import type { ChatGPTRefresh, ChatGPTRefreshPlan, ChatGPTRequest } from "../auth/fake-upstream.ts";

const control = (path: string, init?: RequestInit) =>
	fetch(`${inject("upstreamUrl")}/__chatgpt/${path}`, init);

export const SIWC_SCOPES = [
	"openid",
	"profile",
	"email",
	"offline_access",
	"resource.invoke",
	"chatgpt.tokens.use.direct",
];

export async function chatgptCredential({ expired = false } = {}) {
	const access = `at-MARKER-${randomUUID()}`;
	const refresh = `rt-MARKER-${randomUUID()}`;
	const response = await control("tokens", {
		method: "POST",
		body: JSON.stringify({ access, refresh }),
	});
	if (!response.ok) throw new Error(`Issuing ChatGPT tokens failed: ${response.status}`);
	return {
		type: "oauth",
		access,
		refresh,
		expires: expired ? Date.now() - 1000 : Date.now() + 3_600_000,
		clientId: "oaiapp_TEST_client",
		scopes: SIWC_SCOPES,
	};
}

export const markerOf = (token: string) => token.slice("xx-MARKER-".length);

export async function chatgptRefreshes(refresh: string): Promise<ChatGPTRefresh[]> {
	const all = (await (await control("refreshes")).json()) as ChatGPTRefresh[];
	const chain = new Set([refresh]);
	return all.filter((each) => {
		if (!each.presented || !chain.has(each.presented)) return false;
		if (each.issued) chain.add(each.issued.refresh);
		return true;
	});
}

export async function planNextRefresh(plan: ChatGPTRefreshPlan): Promise<void> {
	const response = await control("refresh-next", { method: "POST", body: JSON.stringify(plan) });
	if (!response.ok) throw new Error(`Planning a refresh failed: ${response.status}`);
}

export async function releaseRefresh(): Promise<void> {
	const response = await control("refresh-release", { method: "POST" });
	if (!response.ok) throw new Error(`Nothing held to release: ${response.status}`);
}

export async function chatgptRequests(token?: string): Promise<ChatGPTRequest[]> {
	const all = (await (await control("requests")).json()) as ChatGPTRequest[];
	return token === undefined ? all : all.filter((request) => request.token === token);
}

export async function replyToNextChatGPTTurn(reply: ModelReply): Promise<void> {
	const response = await control("reply-next", { method: "POST", body: JSON.stringify(reply) });
	if (!response.ok) throw new Error(`Queuing a ChatGPT reply failed: ${response.status}`);
}

export async function releaseChatGPTTurn(token: string): Promise<void> {
	const response = await control("release", { method: "POST", body: JSON.stringify({ token }) });
	if (!response.ok) throw new Error(`Releasing a ChatGPT turn failed: ${response.status}`);
}
