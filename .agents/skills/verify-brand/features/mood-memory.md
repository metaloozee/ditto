# Mood memory

Ditto’s mood belongs to the browser, not to one mark. The brand mark and Ditto’s faces all show it, in every workspace. Each specialist has its own mood in each workspace. Every mood survives a reload. A change in one tab reaches the other open tabs. The server can't see the browser's storage, so it always renders `neutral`. The stored mood takes over after hydration.

## Sub-features

- `ssr-neutral`: the server HTML for `/design` has one mark and `/design/auth` has 10, all with the name `Ditto, feeling neutral. Change mood`.
- `persist-reload`: two clicks give `love`, stored as `localStorage["ditto-mood"] = "\"love\""` (JSON). After a reload, the mark shows `love` within 3s of hydration.
- `stale-storage`: a stored `"bogus"`, `not json{` or `{"mood":"happy"}` renders `neutral`. The next click goes to `happy` and stores `"happy"`.
- `shared-marks`: one click on the first of the 10 marks on `/design/auth` turns all 10 to `happy`.
- `bot-moods`: on `/design/team`, a click on Writer’s face makes Writer `happy` and stores it under `mood:ditto-face:ws-preview:writer`. Researcher and the brand mark on `/design` stay `neutral`. Writer is still `happy` after a reload.
- `cross-tab`: a click in tab A turns tab B (same browser profile) to `happy` without a reload.

## How to get to it (user POV)

- Click the mark, then reload the page or open another route that shows the mark.
- Keep two tabs of the app open and click the mark in one.
- In the workspace, open a specialist’s conversation and click its face, then open another’s.

## Driving it with brand.sh

Preconditions:

- A fresh context for each check. Tab B in `cross-tab` shares tab A's context.

- **Persist.** Run `brand.sh check --only persist-reload`. The facts show the stored value `"love"` and the mood after reload `love`. The run saves `persist-after-reload.png`.
- **Stale values.** Run `brand.sh check --only stale-storage`. All three stored values show `neutral`, and the first click gives `happy`.
- **Shared and cross-tab.** Run `brand.sh check --only shared-marks,cross-tab`. The run saves `shared-marks.png`, showing 10 marks in the same mood.
- **Specialists.** Run `brand.sh check --only bot-moods`. The run saves `bot-moods.png`.
- **SSR.** Run `brand.sh check --only ssr-neutral`. This is plain HTTP and needs no browser.

## Gotchas

- The flicker after a reload, from `neutral` to the stored mood, is expected behaviour. A cookie would be needed to make the server render the stored mood.
- `stale-storage` is the only check that writes storage directly. It stands in for a value left by an older build.
- Cross-tab sync uses the `storage` event, which fires only in other tabs. Tab A updates through its own state.
- A specialist’s key holds its workspace’s ID and its lowercased name. No check covers two workspaces, and `cross-tab` covers only Ditto.
- The chosen Hoodie is stored beside the mood (`look:…`). `apps/app/tests/workspace/home.test.ts` covers it, not this skill.
