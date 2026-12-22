# Cursor skills in Claude Code

`create-verification-skill` and `maintain-verification-skill` come from `cursor/plugins` and use Cursor names. This file replaces the adapter they link to (`../../docs/harness/claude-code.md`), which isn't installed.

| The skill says                 | Do this                                                                                                                                                                                                 |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.cursor/skills/verify-<app>/` | `.agents/skills/verify-<app>/`, with a symlink to it in `.claude/skills/`. `verify-auth` and `verify-brand` are there already. `npx skills` doesn't manage them, so they are not in `skills-lock.json`. |
| A read-only subagent           | `Agent` with `subagent_type: "Explore"`. It keeps `Bash`, so the brief also says "do not edit files", and you check `git status` afterward.                                                             |
| Ask the user                   | `AskUserQuestion`. In `-p` mode it is absent, so ask in plain text.                                                                                                                                     |
| Open a PR                      | `gh pr create`, under the user's own rules on commits and PRs.                                                                                                                                          |
