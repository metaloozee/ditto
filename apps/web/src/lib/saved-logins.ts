import { exactHost } from "./hosts.ts";

/** What the owner saves for one site, which only the Workspace object ever opens. */
export interface Login {
	username: string;
	password: string;
}

/** A login as the Workspace object keeps it: sealed to its workspace and its origin. */
export interface SealedLogin {
	origin: string;
	savedAt: string;
	iv: string;
	sealed: string;
}

/**
 * `value` as one exact https origin, `https://host`, or null: no port, path, query, fragment,
 * user or wildcard, so a login fills only on the one site it was saved for.
 */
export function exactOrigin(value: unknown): string | null {
	if (typeof value !== "string" || !URL.canParse(value)) return null;
	const url = new URL(value);
	const host = exactHost(url.hostname);
	if (url.protocol !== "https:" || host === null) return null;
	if (`https://${host}` !== value.toLowerCase().replace(/\/$/, "")) return null;
	return `https://${host}`;
}

const encoder = new TextEncoder();

/** `bytes` as base64, a chunk at a time, so a large sealed value doesn't overflow the call stack. */
export function base64(bytes: Uint8Array): string {
	let text = "";
	for (let at = 0; at < bytes.length; at += 0x8000) {
		text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
	}
	return btoa(text);
}
export const bytes = (encoded: string) =>
	Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));

/**
 * The workspace's own key for `purpose`, derived from the deployment's secret: one for its saved
 * logins, another for its site sessions, so neither opens the other.
 */
export async function workspaceKey(
	secret: string,
	workspaceId: string,
	purpose: "ditto saved login" | "ditto site sessions",
): Promise<CryptoKey> {
	const base = await crypto.subtle.importKey("raw", encoder.encode(secret), "HKDF", false, [
		"deriveKey",
	]);
	return crypto.subtle.deriveKey(
		{
			name: "HKDF",
			hash: "SHA-256",
			salt: encoder.encode(workspaceId),
			info: encoder.encode(purpose),
		},
		base,
		{ name: "AES-GCM", length: 256 },
		false,
		["encrypt", "decrypt"],
	);
}

/** Seals `login` for `origin` in workspace `workspaceId`; it opens only for that pair. */
export async function seal(
	secret: string,
	workspaceId: string,
	origin: string,
	login: Login,
): Promise<SealedLogin> {
	const iv = crypto.getRandomValues(new Uint8Array(12));
	const sealed = await crypto.subtle.encrypt(
		{ name: "AES-GCM", iv, additionalData: encoder.encode(origin) },
		await workspaceKey(secret, workspaceId, "ditto saved login"),
		encoder.encode(JSON.stringify([login.username, login.password])),
	);
	return {
		origin,
		savedAt: new Date().toISOString(),
		iv: base64(iv),
		sealed: base64(new Uint8Array(sealed)),
	};
}

/** Opens `kept`, which throws unless it was sealed in `workspaceId` for its own origin. */
export async function unseal(
	secret: string,
	workspaceId: string,
	kept: SealedLogin,
): Promise<Login> {
	const opened = await crypto.subtle.decrypt(
		{ name: "AES-GCM", iv: bytes(kept.iv), additionalData: encoder.encode(kept.origin) },
		await workspaceKey(secret, workspaceId, "ditto saved login"),
		bytes(kept.sealed),
	);
	const parsed: unknown = JSON.parse(new TextDecoder().decode(opened));
	if (
		!Array.isArray(parsed) ||
		parsed.length !== 2 ||
		!parsed.every((v) => typeof v === "string")
	) {
		throw new Error("A saved login opened to something else");
	}
	const [username, password] = parsed as [string, string];
	return { username, password };
}
