# Site sets against the real services (#50)

A site set is a named group of approved sites the owner can allow together from a site request (ADR-0014). The filter matches exact hosts, so a set works only if it lists every host its services need to sign in and work. This page records how each set's hosts were found, and the procedure that checks each set signed in on a deployed stage.

## Status

| Set              | Status                                                                           | Last checked            |
| ---------------- | -------------------------------------------------------------------------------- | ----------------------- |
| Reading & news   | Signed-out check on the shared computer; 5 hosts added                           | 2026-12-11, `m79-check` |
| Google Workspace | Sign-in, Gmail and Calendar passed; Drive, Docs and the account menu not checked | 2026-12-11, `m79-check` |
| Developer docs   | Signed-out check on the shared computer                                          | 2026-12-11, `m79-check` |

The [2026-12-11 entry](decision-record.md#2026-12-11--site-sets-on-the-shared-computer-92-stage-m79-check) records the run on the product's shared computer, with the bot driving and each set the only one allowed. It added `static.bbci.co.uk`, `cdn.tinypass.com`, `interactive.guim.co.uk`, `static.captcha.awswaf.com` and `challenges.cloudflare.com` to Reading & news. The [deployed trial entries](decision-record.md#site-sets-on-the-shared-computer-50) record both Google sign-in redirects, the live policy change, and the content checks across the 20-host and expanded 41-host policies.

A set becomes verified when its signed-in check passes and its evidence is recorded on #92. [Signed-in checklist](#checking-a-set-signed-in) · [Verification issue](https://github.com/metaloozee/ditto/issues/92)

## Where the sets live

- `apps/web/src/lib/site-sets.ts` defines each set once: its ID, name and exact hosts, each host with the reason it is there. A reason ending "(expected)" marks a host whose stated use still needs verification.
- `GET /api/workspaces/<id>/site-sets` serves the sets to the workspace's owner, with each host's reason and whether the workspace chose the set. `PUT` and `DELETE /api/workspaces/<id>/site-sets/<set>` choose a set and remove it.
- The Workspace object stores only the IDs of the chosen sets. The computer enforces the approved sites plus the chosen sets' hosts, as the Worker defines them at the computer's start. Set hosts don't count toward the 200-host cap on approved sites.
- Changing a set's hosts is an edit to that file and a Worker deploy. The container image never holds a set, so it needs no rebuild.

## How the hosts were found

On 2026-12-01 each set's main pages were loaded twice in headless Chromium (Playwright 1.65.1) from a home network: once open, and once with every request to a host outside the set refused, as the filter refuses it. A page passed when it showed the same content both times. Each refused host was then added to the set or left out, with the reasons below. Google's sign-in hosts also come from the #29 login, which signed in through the filter (`feasibility/takeover/destinations/ws-takeover.txt`).

Limits of this measurement:

- Nothing was signed in, so no signed-in page was seen.
- Headless Chromium is not the computer's headed Chrome. Bot checks stopped it on Reddit, the New York Times, Ars Technica, npm package pages and Stack Overflow questions, in both loads, so the pages behind those checks were not seen.
- WebSockets were not intercepted.

Left out of every set: analytics, ads, error reporting, consent banners, and Google Fonts on sites whose text renders without them.

### Reading & news

Pages: the Hacker News front page, an item and its sign-in; Reddit and old Reddit; BBC News and BBC sign-in; the Guardian's front and technology pages and its sign-in; the New York Times front page and sign-in; the Financial Times front page and sign-in; Ars Technica; The Verge; TechCrunch; a Wikipedia article, its main page and sign-in; Medium and its sign-in; Substack and its sign-in.

- Hacker News, Wikipedia, the Guardian, The Verge, TechCrunch, the Financial Times, Medium and Substack showed the same content with only their set hosts.
- BBC pages also asked for `nav.files.bbci.co.uk`, `static.bbci.co.uk`, `static.bbc.co.uk`, `gn-web-assets.api.bbc.com` and `emp.bbci.co.uk` (the media player). The text was the same without them. Video may need `emp.bbci.co.uk`.
- Financial Times market data (`markets-data-api-proxy.ft.com`) is left out; the front page's text was the same without it.
- Bot checks the sites showed the headless browser are in the set, since a check the computer cannot load locks the site: DataDome for the New York Times, AWS WAF for Ars Technica and BBC sign-in, hCaptcha's script for Financial Times sign-in, and reCAPTCHA (`www.google.com`, `www.gstatic.com`) for Reddit, the Guardian and Medium. hCaptcha's challenge itself would need more hosts than its script.

### Google Workspace

Pages: Google sign-in, and Gmail, Calendar, Docs, Drive and Google Account signed out. Signed out, Gmail and Docs redirect to sign-in, which loaded with the set's hosts. Calendar and Drive redirect to product pages on `workspace.google.com`, which is left out: a signed-in owner never sees them.

The deployed trial added `gds.google.com` for the sign-in continuation and `accounts.google.co.in` for regional session setup. Other account regions may use different exact hosts.

### Developer docs

Pages: GitHub's home, sign-in, a repository, its issues and releases; MDN; Cloudflare's Workers docs; the Python and Node.js docs; npm sign-in and a package page; Stack Overflow's sign-in and a question; a PyPI project and PyPI sign-in; a docs.rs crate page. Every page showed the same content with only the set's hosts. npm package pages and Stack Overflow questions showed Cloudflare's bot check in both loads; its hosts are in the set.

## Generated host names

The filter matches exact hosts. Some services spread over host names they generate:

- **Substack** serves each publication at `<name>.substack.com` or its own domain. The set covers Substack's reader at `substack.com`, where publications' posts also open. A publication's own site needs its host added on its own.
- **Google Drive and Docs** may serve downloads and exports from generated hosts under `googleusercontent.com`, and Docs images from numbered `lh*.googleusercontent.com` hosts. Not measured: the signed-in check must look for them. If a main flow needs a generated host, stop and raise it with the owner: allowing a pattern is a change to ADR-0014, not to the set.
- **AWS WAF** hosts for BBC sign-in and Ars Technica look generated, but each is fixed by the site's own WAF configuration. They change only if the site changes it.
- YouTube's video hosts are generated per video. No set covers YouTube.

## Checking a set signed in

Run this once per set, on the feasibility containers stage, during #79's deploy window, with the owner signing in (owner decision 9 for spec #19). The product has no take-over view yet. The trial stage has one, and its Chrome runs behind the same filter with a list baked into its image. Only the trial bakes a list; the product passes hosts at start.

The trial's commands are in [decision-record.md](decision-record.md#cloudflare-containers-trial-32). It deploys billed instances to the owner's Cloudflare account.

1. Write the set's hosts as the take-over workspace's list. Don't commit this change.

   ```sh
   SET=google   # reading, google or dev
   node -e 'import("./apps/web/src/lib/site-sets.ts").then(({ SITE_SETS }) => console.log(SITE_SETS.find((set) => set.id === process.argv[1]).hosts.map(({ host }) => host).join("\n")))' "$SET" > feasibility/takeover/destinations/ws-takeover.txt
   ```

2. Deploy the trial stage, which builds the image with that list: `pnpm feasibility:containers deploy --spending-cap-set`.
3. Start a take-over on a fresh profile: `pnpm feasibility:containers forget`, then `pnpm feasibility:containers takeover google`. In the view, sign in, then use each main service of the set in the same window, through the address bar:
   - **Google Workspace:** in Gmail open a message and download an attachment; in Calendar open a week and an event; in Docs open a document and insert an image; in Drive preview and download a file; open the app launcher and the account menu.
   - **Reading & news:** each site's front page and one article; sign in where the owner has an account (Hacker News, Reddit, BBC, the Guardian, the New York Times, the Financial Times, Wikipedia, Medium, Substack).
   - **Developer docs:** on GitHub a repository with README images, an issue and a raw file; one page of MDN, Cloudflare docs, Python docs, Node.js docs and docs.rs; an npm package page; a Stack Overflow question; a PyPI project; sign in to GitHub, npm, Stack Overflow and PyPI where the owner has an account.
4. Type `hand back`. The printed entry lists every host the filter denied during the run.
5. For each denied host, note whether a step failed or a page broke without it. Add each needed host to the set with its reason and drop "(expected)" from hosts the run used. If a needed host is generated, see [Generated host names](#generated-host-names).
6. After the last set, `pnpm feasibility:containers destroy`, restore `ws-takeover.txt` with `git checkout`, and confirm nothing billable is left, as in [two-workspace-fence.md](two-workspace-fence.md#9-stop-and-tear-down).

Record one entry per set on #92. Include the steps that worked, the failures, the denied hosts, the reasons for any host changes, and any sign-in refusal or bot check. Update the status table in the same change as the set's hosts. [Evidence format](evidence.md) · [Verification issue](https://github.com/metaloozee/ditto/issues/92)
