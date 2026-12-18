# Moods

Clicking the mark, or pressing Enter or Space on it, changes its expression. The nine moods go in a fixed order and wrap around to the start: neutral, happy, love, surprised, wink, angry, sad, dizzy, sleepy. The accessible name always says the current mood.

## Sub-features

- `mood-cycle` covers nine clicks: each advances one mood, and the ninth wraps to neutral. The name updates each time, and each mood's rendered SVG matches `baseline/moods.json` exactly.
- `logo-sync` draws the mark's body and neutral eye sprites at 48px and checks that `public/logo.svg` draws the same pixels, within 2/255 per channel for canvas rounding.
- `keyboard` reaches the mark with Tab, then presses Enter and Space. Each hops and advances one mood, with no press squash first.

## How to get to it (user POV)

- Open `/design`. In the Brand section, click the mark.
- Click any mark on `/sign-in`, `/sign-up` or `/design/auth`, or the face in a bot’s conversation header. Faces in the sidebar and messages are pictures.
- Focus the mark with Tab and press Enter or Space.

## Driving it with brand.sh

Preconditions:

- Fresh context (mood `neutral`).
- Reduced motion is emulated, so the expression swaps immediately and the SVG has no transforms. That makes the markup deterministic.

- **Cycle.** Click the centre of the mark nine times. Run `brand.sh check --only mood-cycle`. The sequence fact reads the nine moods then `neutral`, and `localStorage["ditto-mood"]` is `"neutral"`.
- **Expressions.** For each mood, the button's `outerHTML` (with `useId` ids normalised to `ID-*`) equals the baseline. The run saves `mood-<n>-<mood>.png` crops.
- **Logo sync.** Run `brand.sh check --only logo-sync`. The fact for differing pixels is 0.
- **Keyboard.** Run `brand.sh check --only keyboard`.

## Gotchas

- The baseline covers the whole button markup, including classes and sprite tiles. It doesn’t cover the sprite sheet’s pixels. `logo-sync` covers only the Cobalt body and neutral eyes, so look at the `mood-*.png` crops after changing the art. A class change on the `/design` mark trips it too, which is intended.
- Regenerate the baseline (`--update-baseline`) only after the user approves the visual change, and show them the diff.
