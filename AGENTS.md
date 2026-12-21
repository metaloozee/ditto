## Design system

Before any UI change in `apps/web` (a component, route, style, token, or copy), read `DESIGN.md` and follow its tokens, components, and Do's and Don'ts. The code is the source of truth: tokens live in `apps/web/src/styles.css`, components in `apps/web/src/components/ui/`, and the `/design` route renders all of them. When you change a token or component, update `DESIGN.md` in the same change.

`DESIGN.md` is a symlink to `apps/web/public/design.md`, which the app serves at `/design.md`. Edit through either path.

The marketing site has its own system. Before any UI, copy, art, motion or sound change in `apps/website`, read `apps/website/DESIGN.md`: all of its Rules, and the entry of each section you touch.

## Verification

The full suite (`vp test run`) takes several minutes, almost all of it the browser-stage projects (`auth`, `workspace`, `models`). Scope each run to the change:

- **A ticket**: `pnpm exec vp run check`, plus the test files it adds or changes: `pnpm exec vp test run --project <project> <file>`. The projects are in `vite.config.ts`.
- **A whole project**, when the change reaches code its tests share: `auth` for sign-in, sessions, account linking and the Better Auth configuration; `workspace` for the workspace gateway and its Durable Objects; `models` for model access, the Credentials and Bot objects and turns; `feasibility` for `feasibility/`; `checks` for the lint rules in `scripts/ditto-lint.mjs`. A change to `apps/web/tests/auth/setup.ts` runs `auth`, `workspace` and `models`, which share its test stage.
- **The full suite** (`vp run verify`): once per spec, before its last ticket merges.

When writing a spec or ticket, name the test files that verify it.

## Agent skills

### Issue tracker

GitHub Issues on `metaloozee/ditto`, via `gh`. See `docs/agents/issue-tracker.md`.

### Domain docs

Single-context: root `GLOSSARY.md` and `docs/adr/`. See `docs/agents/domain.md`.
