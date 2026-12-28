import { describe, expect, it } from "vite-plus/test";

import { baseAddress, belongsTo } from "../src/lib/provider-address.ts";

const DITTO = "https://ditto.example";

describe("a provider's address", () => {
	it.each([
		["https://models.example.com/v1", "https://models.example.com/v1"],
		["  https://Models.Example.com/v1/  ", "https://models.example.com/v1"],
		["https://models.example.com:8443/v1", "https://models.example.com:8443/v1"],
		["https://models.example.com/v1?key=1#top", "https://models.example.com/v1"],
		["https://models.example.com", "https://models.example.com"],
		["https://10gen.example.com/v1", "https://10gen.example.com/v1"],
	])("takes %s", (typed, address) => {
		expect(baseAddress(typed, DITTO)).toBe(address);
	});

	it.each([
		"",
		"not an address",
		"models.example.com/v1",
		"http://models.example.com/v1",
		"ftp://models.example.com/v1",
		"https://owner@models.example.com/v1",
		"https://owner:secret@models.example.com/v1",
		"https://:secret@models.example.com/v1",
		"https://127.0.0.1/v1",
		"https://127.0.0.1./v1",
		"https://8.8.8.8/v1",
		"https://2130706433/v1",
		"https://0x7f000001/v1",
		"https://0x7f.0.0.1/v1",
		"https://0177.0.0.1/v1",
		"https://127.1/v1",
		"https://１２７.0.0.1/v1",
		"https://%31%32%37.0.0.1/v1",
		"https://[::1]/v1",
		"https://[::ffff:127.0.0.1]/v1",
		"https://[2001:db8::1]:8443/v1",
		"https://localhost/v1",
		"https://LOCALHOST:8443/v1",
		"https://localhost./v1",
		"https://api.localhost/v1",
		"https://intranet/v1",
		"https://intranet./v1",
		"https://printer.local/v1",
		"https://metadata.google.internal/v1",
		"https://ditto.example/v1",
		"https://DITTO.example./v1",
		"https://ditto.example:8443/v1",
	])("refuses %s", (typed) => {
		expect(baseAddress(typed, DITTO)).toBeNull();
	});
});

describe("a request that carries a connection's key", () => {
	const address = "https://models.example.com/v1";

	it("may go under the address the key was saved for", () => {
		expect(belongsTo("https://models.example.com/v1/chat/completions", address, DITTO)).toBe(true);
	});

	it.each([
		"https://models.example.com:8443/v1/chat/completions",
		"http://models.example.com/v1/chat/completions",
		"https://other.example.com/v1/chat/completions",
		"https://models.example.com/v1-other/chat/completions",
		"https://models.example.com/v1/../admin",
		"https://owner@models.example.com/v1/chat/completions",
	])("never goes to %s", (url) => {
		expect(belongsTo(url, address, DITTO)).toBe(false);
	});

	it("goes nowhere when the saved address itself isn't allowed", () => {
		expect(belongsTo("https://127.0.0.1/v1/models", "https://127.0.0.1/v1", DITTO)).toBe(false);
	});
});
