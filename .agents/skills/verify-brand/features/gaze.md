# Gaze

The eyes follow the pointer anywhere on the page. They snap to it in about 60ms and narrow as they turn toward an edge, as if drawn on a sphere. The body never turns or shifts toward the pointer; it only breathes. Two and a half seconds after the pointer stops moving, or as soon as it leaves the window, the mark goes back to glancing on its own.

## Sub-features

- `gaze` moves the pointer to three targets relative to the mark's centre: right (+600, 0), up-left (−250, −250) and down (0, +250). For each target it checks these things:
  - The gaze recovered from the eyes switches to `pull = 1 − exp(−dist/220)` along the pointer's direction, within one frame of the `pointermove`, and stays there exactly.
  - The body doesn’t shift or squash while the eyes move.
  - The settled eyes are at `8.5·sin(gx·π/4)` and `7.5·sin(gy·π/5)`.
- The idle return: after the last move, the gaze holds exactly while `now − event.timeStamp ≤ 2500ms`. The first frame after that leaves the pointer's gaze.
- Leaving: when the pointer moves out of the window, the gaze lets go within a frame instead of holding for 2.5s.
- `gaze-header` opens Writer’s conversation on `/design/team` and moves the pointer to two targets. The 96px face’s eyes settle where `gaze` says they should, and its body does nothing but breathe.

## How to get to it (user POV)

- Open `/design` and move the mouse anywhere in the window.
- Stop moving and wait about 2.5s, or move the pointer out of the window.
- In the workspace, open a bot’s conversation and move the mouse. The face above its name follows.

## Driving it with brand.sh

Preconditions:

- The mark sits at about (280, 275) on `/design` at 1280×900, so all three targets fall inside the viewport. The check reports a `Precondition:` failure if a layout change moves one outside.

- **Track.** Run `brand.sh check --only gaze`. The run saves `frames-gaze-right.json`, `frames-gaze-up-left.json` and `frames-gaze-down.json`.
- **Idle return.** The same run saves `frames-gaze-idle-return.json`, and the `gaze held until idle` fact is 0.
- **Leaving.** The same run moves the pointer above the viewport, which fires a real `pointerleave`, and saves `frames-gaze-leave.json`.
- **Conversation header.** Run `brand.sh check --only gaze-header`. The run saves `gaze-header.png`.

## Gotchas

- Touch pointers are ignored for gaze. CDP mouse input is always `pointerType: "mouse"`, and no check covers touch.
- The app measures the idle window from the `pointermove` event's `timeStamp` and compares it with the rAF time. The probe records both, and the check uses the same clock as the app.
- Keep tracking targets inside the viewport. A move outside it fires `pointerleave`, not `pointermove`, and ends the hold.
- The header face settles in from 0.9 scale over 450ms, so measure its box after that.
