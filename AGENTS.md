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

## Verification

The full suite (`vp test run`) takes several minutes, almost all of it the browser-stage projects (`auth`, `workspace`, `models`). Scope each run to the change:

- **A ticket**: `pnpm exec vp run check`, plus the test files it adds or changes: `pnpm exec vp test run --project <project> <file>`. The projects are in `vite.config.ts`.
- **A whole project**, when the change reaches code its tests share: `auth` for sign-in, sessions, account linking and the Better Auth configuration; `workspace` for the workspace gateway and its Durable Objects; `models` for model access, the Credentials and Bot objects and turns; `computer` for `computer/`; `checks` for `scripts/`. A change to `apps/app/tests/auth/setup.ts` runs `auth`, `workspace` and `models`, which share its test stage.
- **The full suite** (`vp run verify`): once per spec, before its last ticket merges.

A skill the user invoked sets its own test steps; follow those instead.

When writing a spec or ticket, name the test files that verify it.

## Domain and decisions

Name domain concepts as `GLOSSARY.md` defines them. Read the ADRs in `docs/adr/` that touch your area, and say so when your work contradicts one.

## Issue tracker

GitHub Issues on `metaloozee/ditto`, via `gh`. See `docs/agents/issue-tracker.md`.
