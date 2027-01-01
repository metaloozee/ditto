# After Hours

The design system for Ditto's marketing site. The interface is charcoal and still. The hero scene and the bots are the only bright things on the page.

- **Rules** hold for everything here. Read all of them before you build or change anything.
- **Sections** say how each part of the page works. Read the one you are changing, and The deck when you touch how sections follow each other.

Tokens and classes live in `src/system.css`, and `/design` renders them beside the live scene. The art comes from the assembly line (`src/assembly.ts`) and the Hoodie sprites (`apps/app/src/components/hoodies.png`). When you change a token, a class or a section, update this file in the same change. A comment under a rule holds the owner's words, and a newer one wins.

## Before you show it

1. Step through every new or changed animation frame by frame at 1534×862 and 390×844, forwards and back, and turned round halfway. Look at still art at both sizes. Done when nothing overlaps, cuts, jumps, shows twice or disagrees in scale.
   Why: the owner should not be the one who finds these.
   <!-- 2026-12-21: "Do your own audits carefully." -->
2. Look at every other section too. Done when each still shows only its own words and controls.
3. From the repository root, run `pnpm exec vp run check` and `pnpm exec vp test run --project checks scripts/website-style.test.ts`. The second one finds developer words, animated layout and a scoping mistake in styles.

# Rules

## Styles that look removable

- A distant roof in Factory sinks into the dark with a gradient, not a mask. Blur and masks are redone on every frame.
- Ready and Factory hide with opacity, not `visibility`. A hidden scene drops out of the tab order, so the keyboard would skip the shop and the last Sign Up.
- `:is()` never matches an element of another component, such as the pause button in Factory. Give it a rule of its own.
- The scenes share one screen, so a scene's sky or hall must fade when its section does.
- Sign Up flies by transforms alone. Its plate and its words each scale to their new size, so the browser lays out no frame in between.
- Without script or with reduced motion the sections follow each other as an ordinary page, and with forced colors the browser's own scrollbar stays.

## The art pixel

`--px` is one art pixel: **3px from 768px wide, 2px below**. The interface and the factory share a line weight.

- Outlines, spacing, pixel type and sprites are multiples of `--px`. Changing it rescales the page.
- Spacing counts art pixels: `--s1` 2, `--s2` 4, `--s3` 8, `--s4` 16, `--s5` 32, `--s6` 48. On a desktop that is 6, 12, 24, 48, 96 and 144px. `--s3` goes inside and between objects, `--s4` between groups, `--s5` above and below a section.
- Text columns, breakpoints and Figtree sizes use ordinary pixels.

## Color

The site uses the app's dark tokens, by the same names and values (`/DESIGN.md`), so signing up doesn't feel like changing products. When one changes there, change it here. The site has no light mode.

