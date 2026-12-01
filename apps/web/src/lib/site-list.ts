// A pasted list of sites, read by the bot's model into exact hosts for the owner to confirm
// (ADR-0014). Nothing here allows a site: the owner sees and confirms the hosts first.

import type { ReadSiteList } from "../workspace-rpc.ts";
import { exactHost } from "./hosts.ts";

/** The most sites one reading answers, the approved list's own cap. */
const MOST = 200;

/** What the bot's model is asked to do with the owner's words. */
export const READ_SITE_LIST = `The owner pasted the sites they want their shared computer to reach. Its filter matches exact host names, so read their words into exact hosts. A URL gives its host. A service's name gives the hosts it needs to load and to sign in, such as mail.google.com and accounts.google.com for Gmail. Answer with JSON only, in this shape: {"hosts": ["exact host names"], "unread": ["the parts you couldn't read as a site"]}`;

const strings = (value: unknown) =>
	Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : [];

/**
 * The model's `answer` as exact hosts, each once, and what it couldn't read; a host the server
 * wouldn't take is unread too. Null when the answer holds no reading at all.
 */
export function readSiteList(answer: string): ReadSiteList | null {
	// Models wrap JSON in prose or a fence: the reading is the outermost object.
	const start = answer.indexOf("{");
	const end = answer.lastIndexOf("}");
	if (start === -1 || end < start) return null;
	let read: unknown;
	try {
		read = JSON.parse(answer.slice(start, end + 1));
	} catch {
		return null;
	}
	if (typeof read !== "object" || read === null) return null;
	const { hosts, unread } = read as Record<string, unknown>;
	const exact = new Set<string>();
	const notHosts: string[] = [];
	for (const host of strings(hosts)) {
		const name = exactHost(host);
		if (name === null) notHosts.push(host);
		else exact.add(name);
	}
	return { hosts: [...exact].slice(0, MOST), unread: [...strings(unread), ...notHosts] };
}
