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

const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const bytes = (encoded: string) => Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));

/** The workspace's own key, derived from the deployment's secret, for its saved logins. */
async function loginKey(secret: string, workspaceId: string): Promise<CryptoKey> {
	const base = await crypto.subtle.importKey("raw", encoder.encode(secret), "HKDF", false, [
		"deriveKey",
	]);
	return crypto.subtle.deriveKey(
		{
			name: "HKDF",
			hash: "SHA-256",
			salt: encoder.encode(workspaceId),
			info: encoder.encode("ditto saved login"),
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
		await loginKey(secret, workspaceId),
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
		await loginKey(secret, workspaceId),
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
