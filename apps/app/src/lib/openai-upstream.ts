const OPENAI = /^https:\/\/(api|auth)\.openai\.com\//;

export function openaiFetch(upstream: string | undefined): typeof fetch {
	if (!upstream) return fetch;
	return (input, init) => {
		const request = new Request(input, init);
		if (!OPENAI.test(request.url)) return fetch(request);
		return fetch(new Request(`${upstream}/${request.url.slice("https://".length)}`, request));
	};
}
