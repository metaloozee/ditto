import { describe, expect, it } from "vite-plus/test";

import { shaped } from "../src/app-results.ts";

const read = (data: unknown) => {
	const answer = shaped("gmail", data);
	return answer === null ? null : (JSON.parse(answer) as unknown);
};

const encoded = (text: string) => Buffer.from(text).toString("base64url");

const email = {
	messageId: "19c0",
	threadId: "19bf",
	subject: "Launch",
	sender: "Ann <ann@example.com>",
	to: "ada@example.com",
	messageTimestamp: "2026-12-22T09:00:00Z",
	labelIds: ["INBOX"],
	messageText: "It ships on Friday.",
	preview: { body: "It ships" },
	payload: {
		mimeType: "multipart/mixed",
		headers: [
			{ name: "Received", value: "by 2002:a05" },
			{ name: "CC", value: "Bo <bo@example.com>" },
		],
		parts: [{ filename: "plan.pdf", mimeType: "application/pdf", body: { attachmentId: "A1" } }],
	},
	attachmentList: [{ filename: "plan.pdf", attachmentId: "A1", s3url: "https://files.example/s" }],
	display_url: "https://mail.google.com/mail/u/0/#inbox/19c0",
};

const inShort = {
	messageId: "19c0",
	threadId: "19bf",
	from: "Ann <ann@example.com>",
	to: "ada@example.com",
	cc: "Bo <bo@example.com>",
	date: "2026-12-22T09:00:00Z",
	subject: "Launch",
	link: "https://mail.google.com/mail/u/0/#inbox/19c0",
	attachments: ["plan.pdf"],
	text: "It ships on Friday.",
};

const textIn = (more: Record<string, unknown>) =>
	(read({ ...email, ...more }) as { text?: string }).text;

describe("what a bot sees of an email", () => {
	it("is who, when, what about, the text and a link, and only the names of attachments", () => {
		expect(read({ messages: [email], nextPageToken: "", resultSizeEstimate: 1 })).toEqual({
			messages: [inShort],
		});
		expect(read(email)).toEqual(inShort);
	});

	it("keeps the way to the next page", () => {
		expect(read({ messages: [email], nextPageToken: "NEXT" })).toMatchObject({
			nextPageToken: "NEXT",
		});
		expect(read({ messages: [], nextPageToken: "NEXT" })).toEqual({ nextPageToken: "NEXT" });
	});

	it("cuts long texts in a list, says so, and gives one email whole", () => {
		const long = { ...email, messageText: `${"a".repeat(2_999)}😀${"b".repeat(9_000)}` };
		const { messages } = read({ messages: [long, email] }) as { messages: object[] };
		expect(messages).toEqual([
			{
				...inShort,
				text: "a".repeat(2_999),
				textGoesOn: "Fetch this email alone, by its messageId, for the whole text",
			},
			inShort,
		]);
		expect(read(long)).toEqual({ ...inShort, text: long.messageText });
	});

	it("reads formatted text as plain text", () => {
		const html = `<!DOCTYPE html><html><head><title>T</title><style>p > a { color: red }</style></head>
			<body><!-- <p>note</p> --><p>Hello&nbsp;Ada &amp;amp; Bo,</p><div>5 &lt; 6 &#8364;<br/>Bye</div>
			<script>if (1 < 2) go()</script></body></html>`;
		expect(textIn({ messageText: html })).toBe("Hello Ada &amp; Bo,\n\n5 < 6 €\nBye");
	});

	it("leaves plain text with angle brackets alone", () => {
		const text = "<https://example.com> says a < b and List<string>";
		expect(textIn({ messageText: text })).toBe(text);
	});

	it("falls back to the parts, but never to an attached text file", () => {
		const file = { filename: "log.txt", mimeType: "text/plain", body: { data: encoded("LOG") } };
		const html = { mimeType: "text/html", body: { data: encoded("<p>Grüße 😀</p>") } };
		const plain = { mimeType: "text/plain", body: { data: encoded("Grüße, plain") } };
		const inside = (...parts: object[]) => ({
			messageText: "",
			payload: { parts: [file, { mimeType: "multipart/alternative", parts }] },
		});
		expect(textIn(inside(html))).toBe("Grüße 😀");
		expect(textIn(inside(html, plain))).toBe("Grüße, plain");
		expect(textIn(inside())).toBeUndefined();
	});

	it("reads an email that comes as Gmail sends it, such as in a draft", () => {
		const headers = Object.entries({ From: "a@x.com", To: "b@x.com", Subject: "Hi", Date: "Tue" });
		const message = {
			id: "m1",
			threadId: "t1",
			payload: { headers: headers.map(([name, value]) => ({ name, value })) },
		};
		expect(read({ drafts: [{ id: "d1", message }] })).toEqual({
			drafts: [
				{
					id: "d1",
					message: {
						messageId: "m1",
						threadId: "t1",
						from: "a@x.com",
						to: "b@x.com",
						subject: "Hi",
						date: "Tue",
					},
				},
			],
		});
	});

	it("tells a search without a hit as nothing found", () => {
		const hint = "No messages found. Check your dates.";
		expect(
			read({
				messages: [],
				nextPageToken: "",
				resultSizeEstimate: 0,
				composio_execution_message: hint,
			}),
		).toBeNull();
	});

	it("reads a hostile page of unclosed tags without stalling", () => {
		const began = Date.now();
		textIn({ messageText: `<html>${"<style><!--".repeat(300_000)}` });
		expect(Date.now() - began).toBeLessThan(3_000);
	});
});
