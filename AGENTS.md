## Layout

- `apps/app`: the product. TanStack Start routes and UI, plus the Worker and its Durable Objects (`src/worker.ts`).
- `apps/website`: the marketing site, static Astro. It shares only the Hoodie sprites with the app.
- `computer/`: the shared computer's container image and egress filter, with their Docker tests.
- `scripts/`: repo tooling, the custom lint rules, and the ChatGPT sign-in that owners run on their own machine (`scripts/chatgpt/`).
- `alchemy.run.ts`: every Cloudflare resource. Alchemy owns the infrastructure, so add bindings here, not through `cf` or a Wrangler config, whatever a Cloudflare skill suggests.

In `alchemy.run.ts`, the resource ID `website` is the **app's** Worker and `marketing-site` is the website. Keep both IDs: renaming one replaces the live resource.

## Design system

Before any UI change in `apps/app` (a component, route, style, token, or copy), read `DESIGN.md`: every section except `## Components`, then the `## Components` entries you touch. Follow its tokens, components, and Do's and Don'ts. The code is the source of truth: tokens live in `apps/app/src/styles.css`, components in `apps/app/src/components/ui/`, and the `/design` route renders all of them. When you change a token or component, update `DESIGN.md` in the same change.

`DESIGN.md` is a symlink to `apps/app/public/design.md`, which the app serves at `/design.md`. Edit through either path.

The marketing site has its own system. Before any UI, copy, art, motion or sound change in `apps/website`, read `apps/website/DESIGN.md`: all of its Rules, and the entry of each section you touch.

## Code

- **Reasons live in names, types, error messages, tests and ADRs.** Code has no comments, and lint rejects one. See `docs/adr/0017-keep-the-reason-out-of-comments.md`.
- **Before you change a Durable Object** (`workspace.ts`, `bot.ts`, `credentials.ts` and what they own), read `docs/adr/0018-write-down-what-is-owed-before-acting.md`. A repeated check or an early schedule there is deliberate.
- **Before you delete code that looks redundant**, look for it in "What the libraries make the code do" in `docs/architecture.md`, or in `computer/README.md` for the container image.
- **UI reaches the Worker only through** `*-rpc.ts` types and server functions in `lib/`. Lint names the module that crossed.
- **Effects and timers**: poll with `hooks/use-polling.ts`, show time passing with `hooks/use-now.ts` or `hooks/use-countdown.ts`. `scripts/effect-budget.json` holds each file's remaining count. Lower it when you remove one, and never raise it.

## Verification

The full suite (`vp test run`) takes several minutes, almost all of it the browser-stage projects (`auth`, `workspace`, `models`). Scope each run to the change:

- **A ticket**: `pnpm exec vp run check`, plus the test files it adds or changes: `pnpm exec vp test run --project <project> <file>`. The projects are in `vite.config.ts`.
- **A whole project**, when the change reaches code its tests share: `auth` for sign-in, sessions, account linking and the Better Auth configuration; `workspace` for the workspace gateway and its Durable Objects; `models` for model access, the Credentials and Bot objects and turns; `computer` for `computer/`; `checks` for `scripts/`. A change to `apps/app/tests/auth/setup.ts` runs `auth`, `workspace` and `models`, which share its test stage.
- **The full suite** (`vp run verify`): once per spec, before its last ticket merges.

A skill the user invoked sets its own test steps; follow those instead.

`apps/app/tests/tasks.test.ts` and `threads.test.ts` play random orders of events against the real task and thread logic, in seconds and without Docker. After a change to `tasks.ts` or `threads.ts`, run them first. A failure prints a `seed` and `path`; pass both beside `numRuns` to replay it.

When writing a spec or ticket, name the test files that verify it.

### Rerunning failures

1. Save the failing project, file, full test title and error. Fix the failure and rerun just that case from the repo root. Use the reported declaration line for a single test, e.g. `pnpm exec vp test run --project app apps/app/tests/app-results.test.ts:85`. A line can select every row of an `it.each`. To select one row use its expanded title with `-t`.
2. Group related failures in one command. For example, `pnpm exec vp test run --project workspace apps/app/tests/workspace/screens.test.ts -t "gives each its own|says whom a waiting bot waits for|work short on a phone"`. The filter is a regular expression against the full name. Check the matched count. Even one case in `auth`, `workspace` or `models` starts the shared local stage. Run those projects together or sequentially because concurrent commands compete for the same port and state.
3. Once green, run the affected files together, e.g. `pnpm exec vp test run --project app --project checks` for both fast projects, or the affected project for a shared helper. If a failure only appears in a group, reproduce it with the preceding files and check shared state and cleanup. A passing retry alone doesn't explain a flake.
4. Reserve the full run for the verification point above. If it fails, repeat this scoped loop, widening to the whole suite only when the fix affects the whole suite.

## Domain and decisions

Name domain concepts as `GLOSSARY.md` defines them. Read the ADRs in `docs/adr/` that touch your area, and say so when your work contradicts one.

## Issue tracker

GitHub Issues on `metaloozee/ditto`, via `gh`. See `docs/agents/issue-tracker.md`.
