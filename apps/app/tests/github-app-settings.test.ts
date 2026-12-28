import { describe, expect, it } from "vite-plus/test";

import { hasGitHubAppSettings } from "../src/lib/github-app-settings.ts";

const SETTINGS = {
	GITHUB_APP_ID: "196",
	GITHUB_APP_KEY_PKCS8: "MIIEvQIBADANBg+/==",
	GITHUB_APP_CLIENT_SECRET: "secret",
};

describe("the optional GitHub App settings", () => {
	it("is off without any of them, also when they are empty", () => {
		expect(hasGitHubAppSettings({})).toBe(false);
		expect(hasGitHubAppSettings({ GITHUB_APP_ID: "", GITHUB_APP_KEY_PKCS8: "" })).toBe(false);
	});

	it("is on with all three, and names the one that's missing", () => {
		expect(hasGitHubAppSettings(SETTINGS)).toBe(true);
		expect(() => hasGitHubAppSettings({ ...SETTINGS, GITHUB_APP_CLIENT_SECRET: "" })).toThrow(
			"Missing: GITHUB_APP_CLIENT_SECRET.",
		);
	});

	it("refuses GitHub's .pem file as it is, without repeating the key", () => {
		const pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEow\n-----END RSA PRIVATE KEY-----";
		const settings = { ...SETTINGS, GITHUB_APP_KEY_PKCS8: pem };
		expect(() => hasGitHubAppSettings(settings)).toThrow(/^(?!.*MIIEow).*command in the README/s);
	});
});
