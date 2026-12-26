import { randomUUID } from "node:crypto";

import { inject } from "vite-plus/test";

import type { Said } from "../auth/fake-model.ts";
import type {
	OpenCodeApi,
	OpenCodeFault,
	OpenCodeReply,
	OpenCodeRequest,
} from "../auth/fake-upstream.ts";

const control = (path: string, init?: RequestInit) =>
	fetch(`${inject("upstreamUrl")}/__opencode/${path}`, init);

export async function openCodeKey(): Promise<string> {
	const key = `sk-oc-MARKER-${randomUUID()}`;
	const response = await control("keys", { method: "POST", body: JSON.stringify({ key }) });
	if (!response.ok) throw new Error(`Issuing an OpenCode key failed: ${response.status}`);
	return key;
}

export async function failNextOpenCodeRequest(key: string, fault: OpenCodeFault): Promise<void> {
	const response = await control("fail-next", {
		method: "POST",
		body: JSON.stringify({ ...fault, key }),
	});
	if (!response.ok) throw new Error(`Queuing an OpenCode fault failed: ${response.status}`);
}

export async function replyToNextOpenCodeTurn(reply: OpenCodeReply): Promise<void> {
	const response = await control("reply-next", { method: "POST", body: JSON.stringify(reply) });
	if (!response.ok) throw new Error(`Queuing an OpenCode reply failed: ${response.status}`);
}

export async function releaseOpenCodeTurn(key: string): Promise<void> {
	const response = await control("release", { method: "POST", body: JSON.stringify({ key }) });
	if (!response.ok) throw new Error(`Releasing an OpenCode turn failed: ${response.status}`);
}

export async function openCodeTurnHungUp(key: string): Promise<boolean> {
	const keys = (await (await control("hung-up")).json()) as string[];
	return keys.includes(key);
}

const requests = async () => (await (await control("requests")).json()) as OpenCodeRequest[];

export async function openCodeRequests(key?: string) {
	return (await requests())
		.filter((request) => key === undefined || request.key === key)
		.map(({ key, model }) => ({ key, model }));
}

export async function openCodeApis(key: string): Promise<OpenCodeApi[]> {
	return (await requests()).filter((request) => request.key === key).map(({ api }) => api);
}

export async function openCodeAsked(key?: string): Promise<(string | null)[]> {
	return (await requests())
		.filter((request) => key === undefined || request.key === key)
		.map(({ asked }) => asked);
}

export async function openCodeConversations(key: string): Promise<Said[][]> {
	return (await requests()).filter((request) => request.key === key).map(({ said }) => said);
}

export async function openCodeTools(key: string): Promise<string[][]> {
	return (await requests()).filter((request) => request.key === key).map(({ tools }) => tools);
}

export async function failOpenCode(key: string, fault: OpenCodeFault): Promise<void> {
	const response = await control("fault", {
		method: "POST",
		body: JSON.stringify({ ...fault, key }),
	});
	if (!response.ok) throw new Error(`Setting an OpenCode fault failed: ${response.status}`);
}

export async function clearOpenCodeFault(key: string): Promise<void> {
	const response = await control("fault", { method: "DELETE", body: JSON.stringify({ key }) });
	if (!response.ok) throw new Error(`Clearing an OpenCode fault failed: ${response.status}`);
}
