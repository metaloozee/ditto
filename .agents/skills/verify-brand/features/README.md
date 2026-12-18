# Brand mark verification map

The maintained source for what the Ditto brand mark does, from the user's side. Read this index before driving the mark, then use the matching feature file as the recipe.

## Baseline preconditions

- The app is running from `brand.sh up` at `http://127.0.0.1:4517`, and `brand.sh doctor` reports all `ok`.
- The mark renders once on `/design` (the Brand section) and 10 times on `/design/auth`. It also renders on `/sign-in`, `/sign-up` and `/settings/verify-email`, which use the same component.
- In the workspace, only the face in a bot’s conversation header is interactive. `/design/team` shows it on sample data once a bot’s sidebar row is clicked. The sidebar, messages and settings draw faces `still`: pictures with no click target. A group thread’s header has no interactive face.
- Every check opens its own browser context, so `localStorage` starts empty and the mood starts `neutral`.
- Viewport 1280×900, device scale 1, headless Chromium at 60Hz.

## Driving conventions

- The handle is the button whose accessible name matches `<bot>, feeling <mood>. Change mood`; the brand mark’s bot is Ditto. The probe finds marks with `button[aria-label$=". Change mood"]`.
- Input is CDP `Input.dispatchMouseEvent` at the mark's bounding-box centre (`mouseMoved`, `mousePressed`, `mouseReleased`, `mouseWheel`), and `Input.dispatchKeyEvent` for the keyboard.
- Motion is read from the `transform` attributes of the body group (`svg > g`) and the eye group inside its clip group.
- Run checks with `brand.sh check --only <id>[,<id>]`.

## Proof and skip reporting

- Proof is the run's `report.md` plus the screenshots and frame dumps it names.
- A `Precondition:` failure is reported as unverified, with its reason. It is never reported as a pass.

## Features

| Feature | Check ids |
| --- | --- |
| [Moods](./moods.md): a click or key press cycles nine expressions | `mood-cycle`, `logo-sync`, `keyboard` |
| [Mood memory](./mood-memory.md): Ditto’s mood per browser and each specialist’s own, kept across reloads and tabs | `ssr-neutral`, `persist-reload`, `stale-storage`, `shared-marks`, `bot-moods`, `cross-tab` |
| [Idle life](./idle-life.md): breath, sway, glances, blinks | `idle-life`, `offscreen-pause`, `reduced-motion` |
| [Gaze](./gaze.md): only the eyes follow the pointer | `gaze`, `gaze-header` |
| [Press and hop](./press-hop.md): squash, hop, mid-blink mood swap | `press-hop`, `press-cancel`, `press-other-buttons` |
