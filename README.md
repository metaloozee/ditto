# Ditto

The pnpm workspace contains the TanStack Start app and its Worker in `apps/app`, and the marketing site in `apps/website`. The shared computer's container image is in `computer/`, and the Alchemy stack is at the repository root.

See the [workspace architecture and checked statechart](docs/architecture.md) for the design of delegated work, the on-demand shared computer, and recovery.

The shared computer runs untrusted code. Keep credentials on your own device. Its screen is view-only. Only the included model currently gets computer tools. Owners can connect their apps from Apps in the sidebar and choose which bots get each one, and bots ask before they change anything there.

## Getting started

Use the Node.js version in `.node-version` and the pnpm version pinned in `package.json`.

```sh
corepack enable
pnpm install --frozen-lockfile
pnpm exec alchemy profile edit --add Cloudflare
cp .env.example .env
pnpm exec vp run dev
```

Fill in `.env` before running `dev`. The Worker reads these settings at startup and stops if one is missing:

| Setting                                    | What it is                                                                                                                 |
| ------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `BETTER_AUTH_URL`                          | The stage's public origin, such as `http://localhost:1337`. Its port is also the local dev port, so OAuth callbacks match. |
| `BETTER_AUTH_SECRET`                       | A random secret that signs sessions and hashes email codes. Generate one with `openssl rand -base64 32`.                   |
| `CREDENTIALS_ENCRYPTION_KEY`               | A separate random secret for model connections. Keep it stable for the stage.                                              |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | A GitHub OAuth app whose callback URL is `<BETTER_AUTH_URL>/api/auth/callback/github`.                                     |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | A Google OAuth client whose redirect URI is `<BETTER_AUTH_URL>/api/auth/callback/google`.                                  |
| `RESEND_API_KEY`, `RESEND_FROM`            | A Resend API key, and a sender on a domain verified in Resend, such as `Ditto <sign-in@example.com>`.                      |

