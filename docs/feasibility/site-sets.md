# Check public site sets

A site set groups the public hosts a task needs. **Reading & news** covers public articles. **Developer docs** covers repository pages, package pages and documentation. Some sites limit automated access or require a subscription. Stop at a sign-in wall. An approved site gives the computer a network destination only.

## Change a set

1. In [site-sets.ts](../../apps/web/src/lib/site-sets.ts), list each exact host once and explain what fails without it. Leave out sign-in pages, account settings and unrelated trackers.
2. Exercise the task in a disposable workspace with only that set approved. Read the filter’s refusals under `GET /api/workspaces/<id>/computer/refusals`. Check whether a missing resource prevents the requested task before adding its host.
3. Check an unrelated site stays blocked. Remove the set and check that explicitly approved hosts still work. On a running computer, wait for `network.verified` on the new policy.
4. Record the public page, required action, date, result and limitations using [the evidence format](evidence.md). Never include login details, cookies, private content or account identifiers.

The Workspace stores chosen set IDs. A retired ID contributes no hosts. Older approvals of individual hosts remain independent. The filter receives the latest set contents at the next start or site change.

## Regression tests

Run `pnpm exec vp run check` and the relevant tests.

- `apps/web/tests/site-sets.test.ts` checks unique IDs, exact hosts and reasons.
- `apps/web/tests/workspace/site-sets.test.ts` checks the catalog, live changes and removal.
- `apps/web/tests/workspace/isolation.test.ts` covers stale acknowledgements and missing isolation evidence.
- `apps/web/tests/models/site-request.test.ts` covers the owner’s response, Undo and turn resumption.

The [original feasibility record](decision-record.md) describes the earlier signed-in trials. They no longer determine the public catalog.