| Token                                | Value                | Use                                       |
| ------------------------------------ | -------------------- | ----------------------------------------- |
| `--background`                       | `#19191a`            | The page (the app's sidebar, its darkest) |
| `--card`                             | `#222223`            | Cards                                     |
| `--panel`                            | `#272728`            | Signs and secondary buttons               |
| `--border`, `--panel-border`         | `#353537`, `#3e3e40` | Outlines                                  |
| `--foreground`                       | `#f3f3f4`            | Text                                      |
| `--muted-foreground`                 | `#c0c1c3`            | Supporting text, glyphs                   |
| `--primary`, `--on-primary`          | `#f3f3f4`, `#19191a` | The main button                           |
| `--link`                             | `#9fbdff`            | Links                                     |
| `--ring`                             | `#5884f8`            | Keyboard focus                            |
| `--success`                          | `#75d78d`            | Finished work                             |
| `--destructive`                      | `#fda19a`            | Failed work                               |
| `--primary-hover`, `--primary-shade` | `#ffffff`, `#a9aaad` | The main button's hover and bottom edge   |
| `--line`                             | `#5f5f63`            | Task lines (decorative)                   |
| `--on-scene`                         | `#19172e`            | The sprites’ ink and scrollbar outline    |

- A bot's color belongs to that bot. Never use it for a heading, a button, a chart or a background.
- Green means finished and nothing else. Work in progress is grey, so the change to green carries the point.
- Separate sections with space. They all share the page's own color.
- **Scenery behind a subject sinks into the page.** Mix its colors towards `--background`, darks as much as lights: about 45% for outlines and darks, 60% for warm colors, 35% for green. Fade it towards the ground too. It is right when the subject is the first thing you see.
  Why: at full contrast it stands at the same depth as the subject and competes with it.
  <!-- 2026-12-21: "It looks good but does not blend well in the background." -->

Lowest contrast on background, card and panel, WCAG 2: text 13.5, muted 8.3, link 7.9, success 8.5, destructive 7.6, focus ring 4.3. The button label is 15.9.

## Type

| Class      | Face        | Desktop | Phone  | Use                                |
| ---------- | ----------- | ------- | ------ | ---------------------------------- |
| `.display` | Jersey 10   | 74.7px  | 56px   | "Software factory", once per page  |
| `.title`   | Jersey 10   | 56px    | 37.3px | One per section                    |
| `.label`   | Jersey 10   | 37.3px  | 37.3px | Buttons and short names            |
| `.heading` | Figtree 700 | 20px    | 20px   | Headings inside a section          |
| body       | Figtree 400 | 18px    | 18px   | Everything people read             |
| `.lead`    | Figtree 400 | 20px    | 18px   | The sentence under a scene's title |
| `.small`   | Figtree 400 | 15px    | 15px   | Captions and notes                 |

Jersey 10 draws one font pixel per 3/56 em, so only sizes that are multiples of 18⅔px stay on the grid. That is why the sizes look odd. The one exception is Sign Up in its corner, at 28px. Otherwise never pick one in between, scale it with `clamp()`, bold it or letterspace it. Anything longer than about eight words is Figtree. Use sentence case, except the Sign Up button.

## Objects

Objects have a one-pixel outline and flat color. Depth and softness come from the outline and from space, so there is no glow and no `border-radius`. Blur and gradients have one job: fading something into the page (see Motion).

- **`.object`**: the outline. It sits one art pixel outside the box with the corner pixels missing, which is how the sprites round a corner. Combine it with every class below.
- **`.button`**: white with a grey bottom edge, one per view. It drops one art pixel when pressed. `.secondary` is panel grey. `.icon` is square and needs an `aria-label`.
- **Only a section's main button is 54px tall**, and a button beside it shares that height. One that floats over the page is 42px, Sign Up in its corner 36px with 28px words, a badge 30px.
  Why: a large pixel button competes with the main one.
  <!-- 2026-12-21: "Make it a bit compact", about Sign Up and again about GitHub. 2026-12-22: "The Sign Up button is too big." -->
- **A link to another product is a badge**: a 30px secondary button with that product's logo and name in `.small` type. A link inside a sentence stays a link.
  <!-- 2026-12-21: "I don't like the 'See the code on GitHub'. Use the GitHub icon or create a custom badge." -->
- **One of each control on screen.** Pause sits at the bottom right of the hero, and in every later section at the top left, across from Sign Up (`<MotionButton corner />`). A section that is not the current one hides its own.
  Why: to the reader it is one button, so a second one is a mistake.
  <!-- 2026-12-21: "Two pause buttons. Too bad." -->
- **`.card`**: one step lighter than the page. Most content sits straight on the page. Keep cards single: no nesting, no row of three.
- **`.sign`**: a glyph from `src/signs.json` on a 16 by 12 grid, with a word nearby. Glyphs are grey; `.done` is green.
- **Say it once.** Leave out a connector, a name or a label when the motion or a face already says it. A name a sighted reader doesn't need still goes to screen readers.
  Why: it is overkill, and it takes the room the art needs.
  <!-- 2026-12-21: "I suppose the lines are an overkill." "Hide the bots' names." "Remove the timing label from the header." -->

## Bots

`<Bot look="Cobalt" mood="happy" />` draws a sprite 48 art pixels square. `scale={2}` is the large size, once or twice per page. `scale="mark"` is the 48px face for the header. Never use any other scale, rotate, recolor, crop or mirror a bot, or put one inside a circle.

A mood reports something: happy for finished work, dizzy for a failure, sleepy for rest. Pass `alt` unless the bot's name is beside it.

The portraits are the reference for how a bot looks, because people see them in the app.

**A section at rest shows at most four large bots**, with open space between them. The factory at the end is the exception: its windows are the crew at home.
  <!-- 2026-12-21: "There are too many bots. I don't want 8. I want a small room to breathe as well." -->

## Art

Everything drawn for this site, from a logo to a street of factories.

- **Keep the interface restrained.** Put intricate detail into the artwork, machinery and characters. Keep the words and controls simple.
  Why: the artwork gives Ditto its personality while the interface stays readable.
  <!-- 2026-12-21: "It seems clean and professional" "Maybe something overdriven with the artwork like I have right now." -->
- **Copy the scene you join.** Use its `--px`, outlines, materials, roof steps and window size. A window that could hold a bot in front holds one behind.
  Why: a second scale or drawing style reads as another picture pasted in.
  <!-- 2026-12-21: "I can see lots of discrepancies in your designs for it." -->
- **Pick props that belong to the story.** Every object must follow from the example being told. The baker dreams of a cake, so the shop has a cake, a price and a Buy button.
  Why: a prop from another example, such as a calendar in a cake shop, makes the reader stop and wonder.
  <!-- 2026-12-22: "I really don't know why you like calendars a lot. The storyline is good but please pick the props that make sense." -->
- **Give every part a reason.** A machine stands on something and does something. Work enters and leaves through an opening, and nothing ends at a bare edge.
- **Outline every mechanical part** with one continuous art pixel of ink, including rails, joints, endpoints and moving pieces. Check the outline at both ends of the travel.
  Why: a bare edge makes the machinery look unfinished.
  <!-- 2026-12-22: "Add proper borders to it." -->
- **Show the real thing**: a message, an app's logo, a named task. A glyph supports it and never stands in for it.
  Why: people who don't write software recognize real things.
  <!-- 2026-12-21: "Display actual animated faux message instead." "Real world task with real icons." -->
- **Let visitors use the result** when a scene shows software being built and the result can run in place.
  Why: playing the finished game makes the factory’s promise tangible.
  <!-- 2026-12-22: "Go with what you just recommended. A + C" -->
- **Leave no dead area.** Compose full-screen illustrations for each viewport. On phones, rearrange the scenery instead of shrinking a desktop picture.
  Why: the scene should fill the screen at either size.
  <!-- 2026-12-21: "something better that does fill the screen and looks good and meaningful" -->
- Where the page looks empty, put quiet scenery that tells the story, or resize the section so the gap goes. Bright subjects stay as few as they were.
  <!-- 2026-12-21: "I hate the gap at the bottom." "Constantly working to maybe fill the whitespace." -->
- Nothing stands or passes behind words. Plan the art around them, high at the edges and low in the middle.
- Draw curves on a canvas in whole art pixels, so they step like the sprites.

## Motion

**Fade.** Everything arrives and leaves the same way: it fades over `--fade` (250ms, ease-out) and drifts by `--drift` (12px). Use `.fades`, and set `--shown` to 0 to send something away. A section leaves in the direction of the scroll. Arrivals may wait with `--wait`; leaving never waits.

- **Nothing is ever cut.** What leaves under an edge dissolves with `.veiled`, whose steps are eased. For another edge, use the same steps. Things drawn on a canvas fade by the same rule. The roller door in Factory is the one exception.
  Why: a clip shows as a hard line, and so do both ends of a two-stop gradient.
  <!-- 2026-12-21: "I want proper fade and not a cut like that." "I dont want hard cuts." "Add multi-layer progressive fade." -->
- **One thing, one path.** What the reader sees as one thing (a bot, a button, a message) travels in one continuous path from where it was to where it goes. It stays visible all the way, there is only ever one of it, and it fades only where it arrives.
  Why: a gap in the middle makes it two things.
  <!-- 2026-12-21: "It disappears in the between and shows up again." "The sign up button on the top moves its way to the center." -->
- **Animate the return trip** of every repeating mechanism. Its last frame must flow into its first. Check two complete cycles, including the reset.
  Why: a jump back to the starting position breaks the illusion of a working machine.
  <!-- 2026-12-22: "The hand also does not move or transition back to its original place properly." -->
- **Moving things keep clear** of words, of faces and of each other. Something on its way to a face fades as it reaches it.
  <!-- 2026-12-21: "It should not be overlapping like this. It should fade away when it is near the avatar or at it." -->

**Choreograph.** One thing leads and the rest follows it.

- Time the others as a share of the leader's move, and let them overlap, so it reads as one gesture. What stands in the leader's way goes first.
- In a group, make the gaps shorter and shorter, from the middle outwards.
  <!-- 2026-12-21: "Such animations are not well choreographed." "The motion is not quite smooth", with Emil Kowalski's choreograph skill as the reference. -->

**Keep it smooth.**

- Animate only `transform`, `translate`, `scale` and `opacity`. To change a button's size, scale the plate behind its words (`.flies`).
- A flight has one path and one easing, not one for each axis. What is thrown goes up and over in an arc and is caught softly.
- What is thrown, or read on the way, moves smoothly. Only a hop moves by whole art pixels.
- Sprites change mood by swapping frames. Never stretch or turn one.
- Hover changes color at once, and nothing else.
- Stop a loop that is out of sight, paused or under reduced motion. Its first frame must look finished, because that is the one people with reduced motion see.

## The story

The idea to land is **software factory**: a team of bots that makes software for you, on demand. The phrase is the headline, the largest type on the page and part of the page title. Most readers are not developers, so the sentence under a title always says it in plain words. Leave out developer terms such as pull request, repo, deploy and agent.

**Explain Ditto through everyday moments**: "Give Ditto a task, then go to work or go to bed. It keeps its bots going until the job is done." The factory is the only metaphor, and Ditto has no job title here. The app does call it the Chief of Staff.
Why: a job title is one more thing to explain.
<!-- 2026-12-21: "Drop the Chief of Staff thing. I like 'Give Ditto a task, then go to work or go to bed…'" -->

Each section's title is one beat. Read alone, the titles should tell the story, and "it" is the factory.

1. The assembly line: "Your own software factory"
2. Ditto and the tasks: "Give it a goal"
3. The baker's night: "It works while you're away"
4. The finished cake shop: "It's ready when you're back"
5. The fine print: the receipt
6. The factory at night: "Open your factory". It is the last section, and it answers the first.

# Sections

## Header

Ditto's face, the brand mark at 48px (`scale="mark"`), and the wordmark in `.label` type on the left, Sign Up on the right once the page moves. All three are centered vertically, with no background and no border. As soon as the page moves, the face and the wordmark fade out together, drifting up, and only Sign Up stays, because the sections have faces of their own. At the top of the page Sign Up sits under the headline instead, and in the last section it leaves its corner and flies to the middle. They come back at the top. The header shares `--stage` with the corner controls, inset by at least `--s3` and capped at 1440px. The artwork spans the viewport.

- **Keep the header transparent during scroll.** Anchor the artwork’s top fade at the viewport edge, at most `--s4` deep. Never offset the mask by the header height.
  Why: a dark band behind the controls makes the header look opaque.
  <!-- 2026-12-22: "The header / navbar stays transparent. This fade is too harsh" -->

## Scrollbar

`<Scrollbar />` goes at the end of every page's body. It floats over the page and takes no width, so nothing shifts. The page still scrolls natively. The bar is a sprite-outlined block at the right edge. It fades in while the page moves or the pointer is near, and out again after 900ms. Drag it, or press anywhere on the edge to jump. Touch screens, forced colors and pages without script keep the browser's own bar.

## The deck

The six sections share one screen, pinned for 840svh. `ENTER`, `LEAVE` and `REST` in `src/pages/index.astro` hold the scroll positions. The first screen of scroll lifts the factory off Goal. Every other move follows the scroll too. Only Sign Up's flights and the factory's windows and words play on their own clock. Scrolling back reverses it all.

- **For scroll-driven reveals, place the incoming scene underneath before the scroll starts.** Tie both positions to scroll progress so reversing halfway retraces the same path.
  Why: continuous movement makes the two scenes feel like parts of the same space.
  <!-- 2026-12-21: "the hero section slide or glide up and beneath it, the goal section is already there." -->
- **Assembly line to Goal**. The belt follows the scroll. The wall trails it by up to 72px. Goal is underneath from the start and glides up the last 22% of its height, slowing to rest. The shade below the belt scrolls off with it, leaving the scene below clear. The hero pause button leaves by halfway, when Ditto wakes. Goal’s pause button appears once the belt has passed.
- **Sign Up in the hero.** The header's button stands in the hero's `.slot` at full size and follows the scroll. After a tenth of the first screen it flies to its corner, and it flies back at the top. The link in the slot only shows without script or with reduced motion.
  Why: one button, so the reader never sees two.
- **Every move has one lead, one camera and one landing.** The lead travels the whole way. One camera carries the rest of the world, near things farther than distant ones. The landing causes what follows, and nothing small moves before it. New moves reuse `ramp`, `settle` and `jolt` from `src/pixels.ts`.
  Why: layers that each ease on their own read as a pile of effects.
  <!-- 2026-12-22: "`/animate` and `/choreograph` them properly." -->
- **The scroll has a little weight.** After the hero, scenes chase the scroll with a spring that never overshoots (`STIFFNESS`), so a mouse wheel does not jerk them. A jump by keyboard lands at once.
- **Goal to Night**, from 1.2 to 2.2 screens. Lead: Ditto, from the middle of Goal down to its desk. Its landing opens the laptop, then Biscuit looks up, the baker starts to dream and the title arrives.
- **Night to Ready**, from 2.95 to 4.1 screens. Lead: the shop's screen, off the laptop and into the machine that rises to meet it. Docking runs the lights along the machine, then the arms reach, Ditto lands, the crew pops up, the poster becomes the shop and the title arrives. If the night was still playing, the scroll rushes it to dawn.
- **Ready to Receipt**, from 4.65 to 5.7 screens. Lead: the machine, sinking until only its lights show. The hall goes dark, Ditto hops onto the machine and the receipt prints out of its top. The stamp comes last.
- **Receipt to Factory**, from 6.15 to 7.15 screens. Lead: Ditto, who stays while the receipt tears off and drifts away, the machine drops and the factory rises until its door meets Ditto. Then the shutter comes down, the windows light from the door outwards, and Sign Up flies in under the title.
- **Never cover the screen to change the scene.** No panel, curtain or wipe. Something from the old scene travels into the new one, and the world moves around it in layers.
  Why: a slab that slides over the page reads as a slide deck.
  <!-- 2026-12-22: "The transitions look so powerpoint coded, bro." "I like the transition from hero to the Give it a goal section" -->
- **A sky comes and goes in art pixels**, with an ordered dither from the top, never as a soft fade over another scene.

With reduced motion or without script, the sections simply follow each other.

## Assembly line

`<Office />` fills the first screen under the header. The factory wall is a separate layer behind the conveyor. Hang lights from the side girders and leave the middle clear for the centered headline and one sentence.

- The headline, the sentence in `.lead` and Sign Up form one group. The hero display uses 112px type with 84px line height on wide screens. Step down to 74⅔px, then 56px as space tightens. On narrow phones the headline wraps to three lines.
- Clover sends a circuit board along the belt. Cobalt finishes the game. The overhead gripper lifts the cartridge, slides it into Luna’s cabinet and returns above the next board. Cap both ends of the rail with outlined, bolted stops. The screen boots when the cartridge seats. The pusher retracts before the hand returns and the jaws lower once the belt stops. Luna reacts as the picture comes up.
- A space shooter and a road racer alternate every six seconds. Hover, tap, drag or steer with the arrow keys to take over. Hold the line while the player steers. Escape, leaving with the mouse, losing focus or ten idle seconds returns control to the demo.
- Open on the completed sequence. Pause at the bottom right. Stop out of view and start still under reduced motion.

## Goal

`<Goal />` puts Ditto at the center as the mass on the page. Three lines curve towards it. Tasks come in from the left on grey lines, as an app's logo in a blue ring with what you ask for in plain words. Each goes behind Ditto and comes out on a green line as its result: the same logo, a green ring, a check and what you got. Apps on the middle line pass without words. Ditto is happy when a result comes out on top. A phone has no room beside Ditto, so there only the top line speaks, from over Ditto's head. Only the tiles move; the lines hold still once they are out.

Logos are 16×16 pixel versions of the real ones, in `src/apps.json`. They keep their brand's colors. They are examples of work, not a list of apps Ditto connects to.

## Night

`<Away />` plays one night in 12 seconds and holds its last frame. A baker dreams of a cherry cake. Ditto and Biscuit build a shop that sells the same cake, layer by layer, and test it at dawn: the cake goes into a ribboned box and Buy turns into Sold. The baker sleeps on.

- The cake in the dream and the cake in the shop are the same drawing. That match tells the story, so keep both in view.
- `src/night/night.ts` draws the scene as a function of the time alone, so it can stop, go back and be checked at any moment. `bakery.ts` holds the cakes, the box and the shop's screen, and `loft.ts` the room and the sky.
- The shop's screen holds a name, a cake, a price and a button. Leave it at that.
- With reduced motion it shows the last frame.
  <!-- 2026-12-22: "I like the storyline" -->

## Ready

`<Ready />` is the finished shop, on the screen of a machine in the factory hall, in the morning. Visitors can use it: pick a cherry, lemon or chocolate cake and press Buy. That cake comes out of the oven, rides the belt and ends in a box, and the bots cheer.

- It is the brightest thing on the page, because it is the payoff.
- `src/shop.ts` places and draws the machine. The hall, the belt and the arms are those of the assembly line, with `MORNING` in the windows.
- The shop is real HTML with its own look, laid out by container queries: three cards, small cards on a low screen, and a list on a tall phone.
- Buying works while the scene is paused and with reduced motion. Then the box is simply there.
  <!-- 2026-12-22: "It's ready when you're back can be overdriven with respect to the current page's aesthetics." -->

## Receipt

`<Receipt />` holds the fine print: how open Ditto is, whose AI it uses, what it costs and whether it is finished. The cake machine prints it, so it carries on from the cake the reader just bought.

- **Quiet.** One sheet, one small stamp, one bot and the dark around them. No smoke, sparks, second machine or extra props.
  <!-- 2026-12-22: "tone down it a bit. It is too overdriven. I want it to have a space to breathe as well" -->
- **No title.** The sheet starts with its first fact.
  <!-- 2026-12-22: "Remove the name as well. Too much redundant information." -->
- **Every line is true, and the joke sits under the fact.**
- Ditto stands beside the paper on a wide screen, and in front of its blank corner on a narrow one. `receiptPlace` in `src/shop.ts` decides.

## Factory

`<Factory />` ends the page. It is the software factory itself, seen from outside at night: a hall with Ditto's name and a roller door, a chimney, and a wing on each side under a saw-tooth roof. The night is the page's own charcoal, not a sky.

- It is made of bays, 64 art pixels wide (56 on a phone), one window each. A wider screen shows more whole bays, one to four a side. Never cut a window in half. Below 1056px there is one bay a side, and a second floor when the screen is tall enough.
- The windows are the size of a bot. Four bots are in. The other rooms stay dark, so the building has room to breathe.
- Pointing at Sign Up, focusing it or pointing at the door sets `--open` to 1. The door goes up, Ditto stands behind it, the dark rooms light up and everyone smiles. A closed door still lets out a strip of light. On a touch screen it opens by itself after the windows, and with reduced motion it is always open.
- Behind it stand other factories, already at work, so the space beside the words says what the page sells. They are built like the one in front: the same bricks, saw-tooth roofs and banded chimneys, and windows that could hold a bot. The whole district fades towards the ground, so the roofs in front stand clear.
- Two of them stand open. On the left a press stamps grey crates, and they go on in green with a check. On the right a crane loads the finished ones. Crates come in and leave through tunnels.
- The skyline is high at the edges and low in the middle. Where there is no room for the two open halls, only the roofs, the chimneys and the lights stay.
- `src/district.ts` plans and draws all this on two canvases: one that stands still, one for what moves. The second one stops while the section is out of sight or paused.
- The door links to the same place as Sign Up, but only for the pointer. The whole building is hidden from screen readers.
- The last line, on the ground, invites the reader to see how Ditto is made. The receipt already gives the license, so it is not repeated here. Beside it stands a badge: the GitHub mark in one color, which comes from `src/apps.json`.
- **Privacy** stands beside the badge, in `.small` type. It is a link, not a badge, because it stays on this site. On a narrow screen the two share the row under the last line.

## Privacy

`/privacy` is a page to read, apart from the deck: the header's face and wordmark, then one 62ch column straight on the page. The title is `.display`, each topic is a `.heading` with body text, and topics are `--s4` apart. It has no Sign Up, art or motion.

- **Every line is true of the product.** Change the page when Ditto keeps something new, or when another company starts to handle it. Google reads it before people may connect Gmail.