To let owners connect apps, also set `COMPOSIO_API_KEY` to the key of a [Composio](https://composio.dev) project. It’s optional: without it, the Apps page says apps aren’t set up here. Composio stores the access to each connected app and may keep copies of what bots read ([ADR-0019](docs/adr/0019-let-composio-hold-app-access.md)). Composio is also where you choose the apps: Ditto offers each app that has an enabled sign-in setup (auth config) in that project, with the OAuth client and scopes you set there. If an app has two, your own client wins over Composio’s. For Gmail, Calendar and other Google apps, use a Google OAuth client of your own, since Google can block Composio’s. One client can serve them all, with a setup per app and each app’s API enabled in Google Cloud. For Gmail, ask only for `gmail.readonly`, `gmail.send` and `userinfo.email`, and remove the wider scopes Composio preselects. For GitHub, ask for `repo`. Keep the Google client separate from the one Ditto uses for sign-in.

To let bots clone private repositories, and push a branch and open a pull request once the owner approves, register a GitHub App for this deployment ([ADR-0022](docs/adr/0022-add-the-github-token-outside-the-computer.md)). It’s optional too, and it works only beside `COMPOSIO_API_KEY`: without it, public repositories work as before and the Apps page says private code isn’t set up. Under GitHub’s **Settings → Developer settings → GitHub Apps → New GitHub App**:

- Set both the callback URL and the setup URL to `<BETTER_AUTH_URL>/api/apps/github/return`, and turn on **Redirect on update**.
- Leave **Request user authorization (OAuth) during installation** and the webhook off.
- Give it read and write on the repository permissions **Contents** and **Pull requests**, and nothing on Workflows.
- Let any account install it if owners other than you use this Ditto.

Then set all three of these, or none:

| Setting                    | What it is                                                                                                                                                                  |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GITHUB_APP_ID`            | The App ID on the app’s settings page.                                                                                                                                      |
| `GITHUB_APP_CLIENT_SECRET` | A client secret you generate there.                                                                                                                                         |
| `GITHUB_APP_KEY_PKCS8`     | A private key you generate there, on one line. GitHub gives a `.pem` file: `openssl pkcs8 -topk8 -nocrypt -outform DER -in <file>.pem \| base64 -w0` prints what goes here. |

To let people start without a key of their own, include models at your cost ([ADR-0011](docs/adr/0011-let-the-operator-include-a-model.md)). Use one of these, not both:

- `INCLUDED_MODEL=on` offers one Workers AI model, billed to your Cloudflare account.
- `INCLUDED_BASE_URL`, `INCLUDED_API_KEY` and `INCLUDED_MODELS` offer models from any provider that speaks OpenAI's chat completions API. `INCLUDED_MODELS` is a JSON list, the model to suggest first. Each needs an `id` (the provider's model ID), a `name` people see, `contextWindow` and `maxTokens` in tokens, and `prices` with `input`, `cachedInput` and `output` in US dollars per million tokens. `.env.example` has an example.

```json
[
  {
    "id": "vendor/model",
    "name": "Model name",
    "contextWindow": 128000,
    "maxTokens": 8000,
    "prices": { "input": 0.5, "cachedInput": 0.05, "output": 2 }
  }
]
```

A wrong value stops the deploy and names the setting. The deploy can't tell whether the provider accepts the key or offers the models, so ask one bot something on each model afterwards. If the provider refuses a request, the Worker's log says so with its status, never the key. If you remove a model from the list, bots that used it stop, and their owners are asked to pick another. Keep a model's `id` when you change its `name`.

Two settings limit what is spent on included models, in US dollars per calendar month in UTC, such as `5` or `2.50`:

- `INCLUDED_ACCOUNT_LIMIT` is the most each account may spend.
- `INCLUDED_DEPLOYMENT_LIMIT` is the most all accounts together may spend. When it is reached, included models stop for everyone until the next month or until you raise it. Owners read that it was reached, never an amount.

Set either one, both or neither. **Without `INCLUDED_DEPLOYMENT_LIMIT` there is no limit on your bill** beyond who can sign in, because many accounts within theirs can still add up. Both limits cover both kinds of included model, never owners' own keys.

- Before a request, Ditto reserves the most it could cost, then replaces that with the usage the provider reports. An answer that was cut off, stopped or came without usage counts at the reserved amount, so an account can be stopped a little early.
- The deployment stops while there is still room for the most one request to any of your models could cost, so set its limit well above that. Requests that run at the same time each hold their reservation, so a small limit can also stop bots for a while in the middle of a month. They carry on within 15 minutes of there being room, or when their owner opens Ditto.
- If you set the deployment's limit in the middle of a month, what an account spent before counts from the next time it uses Ditto.
- While Ditto can't reach its database, it can't count for the deployment, so included models wait. Without a deployment limit they don't depend on it.
- The amounts come from the `prices` you set, or for Workers AI from Cloudflare's price list, copied beside the model in `apps/app/src/lib/model-access.ts`. A wrong price makes the limit wrong. Your provider's bill is the one that counts.
- The limit must cover the dearest single request: a full `contextWindow` plus `maxTokens`. If it doesn't, the deploy stops and says how much is needed.
- At the limit, replies wait and carry on when the month starts over. To let people carry on sooner, raise the limit and deploy. Waiting replies notice within 15 minutes, or as soon as their owner opens Ditto.

`.env` is gitignored. Alchemy loads it from the repository root; pass `--env-file <path>` to use another file. The browser auth tests start their own `test` stage with fake providers and need none of these values.

Every local stage, `dev` and the tests' `test` stage included, needs Docker running: Alchemy pulls the Workspace object's container image when the stage starts.

`vp run dev` runs the Worker locally through Alchemy. To start TanStack Start's Vite server directly, run `pnpm exec vp -C apps/app dev`. Edit `apps/app/src/routes/index.tsx` to change the homepage. The root route owns Ditto’s document metadata.

The workspace installs Vite+ locally. Prefix `vp` commands with `pnpm exec` when using the local CLI. With the global CLI, `vp install` uses the project's pnpm pin. Run project scripts with `vp run <task>`.

## Verification

```sh
pnpm exec vp run verify
```

Verification runs `vp run check`, `vp test run` (Vitest), and builds the app and the marketing site. CI runs the same command.

While working on one change, run `pnpm exec vp run check`. It runs three checks at the same time and fails if any of them does: `vp check` (Oxfmt, then Oxlint with its type-aware pass); `check:types`, which compiles every project listed in `scripts/typecheck.ts`: the root scripts, the app, the Worker, the marketing site and `computer/`; and `astro check`, which reads the marketing site's `.astro` files. Bare `vp check` skips the compile, so it can pass on code the Worker compiler rejects. Lint refuses a TypeScript file that none of those projects includes; add it to the `tsconfig` for its runtime.

Use `vp fmt` to format, `vp run lint` for lint and type diagnostics without the format check, and `vp run preview` to serve the built app. The pre-commit hook runs `vp staged` on staged JavaScript and TypeScript files.

The full suite takes several minutes, almost all of it the browser-stage projects. While working on one change, run only the tests it touches, for example `pnpm exec vp test run --project workspace apps/app/tests/workspace/open.test.ts`. The projects are `app`, `checks`, `auth`, `workspace`, `models` and `computer`; `AGENTS.md` says when each one is needed. CI runs `app` and `checks`; the others need Docker and a browser, so they stay local.

## Cloudflare infrastructure

`alchemy.run.ts` defines two Workers per stage: the app and the marketing site. Alchemy appends the selected stage to `ditto-app-`, producing names such as `ditto-app-dev`, `ditto-app-staging`, and `ditto-app-prod`. Its entry point in `apps/app/src/worker.ts` serves the TanStack Start app and exports the Workspace, Bot and Credentials Durable Objects. The Workspace object is backed by a Cloudflare Container.

The marketing site is `ditto-site-<stage>`: the static build of `apps/website`, with no Worker code, bindings or data. Its Sign Up buttons lead to the stage's `BETTER_AUTH_URL`. `vp run dev` serves it at `http://localhost:4399`, and the `test` stage leaves it out. Two recorded breaths in its film are gitignored, because their license doesn't allow passing them on. Before deploying from another checkout, copy `breatheIn.mp3` and `breatheOut.mp3` into `apps/website/src/film/sounds/`; without them the film plays, but those two breaths are silent.

The workspace scripts target `dev`. To deploy another stage, run `pnpm exec alchemy plan --stage staging` and then `pnpm exec alchemy deploy --stage staging`, substituting the desired stage in both commands. Alchemy tracks each stage in local state under `.alchemy/`. For existing deployments, run the plan from the checkout holding the stage’s state. Applying the Worker-only stack can delete previously managed resources and their data.

## License

[MIT](LICENSE)
