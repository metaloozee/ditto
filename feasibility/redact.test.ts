import { describe, expect, it } from "vite-plus/test";

import { assertClean, redactUrl } from "./containers/redact.ts";
import { redact } from "./redact.ts";
describe("evidence redaction", () => {
	it("drops query strings and fragments, which carry tokens and account hints", () => {
		expect(
			redactUrl("https://accounts.google.com/signin/challenge/pwd?TL=abc123&continue=x#identifier"),
		).toBe("https://accounts.google.com/signin/challenge/pwd");
	});

	it("hides profile handles and any segment that is not a plain word", () => {
		expect(redactUrl("https://www.linkedin.com/in/jane-doe-1b2c3d/")).toBe(
			"https://www.linkedin.com/in/<path>",
		);
		expect(redactUrl("https://www.linkedin.com/in/janedoe")).toBe(
			"https://www.linkedin.com/in/<path>",
		);
		expect(redactUrl("https://myaccount.google.com/u/1/personal-info")).toBe(
			"https://myaccount.google.com/u/<path>",
		);
		expect(redactUrl("https://dash.cloudflare.com/0123456789abcdef0123456789abcdef/home")).toBe(
			"https://dash.cloudflare.com/<path>",
		);
	});

	it("names a browser page that has no web origin by its scheme", () => {
		expect(redactUrl("about:blank")).toBe("about:blank");
		expect(redactUrl("chrome://newtab/")).toBe("chrome://newtab/");
		expect(redactUrl("chrome-error://chromewebdata/")).toBe("chrome-error://chromewebdata/");
	});

	it("refuses evidence holding an email, cookie, token or long account number", () => {
		expect(() => assertClean("Signed in as owner@example.com")).toThrow(/email/);
		expect(() => assertClean("cookie: SID=abc")).toThrow(/cookie/);
		expect(() => assertClean("Set-Cookie: li_at=abc")).toThrow(/cookie/);
		expect(() => assertClean("token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig")).toThrow(/token/);
		expect(() => assertClean("key 0123456789abcdef0123456789abcdef")).toThrow(/token/);
		expect(() => assertClean("account 117234567890123456789")).toThrow(/account/);
	});

	it.each([
		"Signed in as owner@example.com",
		"Set-Cookie: li_at=abc",
		"Authorization: Bearer sk-live",
		"token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig",
		"account 9f1c2a7e-4b3d-4c55-8e21-0a6b7c8d9e10",
		"account 117234567890123456789",
		"key 0123456789abcdef0123456789abcdef",
	])("redacts what it refuses, and refuses what it redacts: %s", (leak) => {
		expect(() => assertClean(leak)).toThrow();
		expect(() => assertClean(redact(leak, []))).not.toThrow();
	});

	it("accepts the status codes, hosts and timings a grade depends on", () => {
		expect(() =>
			assertClean(
				"2026-11-22 09:15 UTC · accounts.google.com returned 200 in 1.8s; denied www.gstatic.com",
			),
		).not.toThrow();
	});
});
