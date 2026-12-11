import { base64, bytes, workspaceKey } from "./saved-logins.ts";

/**
 * A cookie as Chrome's `Storage.getCookies` reports it. Only these fields go back in through
 * `Storage.setCookies`; the rest of what Chrome reports is dropped.
 */
export interface Cookie {
	name: string;
	value: string;
	domain: string;
	path?: string;
	expires?: number;
	secure?: boolean;
	httpOnly?: boolean;
	sameSite?: string;
	priority?: string;
	sourceScheme?: string;
	sourcePort?: number;
	partitionKey?: unknown;
}

const KEPT = [
	"path",
	"expires",
	"secure",
	"httpOnly",
	"sameSite",
	"priority",
	"sourceScheme",
	"sourcePort",
	"partitionKey",
] as const;

/** The most cookies kept at once, well above what one browser profile holds in practice. */
const MAX_COOKIES = 5_000;

/**
 * The browser's cookies as they can be set again in the next instance, or null when `reported`
 * isn't a list of them. One past its expiry isn't kept. A session cookie is, as the #37 trial kept
 * them, without the `expires: -1` Chrome reports for it, which would expire it when set back.
 */
export function readCookies(reported: unknown, now = Date.now()): Cookie[] | null {
	if (!Array.isArray(reported) || reported.length > MAX_COOKIES) return null;
	const kept: Cookie[] = [];
	for (const each of reported) {
		if (typeof each !== "object" || each === null) return null;
		const cookie = each as Record<string, unknown>;
		const { name, value, domain, expires, session } = cookie;
		if (typeof name !== "string" || typeof value !== "string" || typeof domain !== "string") {
			return null;
		}
		const lasting = typeof expires === "number" && expires > 0;
		if (lasting && expires <= now / 1000) continue;
		const read: Cookie = { name, value, domain };
		for (const field of KEPT) {
			if (cookie[field] !== undefined) Object.assign(read, { [field]: cookie[field] });
		}
		if (session === true || !lasting) delete read.expires;
		kept.push(read);
	}
	return kept;
}

/** The sites `cookies` sign in to, by the cookie's domain without its leading dot, sorted. */
export const sitesOf = (cookies: Cookie[]) =>
	[...new Set(cookies.map(({ domain }) => domain.replace(/^\./, "")))].sort();

/** The owner's site sessions as the Workspace object keeps them, sealed to its workspace. */
export interface SealedSessions {
	savedAt: string;
	/** The sites they sign in to, which the owner sees; never the cookies themselves. */
	sites: string[];
	iv: string;
	sealed: string;
}

const encoder = new TextEncoder();
const PURPOSE = "ditto site sessions";

export async function sealSessions(
	secret: string,
	workspaceId: string,
	cookies: Cookie[],
): Promise<SealedSessions> {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const sealed = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv },
		await workspaceKey(secret, workspaceId, PURPOSE),
		encoder.encode(JSON.stringify(cookies)),
	);
	return {
		savedAt: new Date().toISOString(),
		sites: sitesOf(cookies),
		iv: base64(iv),
		sealed: base64(new Uint8Array(sealed)),
	};
}

/** Opens `kept`, every cookie it holds, which throws unless it was sealed in `workspaceId`. */
export async function unsealSessions(
	secret: string,
	workspaceId: string,
	kept: SealedSessions,
): Promise<Cookie[]> {
	const opened = await crypto.subtle.decrypt(
		{ name: "AES-GCM", iv: bytes(kept.iv) },
		await workspaceKey(secret, workspaceId, PURPOSE),
		bytes(kept.sealed),
	);
	// Read as of the epoch, so nothing is dropped as expired here: the browser drops what is.
	const cookies = readCookies(JSON.parse(new TextDecoder().decode(opened)), 0);
	if (!cookies) throw new Error("Saved site sessions opened to something else");
	return cookies;
}
