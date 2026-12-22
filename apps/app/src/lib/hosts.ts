const HOST =
	/^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/;

/** `value` as a normalized exact host name, or null if it isn't one. */
export function exactHost(value: unknown): string | null {
	const name = typeof value === "string" ? value.trim().toLowerCase() : "";
	return HOST.test(name) ? name : null;
}
