const NAMES = ["GITHUB_APP_ID", "GITHUB_APP_KEY_PKCS8", "GITHUB_APP_CLIENT_SECRET"] as const;

export type GitHubAppSettings = Partial<Record<(typeof NAMES)[number], string>>;

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export function hasGitHubAppSettings(settings: GitHubAppSettings): boolean {
	const missing = NAMES.filter((name) => !settings[name]);
	if (missing.length === NAMES.length) return false;
	if (missing.length > 0) {
		throw new Error(`Set all of ${NAMES.join(", ")} or none. Missing: ${missing.join(", ")}.`);
	}
	if (!BASE64.test(settings.GITHUB_APP_KEY_PKCS8 ?? "")) {
		throw new Error(
			"GITHUB_APP_KEY_PKCS8 takes the key on one line, made with the command in the README, not the .pem file.",
		);
	}
	return true;
}
