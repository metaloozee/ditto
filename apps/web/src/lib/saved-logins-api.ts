// The browser's side of the owner's saved logins: their origins, saving one and removing one.
// The login itself is sent once, when saved, and never comes back.
import * as z from "zod/mini";

import { fetchParsed } from "./fetch-parsed.ts";

export interface SavedLogin {
	origin: string;
	savedAt: string;
}

const loginsPath = (workspaceId: string) => `/api/workspaces/${workspaceId}/logins`;

const listSchema = z.object({
	logins: z.array(z.object({ origin: z.string(), savedAt: z.string() })),
});

/** The origins the owner saved a login for; null when they couldn't be read. */
export async function savedLogins(workspaceId: string): Promise<SavedLogin[] | null> {
	const listed = await fetchParsed(loginsPath(workspaceId), { cache: "no-store" }, listSchema);
	return listed?.logins ?? null;
}

/** Saves a login for one exact origin. Answers why it wasn't saved, or nothing once it was. */
export async function saveLogin(
	workspaceId: string,
	login: { origin: string; username: string; password: string },
): Promise<string | void> {
	const response = await fetch(loginsPath(workspaceId), {
		method: "PUT",
		headers: { "content-type": "application/json" },
		body: JSON.stringify(login),
	}).catch(() => null);
	if (response?.ok) return;
	if (response?.status === 400) return "Use the site’s address, like https://accounts.example.com.";
	return "The login wasn’t saved. Try again.";
}

/** Removes the login saved for `origin`. Answers why it wasn't removed, or nothing once it was. */
export async function removeLogin(workspaceId: string, origin: string): Promise<string | void> {
	const response = await fetch(`${loginsPath(workspaceId)}/${encodeURIComponent(origin)}`, {
		method: "DELETE",
	}).catch(() => null);
	if (response?.ok || response?.status === 404) return;
	return "The login is still saved. Try again.";
}

/**
 * What the owner typed as a site, as the one origin a login is saved for: `accounts.example.com`
 * and `https://accounts.example.com/signin` both name `https://accounts.example.com`.
 */
export function originOf(typed: string): string | null {
	const text = typed.trim();
	if (!text) return null;
	const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
	if (!URL.canParse(withScheme)) return null;
	const url = new URL(withScheme);
	return url.protocol === "https:" && url.hostname.includes(".") ? url.origin : null;
}
