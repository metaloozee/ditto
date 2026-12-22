const HOSTS = new Set(["github.com", "api.github.com", "oauth2.googleapis.com"]);

let redirected = false;

export function redirectOAuthUpstream(upstream: string) {
	if (redirected) return;
	redirected = true;
	const fetchUpstream = globalThis.fetch;
	globalThis.fetch = (input, init) => {
		const request = new Request(input, init);
		const url = new URL(request.url);
		if (url.protocol !== "https:" || !HOSTS.has(url.hostname)) return fetchUpstream(request);
		return fetchUpstream(
			new Request(`${upstream}/${url.hostname}${url.pathname}${url.search}`, request),
		);
	};
}
