// The bot's model reads a pasted list into sites; what it answers is read here into exact hosts
// before the owner sees them (#51).
import { describe, expect, it } from "vite-plus/test";

import { readSiteList } from "../src/lib/site-list.ts";

describe("reading the model's answer to a pasted list", () => {
	it("takes the JSON out of prose or a fence, normalizing each host once", () => {
		const answer =
			'Here you go:\n```json\n{"hosts": ["Mail.Google.com", "mail.google.com", "linear.app"], "unread": []}\n```';
		expect(readSiteList(answer)).toEqual({
			hosts: ["mail.google.com", "linear.app"],
			unread: [],
		});
	});

	it("keeps what isn't an exact host as unread, beside what the model couldn't read", () => {
		const answer = JSON.stringify({
			hosts: ["*.google.com", "https://notion.so/page", "figma.com"],
			unread: ["the usual"],
		});
		expect(readSiteList(answer)).toEqual({
			hosts: ["figma.com"],
			unread: ["the usual", "*.google.com", "https://notion.so/page"],
		});
	});

	it("answers null when there is no reading in the answer", () => {
		expect(readSiteList("I couldn't find any sites.")).toBeNull();
		expect(readSiteList("{not json}")).toBeNull();
	});
});
