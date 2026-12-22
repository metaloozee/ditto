const HOST =
	/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

export function exactHost(value: unknown): string | null {
	const name = typeof value === "string" ? value.trim().toLowerCase() : "";
	return HOST.test(name) ? name : null;
}

export function siteTyped(text: string): string | null {
	const typed = text.trim();
	const address = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`;
	const host = URL.canParse(address) ? exactHost(new URL(address).hostname) : null;
	return host?.includes(".") ? host : null;
}
