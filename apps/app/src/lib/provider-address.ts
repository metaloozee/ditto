import type { ProviderKind } from "./model-connections.ts";

export const FIXED_ADDRESSES: Record<Exclude<ProviderKind, "custom">, string> = {
	openai: "https://api.openai.com/v1",
	openrouter: "https://openrouter.ai/api/v1",
	opencode: "https://opencode.ai/inference/openai/v1",
};

const PRIVATE_NAME = /(?:^|\.)(?:localhost|localdomain|local|internal|home\.arpa)$/;
const IPV4 = /^\d+\.\d+\.\d+\.\d+$/;

const nameOf = ({ hostname }: URL) => hostname.replace(/\.+$/, "");

function isPublic(url: URL, ownOrigin: string): boolean {
	const name = nameOf(url);
	return (
		url.protocol === "https:" &&
		!url.username &&
		!url.password &&
		name.includes(".") &&
		!IPV4.test(name) &&
		!name.startsWith("[") &&
		!PRIVATE_NAME.test(name) &&
		name !== nameOf(new URL(ownOrigin))
	);
}

export function baseAddress(typed: string, ownOrigin: string): string | null {
	if (!URL.canParse(typed)) return null;
	const url = new URL(typed);
	return isPublic(url, ownOrigin) ? `${url.origin}${url.pathname.replace(/\/+$/, "")}` : null;
}

export function belongsTo(requested: string, address: string, ownOrigin: string): boolean {
	const url = new URL(requested);
	const base = new URL(address);
	return (
		isPublic(url, ownOrigin) &&
		url.origin === base.origin &&
		url.pathname.startsWith(`${base.pathname.replace(/\/+$/, "")}/`)
	);
}
