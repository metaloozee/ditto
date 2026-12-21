# Ditto

Ditto starts with the single-page TanStack Start template. The pnpm workspace contains the React and Tailwind app in `apps/web`, the marketing site in `apps/website` and the Alchemy stack at the repository root.

See the [workspace architecture and checked statechart](docs/architecture.md) for the design of delegated work, the on-demand shared computer, and recovery.

The shared computer runs untrusted code. Keep credentials on your own device. Its screen is view-only. Only the included model currently gets computer tools. [App connections](https://github.com/metaloozee/ditto/issues/97) are planned.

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

`.env` is gitignored. Alchemy loads it from the repository root; pass `--env-file <path>` to use another file. The browser auth tests start their own `test` stage with fake providers and need none of these values.

Every local stage, `dev` and the tests' `test` stage included, needs Docker running: Alchemy pulls the Workspace object's container image when the stage starts.

`vp run dev` runs the Worker locally through Alchemy. To start TanStack Start's Vite server directly, run `pnpm exec vp -C apps/web dev`. Edit `apps/web/src/routes/index.tsx` to change the homepage. The root route owns Ditto’s document metadata.

The workspace installs Vite+ locally. Prefix `vp` commands with `pnpm exec` when using the local CLI. With the global CLI, `vp install` uses the project's pnpm pin. Run project scripts with `vp run <task>`.

## Verification

```sh
pnpm exec vp run verify
```

Verification runs `vp run check`, `vp test run` (Vitest), and builds the app and the marketing site. CI runs the same command.

While working on one change, run `pnpm exec vp run check`. It runs `vp check` (Oxfmt, then Oxlint with its type-aware pass) and then `vp run typecheck`, which compiles every project listed in `scripts/typecheck.ts`: the root scripts, the app, the Worker, the marketing site and `feasibility/`. It ends with `astro check`, which reads the marketing site's `.astro` files. Bare `vp check` skips that compile, so it can pass on code the Worker compiler rejects. Lint refuses a TypeScript file that none of those projects includes; add it to the `tsconfig` for its runtime.

Use `vp fmt` to format, `vp run lint` for lint and type diagnostics without the format check, and `vp run preview` to serve the built app. The pre-commit hook runs `vp staged` on staged JavaScript and TypeScript files.

The full suite takes several minutes, almost all of it the browser-stage projects. While working on one change, run only the tests it touches, for example `pnpm exec vp test run --project workspace apps/web/tests/workspace/open.test.ts`. The projects are `web`, `checks`, `auth`, `workspace`, `models` and `feasibility`; `AGENTS.md` says when each one is needed. CI runs `web` and `checks`; the others need Docker and a browser, so they stay local.

## Cloudflare infrastructure

`alchemy.run.ts` defines two Workers per stage: the app and the marketing site. Alchemy appends the selected stage to `ditto-app-`, producing names such as `ditto-app-dev`, `ditto-app-staging`, and `ditto-app-prod`. Its entry point in `apps/web/src/worker.ts` serves the TanStack Start app and exports the Workspace, Bot and Credentials Durable Objects. The Workspace object is backed by a Cloudflare Container.

The marketing site is `ditto-site-<stage>`: the static build of `apps/website`, with no Worker code, bindings or data. Its Sign Up buttons lead to the stage's `BETTER_AUTH_URL`. `vp run dev` serves it at `http://localhost:4399`, and the `test` stage leaves it out. Two recorded breaths in its film are gitignored, because their license doesn't allow passing them on. Before deploying from another checkout, copy `breatheIn.mp3` and `breatheOut.mp3` into `apps/website/src/film/sounds/`; without them the film plays, but those two breaths are silent.

The workspace scripts target `dev`. To deploy another stage, run `pnpm exec alchemy plan --stage staging` and then `pnpm exec alchemy deploy --stage staging`, substituting the desired stage in both commands. Alchemy tracks each stage in local state under `.alchemy/`. For existing deployments, run the plan from the checkout holding the stage’s state. Applying the Worker-only stack can delete previously managed resources and their data.

## License

[MIT](LICENSE)
