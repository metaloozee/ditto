# Sessions

`/`, `/timeline`, `/settings` and `/settings/verify-email` require a session, checked on the server. `/timeline` is `/?view=timeline` under another URL. `/design.md` and every `/design` page stay public; the journey samples `/design`, `/design/auth`, `/design/workspace?state=opened` and `/design/site-request?state=waiting`. A session survives a refresh, and each device has its own. Sign-out revokes the current session on the server, so a copied cookie stops working. A session ends after `SESSION_EXPIRES_IN` of inactivity. An open workspace tab keeps it alive, because the tab refreshes its group threads every 2s, or every minute while it is hidden, and each read counts as use.

## Sub-features

- `protected-routes`: signed-out HTTP requests to each protected path get a 3xx to `/sign-in`, and the public paths return 200. A signed-out browser opening `/settings` lands on `/sign-in`.
- `session-lifecycle`: a laptop and a phone (Pixel 7) sign in as one GitHub user, and D1 holds 2 sessions. A refresh stays on `/`. The cookie is HttpOnly, host-only `localhost` and `Lax`. `Sign out` shows `Signed out`, and D1 drops to 1 session. The phone stays on `/`. The laptop's copied cookie gives `get-session` `null` and lands on `/sign-in`.
- `session-switch-account`: open a saved conversation, sign out, and sign in by email as another account in the same tab. The incoming workspace opens without a reload or any flash of the outgoing conversation (#83). D1 confirms the outgoing session was revoked.
- `session-expiry`: two GitHub users sign in. One keeps the workspace tab open; the other closes it. After `SESSION_EXPIRES_IN + 2`s, the open tab reloads onto `/`, and the closed one's browser opening `/` lands on `/sign-in`.

## How to get to it (user POV)

- Open a protected URL while signed out.
- Sign in, reload, or choose `Sign out` in the workspace Account menu or in Settings. Sign in on two devices.

## Driving it with auth.sh

Preconditions:

- `auth.sh doctor` is all `ok`, including the `/settings` redirect line.

- **Routes.** Run `auth.sh check --only protected-routes`.
- **Lifecycle.** Run `auth.sh check --only session-lifecycle`. Screenshots `01-signed-out.png` and `02-phone-still-in.png` are saved.
- **Account switch.** Run `auth.sh check --only session-switch-account`. The journey connects fake OpenCode to create a saved conversation and uses the sign-in form that sign-out opens in the same document.
- **Idle expiry.** Run `auth.sh check --only session-expiry`. It takes about 45s at the default 30s lifetime. Screenshots `01-open-tab-after-idle.png` and `02-closed-tab-after-idle.png` are saved.

## Gotchas

- Expiry slides forward with use (`updateAge` = lifetime / 168). Any authenticated read after the refresh interval resets the clock, including the open tab's thread poll. Expiry is observable only with no tab open, so the journey closes the tab while it waits.
- Cookies are `Secure` only on an HTTPS origin, and the stage is plain `http://localhost`. Assert `Secure` only against a deployed HTTPS stage, which this skill does not drive.
- A short session lifetime also bounds every other journey. Raising `VERIFY_AUTH_CODE_EXPIRES_IN` above `VERIFY_AUTH_SESSION_EXPIRES_IN` makes the linking journeys flaky.
