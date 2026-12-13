// The site sets an owner can allow from a site request (ADR-0014). The filter matches exact
// hosts, so a set lists every host its services need, each with why it is there. A workspace
// keeps only a set's ID, so a change here reaches every workspace that chose it with the
// Worker's next deploy, with no image rebuild. These sets cover public pages only.

interface SiteSetHost {
	host: string;
	/** Why the set needs it. "(expected)" marks a host not yet seen in use. */
	reason: string;
}

export interface SiteSet {
	id: string;
	name: string;
	hosts: SiteSetHost[];
}

export const SITE_SETS: readonly SiteSet[] = [
	{
		id: "reading",
		name: "Reading & news",
		hosts: [
			{ host: "news.ycombinator.com", reason: "Hacker News pages" },
			{ host: "www.reddit.com", reason: "Reddit pages" },
			{ host: "old.reddit.com", reason: "Reddit's older interface" },
			{ host: "www.redditstatic.com", reason: "Reddit's scripts, styles and images" },
			{ host: "www.bbc.co.uk", reason: "BBC pages" },
			{ host: "www.bbc.com", reason: "BBC News, where www.bbc.co.uk redirects outside the UK" },
			{ host: "static.files.bbci.co.uk", reason: "BBC scripts, styles and fonts" },
			{ host: "ichef.bbci.co.uk", reason: "BBC images" },
			{ host: "static.bbci.co.uk", reason: "BBC News scripts and styles, seen on 2026-12-11" },
			{ host: "cdn.tinypass.com", reason: "The BBC's subscription check on bbc.com (Piano)" },
			{ host: "www.theguardian.com", reason: "Guardian pages" },
			{ host: "assets.guim.co.uk", reason: "Guardian scripts, styles and fonts" },
			{ host: "i.guim.co.uk", reason: "Guardian images" },
			{ host: "static.guim.co.uk", reason: "Guardian icons and app files" },
			{ host: "interactive.guim.co.uk", reason: "Guardian interactive graphics and embeds" },
			{ host: "www.nytimes.com", reason: "New York Times pages" },
			{ host: "static01.nyt.com", reason: "New York Times images and assets" },
			{
				host: "ct.captcha-delivery.com",
				reason: "The bot check the New York Times shows (DataDome)",
			},
			{ host: "www.ft.com", reason: "Financial Times pages" },
			{ host: "images.ft.com", reason: "Financial Times images" },
			{ host: "arstechnica.com", reason: "Ars Technica pages" },
			{ host: "cdn.arstechnica.net", reason: "Ars Technica images (expected)" },
			{
				host: "8eb60cfff851.d9a656b7.us-east-2.captcha.awswaf.com",
				reason: "The bot check Ars Technica shows (AWS WAF)",
			},
			{
				host: "8eb60cfff851.d9a656b7.us-east-2.token.awswaf.com",
				reason: "The bot check's pass for Ars Technica (AWS WAF)",
			},
			{
				host: "static.captcha.awswaf.com",
				reason: "The script of Ars Technica's bot check, which shows no challenge without it",
			},
			{ host: "www.theverge.com", reason: "The Verge pages" },
			{ host: "platform.theverge.com", reason: "The Verge images" },
			{ host: "techcrunch.com", reason: "TechCrunch pages and images" },
			{ host: "challenges.cloudflare.com", reason: "The Cloudflare bot check TechCrunch loads" },
			{ host: "en.wikipedia.org", reason: "Wikipedia pages" },
			{ host: "upload.wikimedia.org", reason: "Wikipedia images" },
			{ host: "thumb.wikimedia.org", reason: "Wikipedia thumbnails" },
			{ host: "medium.com", reason: "Medium pages" },
			{ host: "cdn-client.medium.com", reason: "Medium's scripts" },
			{ host: "miro.medium.com", reason: "Medium images" },
			{ host: "glyph.medium.com", reason: "Medium's fonts" },
			{ host: "substack.com", reason: "Substack's reader" },
			{ host: "substackcdn.com", reason: "Substack's scripts, styles and images" },
		],
	},
	{
		id: "dev",
		name: "Developer docs",
		hosts: [
			{ host: "github.com", reason: "GitHub pages" },
			{ host: "github.githubassets.com", reason: "GitHub's scripts, styles and fonts" },
			{ host: "avatars.githubusercontent.com", reason: "GitHub avatars" },
			{ host: "camo.githubusercontent.com", reason: "Images in READMEs, through GitHub's proxy" },
			{
				host: "user-images.githubusercontent.com",
				reason: "Images uploaded to READMEs and issues",
			},
			{ host: "raw.githubusercontent.com", reason: "Raw files from repositories" },
			{
				host: "api.github.com",
				reason: "GitHub's API, which PyPI also calls for repository stats",
			},
			{ host: "developer.mozilla.org", reason: "MDN Web Docs" },
			{ host: "developers.cloudflare.com", reason: "Cloudflare docs" },
			{ host: "docs.python.org", reason: "Python docs" },
			{ host: "nodejs.org", reason: "Node.js site and docs" },
			{ host: "www.npmjs.com", reason: "npm pages" },
			{ host: "static-production.npmjs.com", reason: "npm's scripts, styles and images" },
			{ host: "challenges.cloudflare.com", reason: "The bot check npm and Stack Overflow show" },
			{ host: "brunhild.challenges.cloudflare.com", reason: "The same bot check's answers" },
			{ host: "stackoverflow.com", reason: "Stack Overflow pages" },
			{ host: "ajax.googleapis.com", reason: "The jQuery Stack Overflow's pages run on" },
			{ host: "i.sstatic.net", reason: "Stack Overflow images" },
			{ host: "www.gravatar.com", reason: "Stack Overflow avatars" },
			{ host: "pypi.org", reason: "PyPI pages" },
			{ host: "pypi-camo.freetls.fastly.net", reason: "Images in PyPI project descriptions" },
			{ host: "docs.rs", reason: "Rust crate docs" },
		],
	},
];

/** The hosts of the sets with these IDs, once each. An ID no set has adds nothing. */
export function siteSetHosts(ids: readonly string[]): string[] {
	const hosts = SITE_SETS.filter(({ id }) => ids.includes(id)).flatMap((set) => set.hosts);
	return [...new Set(hosts.map(({ host }) => host))];
}
