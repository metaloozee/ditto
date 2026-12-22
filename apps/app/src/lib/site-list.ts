import type { ReadSiteList } from "../workspace-rpc.ts";
import { exactHost } from "./hosts.ts";

const MOST = 200;

export const READ_SITE_LIST = `The owner pasted the sites they want their shared computer to reach. Its filter matches exact host names, so read their words into exact hosts. A URL gives its host. A service's name gives the hosts it needs to load and to sign in, such as mail.google.com and accounts.google.com for Gmail. Answer with JSON only, in this shape: {"hosts": ["exact host names"], "unread": ["the parts you couldn't read as a site"]}`;

const strings = (value: unknown) =>
	Array.isArray(value) ? value.filter((each): each is string => typeof each === "string") : [];

export function readSiteList(answer: string): ReadSiteList | null {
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
