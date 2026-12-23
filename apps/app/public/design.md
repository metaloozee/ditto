---
version: alpha
name: Ditto
description: Design system for Ditto, a dark-first workspace for running sandboxed coding agents. Built on shadcn (base-nova style) with Base UI primitives and HugeIcons.
colors:
  background: "#1e1e1f"
  sidebar: "#19191a"
  card: "#222223"
  panel: "#272728"
  popover: "#272728"
  muted: "#2d2d2f"
  bubble-received: "#272728"
  bubble-sent: "#2f5ae8"
  on-bubble-sent: "#f3f3f4"
  accent: "#2d2d2f"
  sidebar-accent: "#272728"
  border: "#353537"
  panel-border: "#3e3e40"
  input: "#828386"
  field: "#19191a"
  foreground: "#f3f3f4"
  muted-foreground: "#c0c1c3"
  primary: "#f3f3f4"
  on-primary: "#19191a"
  signal: "#5884f8"
  ring: "#5884f8"
  link: "#9fbdff"
  success: "#75d78d"
  destructive: "#fda19a"
  light-background: "#fdfdfe"
  light-sidebar: "#f7f8f9"
  light-card: "#f7f8f9"
  light-panel: "#fdfdfe"
  light-popover: "#fdfdfe"
  light-muted: "#f2f2f4"
  light-bubble-received: "#f2f2f4"
  light-bubble-sent: "#2f5ae8"
  light-on-bubble-sent: "#fdfdfe"
  light-accent: "#f2f2f4"
  light-sidebar-accent: "#ebebec"
  light-border: "#dddee0"
  light-panel-border: "#dddee0"
  light-input: "#858689"
  light-field: "#f7f8f9"
  light-foreground: "#161617"
  light-muted-foreground: "#626366"
  light-primary: "#161617"
  light-on-primary: "#fdfdfe"
  light-signal: "#2f5ae8"
  light-ring: "#2f5ae8"
  light-link: "#2f5ae8"
  light-success: "#137738"
  light-destructive: "#b32228"
typography:
  display:
    fontFamily: Inter Variable
    fontSize: 2rem
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: -0.02em
  title:
    fontFamily: Inter Variable
    fontSize: 1.5rem
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: -0.01em
  heading:
    fontFamily: Inter Variable
    fontSize: 1rem
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: Inter Variable
    fontSize: 0.875rem
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: Inter Variable
    fontSize: 0.875rem
    fontWeight: 500
    lineHeight: 1.5
  caption:
    fontFamily: Inter Variable
    fontSize: 0.8125rem
    fontWeight: 400
    lineHeight: 1.4
  code:
    fontFamily: JetBrains Mono Variable
    fontSize: 0.8125rem
    fontWeight: 400
    lineHeight: 1.5
rounded:
  sm: 6px
  md: 8px
  lg: 10px
  xl: 14px
  card: 16px
  full: 9999px
spacing:
  xs: 4px
  sm: 8px
  md: 12px
  lg: 16px
  xl: 24px
  2xl: 32px
  3xl: 40px
shadows:
  screen-inset: "inset 0 2px 12px oklch(0 0 0 / 35%)"
  light-screen-inset: "inset 0 2px 12px oklch(0 0 0 / 12%)"
components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.label}"
    rounded: "{rounded.lg}"
    height: 32px
    padding: 12px
  button-secondary:
    backgroundColor: "{colors.muted}"
    textColor: "{colors.foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.lg}"
    height: 32px
    padding: 12px
  button-outline:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.lg}"
    height: 32px
    padding: 12px
  button-outline-hover:
    backgroundColor: "{colors.accent}"
  button-ghost:
    textColor: "{colors.foreground}"
    typography: "{typography.label}"
    rounded: "{rounded.lg}"
    height: 32px
    padding: 12px
  button-ghost-hover:
    backgroundColor: "{colors.muted}"
  button-link:
    textColor: "{colors.link}"
    typography: "{typography.label}"
  input:
    backgroundColor: "{colors.field}"
    textColor: "{colors.foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    height: 32px
    padding: 10px
  card:
    backgroundColor: "{colors.card}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.card}"
    padding: 6px
  card-panel:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
    padding: 16px
  card-footer:
    backgroundColor: "{colors.panel}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
    padding: 16px
  popover:
    backgroundColor: "{colors.popover}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.lg}"
    padding: 4px
  badge:
    backgroundColor: "{colors.muted}"
    textColor: "{colors.foreground}"
    rounded: "{rounded.full}"
    height: 20px
    padding: 8px
  tooltip:
    backgroundColor: "{colors.foreground}"
    textColor: "{colors.background}"
    typography: "{typography.caption}"
    rounded: "{rounded.md}"
  sidebar:
    backgroundColor: "{colors.sidebar}"
    textColor: "{colors.foreground}"
    width: 256px
  sidebar-item:
    textColor: "{colors.foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    height: 36px
    padding: 8px
  sidebar-item-active:
    backgroundColor: "{colors.sidebar-accent}"
    textColor: "{colors.foreground}"
  bubble-received:
    backgroundColor: "{colors.bubble-received}"
    textColor: "{colors.foreground}"
    typography: "{typography.body}"
    rounded: "{rounded.card}"
  bubble-sent:
    backgroundColor: "{colors.bubble-sent}"
    textColor: "{colors.on-bubble-sent}"
    typography: "{typography.body}"
    rounded: "{rounded.card}"
---

## Overview

Ditto is a quiet, dark-first tool for watching and steering coding agents. The interface is charcoal and near-white, with one blue reserved for signal: focus, links, work in progress, and the owner's own messages. The main call to action is a light button on a dark surface, never a colored one, so the eye goes to content and to what the agents are doing. Density is moderate: 14px text, 32px controls, 36px navigation rows.

The brand mark is the default Cobalt Hoodie in its neutral expression. Its artwork comes from the first column of `apps/app/src/components/hoodies.png`, combining the body and neutral eyes. The standalone `/logo.svg`, used in the account header and as the SVG favicon, embeds that 48px sprite. The multi-size `favicon.ico` (16, 32, 48), `apple-touch-icon.png` (180px, centred on charcoal) and `email-mark.png` (96px) use the same sprite. Regenerate them together when the Cobalt artwork changes.

The code email (`codeMessage` in `apps/app/src/lib/code-message.ts`, previewed at `/design/auth`; `email.ts` only sends it) carries the brand too: a light card on the light tokens, the mark at 48px, and the code in a dark screen (`#19191a`, 16px radius) with digits in light signal blue `#9fbdff`, JetBrains Mono at 36px. The mark travels as an inline PNG attachment (`email-mark.png`, 96px, generated from the neutral Cobalt sprite), since mail clients render neither SVG nor data URLs. The subject leads with the code (“482913 is your Ditto code”) and the body shows it once as one unbroken string, so Gmail offers to copy it.

Dark is the default. The app follows the operating system's appearance, and every token has a light counterpart (the `light-` prefixed colors above).

The system is shadcn's `base-nova` style generated on Base UI primitives, so behaviour (focus management, keyboard support, ARIA) comes from Base UI and the visuals come from these tokens. Source of truth: `apps/app/src/styles.css` for tokens and `apps/app/src/components/ui/` for components.

## Colors

Two ramps and three status colors. Neutrals carry almost every pixel; blue appears only where something is interactive or happening.

- **Sidebar (#19191a), background (#1e1e1f), card (#222223), panel (#272728):** surfaces step lighter as they come forward, in small even steps. Nothing is darker than #19191a; the darkest plane is charcoal, not black. Popovers share the panel color.
- **Foreground (#f3f3f4):** body text and headings.
- **Muted foreground (#c0c1c3):** supporting text, labels, metadata.
- **Edge (white at 8%, 13% on hover):** the outline button's 1px edge (`border-(--edge)`). In light mode it's black at the same alphas.
- **Border (#353537):** decorative hairlines, dividers, and the card shell's edge.
- **Panel border (#3e3e40):** the edge of panels inside a card. One step stronger than `border`, so nested panels stay distinct on the shell.
- **Input (#828386):** the edge of checkboxes and the unchecked switch track, which need a 3:1 boundary.
- **Field (#19191a) with field edge (white at 10%, 16% on hover):** text inputs, textareas, and selects. The fill is one step below the page so the field reads as sunken, with a 2px inner top shadow. The resting edge is deliberately quiet and does not reach 3:1; the sunken fill, the label, and the blue focus edge carry the affordance. Light mode: #f7f8f9 with black at 10%.
- **Primary (#f3f3f4) on on-primary (#19191a):** the one filled call to action per view.
- **Bubble received (#272728) and bubble sent (#2f5ae8):** conversation bubbles. A bot's message sits one surface step above the page with a `panel-border` hairline. The owner's is the deep signal blue in both modes (light mode's `signal`, `--blue-8` in dark), so your own words read as yours at a glance. Dark-mode `signal` (#5884f8) is too light for light text (3.5:1) and dark text on it reads poorly, so the bubble takes the deeper step. Light mode: #f2f2f4 and #2f5ae8. Received text is `foreground` (13.5:1 dark, 16.2:1 light). Sent text is `on-bubble-sent`: #f3f3f4 dark (5.05:1) and #fdfdfe light (5.51:1). The dark-mode bubble sits at 2.97:1 against the page; its text, not its edge, identifies it.
- **Signal (#5884f8):** running-state indicators. **Ring** uses the same blue for focus.
- **Link (#9fbdff):** link text. Lighter than signal, so link text clears 4.5:1 with room to spare on every dark surface.
- **Success (#75d78d) and destructive (#fda19a):** text color for positive and negative deltas, errors, and destructive actions. Destructive buttons use the color as a 10–20% tint behind destructive text, not as a solid fill.

Neutrals are OKLCH with chroma at or below 0.004 (hue 275), so they read as neutral charcoal. In code, components use semantic tokens (`bg-card`, `text-muted-foreground`, `bg-signal`); the numbered primitives (`--gray-*`, `--blue-*`) exist only inside `styles.css`.

Measured contrast, WCAG 2 and APCA, in both modes, against every surface each color renders on (page, sidebar, card, panel, hover): body text ≥ 12.4:1; muted text ≥ 5.4:1 (dark |Lc| ≥ 64); link text ≥ 5.5:1; success and destructive text ≥ 5.5:1 (dark |Lc| ≥ 60); checkbox and switch edges ≥ 3.4:1; button labels ≥ 7.6:1 on every stop of their gradients; field text ≥ 15.8:1 and placeholders ≥ 5.6:1 on the field fill; focus ring ≥ 4.3:1; primary button label ≥ 15.8:1.

## Typography

Inter Variable for the interface, JetBrains Mono Variable for code, paths, branch names, and IDs. Both are self-hosted through Fontsource.

| Role    | Size | Line height | Weight | Tracking | Tailwind              |
| ------- | ---- | ----------- | ------ | -------- | --------------------- |
| Display | 32px | 1.1         | 600    | -0.02em  | `text-display`        |
| Title   | 24px | 1.2         | 600    | -0.01em  | `text-title` (h1)     |
| Heading | 16px | 1.3         | 600    | 0        | `text-heading` (h2)   |
| Body    | 14px | 1.5         | 400    | 0        | `text-body` (default) |
| Caption | 13px | 1.4         | 400    | 0        | `text-caption`        |

- Display is for large numbers such as stat values. Pair it with `tabular-nums`.
- Emphasis inside a role is one weight step (400 → 500), not a size change.
- Headings use `text-wrap: balance`; paragraphs use `text-wrap: pretty`.
- Text inputs render at 16px below the `md` breakpoint so iOS Safari does not zoom, and at 14px above it.
- Font smoothing is set once on the root (`antialiased`).
- Hosts and email senders set in mono drop to 12px (`font-mono text-[0.75rem]`) so their x-height matches the Inter around them: inline in a line of text, in the site request card's host chips, in a set's host list, and for repository names and list values in an app's card. It's the one size off the scale, and only for these.

## Layout

- 4px base unit (Tailwind spacing). Common steps: 4, 8, 12, 16, 24, 32, 40.
- App shell: a 256px sidebar on the left, with the main panel inset by 8px and rounded 14px (`Sidebar variant="inset"`). Under 768px the sidebar becomes a sheet behind a trigger.
- Page content: centered, `max-w-5xl`, 16px side gutters on mobile and 32px from `sm` up, 40px top padding, 40px between sections. A single column of settings narrows to `max-w-2xl` so rows stay readable.
- Section header: a heading-role title, optionally followed by an info icon with a tooltip.
- Grids collapse to two columns, then one, on narrow screens. The page never scrolls horizontally.
- Auth screens (`/sign-in`, `/sign-up`): one left-aligned `max-w-sm` column centered on the page, with the mark, a title, a muted line, then the step. The email form comes first, with the primary button. GitHub and Google follow as `outline` buttons 16px apart, then a centered line that switches between sign-in and sign-up. On `/sign-in` only, the method this browser last signed in with gets a `default` “Last used” badge straddling its button's top edge at the inline end (12px in). On the primary button, whose fill matches the badge, a 2px `background` ring cuts it out; on `outline` buttons the opaque badge covers the border by itself, so no ring shows against their fill or hover. The buttons keep their variants, order and centered labels, so the email button stays the one primary. The badge comes from Better Auth's last-login-method cookie, read during SSR, so it never pops in. Linking a method in Settings doesn't move it. Feedback from a redirect arrives as a toast. Each step is its own screen, never a dialog: the step and any redirect message live in search params (`?step=verify`, `?notice=…`, `/settings?outcome=…&method=…`), so back and refresh work; a `notice` or `outcome` shows once as a toast and then leaves the URL, while what the visitor typed rides in history state, never the URL. Linking email in Settings is its own screen too (`/settings/verify-email`). Every state is drawn at `/design/auth`; `apps/app/src/components/auth.tsx` and `account.tsx` hold the screens.

- Failed provider sign-in shows an error toast with an option to try again or choose another method. Failed sign-out keeps the current screen open and shows a retry message.

- Signed-in home (`/`) is the owner's workspace, three panes on `SidebarProvider` (`apps/app/src/components/workspace.tsx`; every state at `/design/workspace`):
  - **Sidebar:** shadcn's sidebar, `variant="inset"`, `collapsible="icon"`. Specialists (`TeamBot`: face, name, role) list under Bots (**New bot**, below, adds one), in the same face rows, and selecting one opens its conversation under its own face. The role below each name is the one the owner gave the bot, or “Specialist”. The home page lists whichever bots the workspace has (#81). Each bot keeps its own conversation, memory sheet, settings and socket; switching opens the other bot's newest page the first time (skeleton bubbles meanwhile, or “Writer’s conversation didn’t open.” with Try again) and afterwards returns the owner to where they were reading, by the first exchange in view, or to the newest end if they were there, with its memory read again. An earlier page that doesn't load leaves “Earlier messages didn’t load.” with Try again above the oldest exchange, and nothing loads it again until the owner asks. On a phone, choosing a bot closes the sheet. Collapsed, it's a rail of 40px bot faces; expanded (16rem), each face gets its name and role, like a list of people. Ditto, the Chief of Staff, is first, then the Desk's row (**Desk**, below), the Team timeline's row, the Apps row (**Apps**, below) and the Threads group (**Team timeline** and **Group threads**, below), then the Bots group, then the account menu in the footer (initials, name, email; Settings and Sign out). Threads and Bots are the same `SidebarSection`: the caption heading with a 14px chevron opens and closes it (260ms open, 180ms closed, height and fade on `ease-out-strong`, reversible midway), and a ghost + at the heading’s end, its icon in line with the rows’ end padding, adds to it and opens it if closed. A section with nothing in it shows one dashed row saying the same. Each section’s state persists in a cookie (`sidebar_threads`, `sidebar_bots`), read during SSR. On the rail every 40px tile sits 8px from the next, within a group and between groups; headings and + are hidden and a closed section’s tiles stay hidden. Face rows are 56px tall with 14px corners, and the active row uses `background` with `shadow-sm`, the same surface and curve as the inset main panel, so the bot you're in reads as part of its page. The pin action sits at the end of the Ditto row and shows on hover or focus: “Collapse sidebar” when pinned, “Keep sidebar open” when peeking (⌘B does the same). Collapsed, the pointer reaching the rail, or focus moving in, opens it at once over the page without moving it (`peeking`: a ring, `shadow-lg`, 14px corners) until the pointer has been gone 200ms. There is no rail toggle bar along its edge. The pin persists in the `sidebar_state` cookie, read during SSR. Under 768px the sidebar is a sheet behind a trigger, the only trigger on the main screen.
  - **Conversation:** messages scroll the pane's full height under a floating header and composer, each backed by a progressive blur. The header centres the interactive 96px Hoodie with the secondary name pill resting on its shoulders like a nameplate: it overlaps the art’s bottom 16px and never reaches the visor. The name pill toggles the bot panel (`aria-expanded`, tooltip “Show computer”). The stage settles in from 0.9 scale with a 6px blur and the pill rises 90ms after it, 400–450ms on the strong ease-out. Messages sit in a `max-w-2xl` column. The composer is a floating 24px-radius pill on `popover` with a ring and `shadow-lg`: attach, a growing text field, and a round send button. It has six modes (`ComposerMode`): `soon` until conversation lands; `opening`, disabled with the usual placeholder while a bot's conversation opens or after it failed to, so nothing is sent that the page couldn't show; `no-model`, disabled with the placeholder “Connect a model in Settings to message Ditto” when the bot has no pair to start a turn on: no usable connection, or no default pair or override of its own (an included model counts only once chosen); `no-bots`, disabled with “Add a bot to keep talking” in a group thread left without bots, and focused once one is added; `ready`; and `running`, where Send becomes Stop for both streamed and resumed turns. Enter sends and Shift+Enter breaks the line. Send and Stop are one button whose icons morph (the icon morph below), so it reads as the same control changing what it does. The reply streams into one received bubble. A turn that didn't complete puts a caption under it: “Stopped”, “The model stopped answering”, or “Not sent” when it never started. A turn its connection interrupts keeps its reply so far, with the interruption card under it. The composer stays `ready` while a connection is limited, and what the owner sends meanwhile are sent bubbles with “Queued” in caption under them (`QueuedBubble`), which turn into ordinary exchanges as the queue runs.
  - **Steering** (`onSteer` on `WorkspaceView`; every state at `/design/desk`, `steer`, `steered`, `stopped` and `too-long`; #110 on sample data, wired by #112): where a conversation can be steered, a running turn still takes messages. While the field is empty the round button is Stop; once it has text it is Send, through the same icon morph. Enter queues the message behind the turn as a `QueuedBubble`, whose caption row adds a ghost **Steer now** while the turn runs; ⌘/Ctrl+Enter steers straight away. A steered message leaves the queue and sits in the reply where the bot read it, as its own sent bubble (`SteeredBubble`) with “Steered · {bot} read it mid-reply” in caption, so the reply reads in two halves around it. Nothing sends by itself after Stop: the messages still queued go back into the field, one per line in the order they were queued (a steered one whose read Stop settles late takes its own place), and `UnsentNotice` floats in the dock above it, “{bot} stopped before reading these, so they’re back in your message.”, with a ghost round dismiss. The bot keeps them too, so a reload puts them back, until the owner sends from that bot's field or discards them: dismissing the notice, or emptying the field, discards them on the bot as well. If the bot doesn't hear the discard, emptied text comes back after anything typed since (a refused send as it was sent, ahead of it), with the notice, and a dismissed notice comes back over the text the field still holds, so either can be tried again. Once they are sent or discarded on any page, every open page for that bot takes them out of its field while the field still holds exactly the text it was given back; text the owner changed stays. The notice shows only in that bot's conversation, never in a group thread; each bot with messages back keeps its own until it is dismissed there. A send that carried messages Stop gave back, if the bot refuses it, goes back into that bot's field as it was sent, ahead of anything typed since, even when the owner has opened another conversation meanwhile, and the bot keeps those messages; it leaves no “Not sent” bubble, so the text shows once. The field takes at most 32,000 characters, 8,000 in a group thread (`maxLength` on `Composer`): typing stops there, and text given back that runs past it stays in the field, unsent: sending it shakes the composer, turns its edge `destructive`, and puts “Use 32,000 characters or fewer. This has {n}.” in destructive caption just above it, an alert tied to the field with `aria-describedby`, until the owner edits it. Never the browser's own bubble.
  - **Bot panel:** the panel that opens from the bot's face, docked from 1024px in a resizable split (384px by default, 300px to 55%; drag the handle or use arrow keys). The handle is a hairline with a 12px hit area and a 4px grip pill that grows and brightens on hover and while dragging, and a bottom drawer below that. `?panel=computer` holds it open across a refresh, set with `replace`. Its top row holds the computer's status badge (a muted dot when stopped, the signal ping when running) with the power switch 8px after it (`ComputerPowerControl`, below) and, at the end, a ghost brain that opens the bot's memory and a ghost gear that opens its settings, 4px apart. There is no "Computer" heading or bot name: the conversation already names the bot and the screen explains itself; the panel keeps the accessible name "Computer". Then the screen in a lit bezel over a sunken dotted display, and its controls as a three-column grid of tiles. `onOpenFiles` enables the Files tile; `panelView` takes the whole panel's place and scrolls itself, as the published files do.
  - **States:** opening shows a skeleton in the final shape until the workspace and the newest page of the conversation have both loaded, so the first paint is the conversation and never the greeting it replaces. A failed open, including a conversation that fails to load, replaces the page with a message and a Try again button that retries in place. The composer follows model access (`no-model` or `ready`), and the Terminal and Changes tiles stay disabled.
  - **History** (`ConversationHistory` in `apps/app/src/components/conversation-history.tsx`, every state at `/design/conversation`; wired by #70): each bot has one lifetime conversation, shown as one unbroken thread. A fresh conversation with Ditto shows Ditto's greetings (a specialist has none yet: `greeting={false}`); once the owner has sent something, the greetings stay at the very start of the history and are never shown again on arrival, so opening the page never starts a model call. The page opens on the newest exchanges. Scrolling to the top (by wheel, touch or keys, never the scroller settling after mount) loads the page before; while it loads, bubble-shaped skeletons sit above the oldest exchange, and the reader stays where they were. The first exchange of each day carries a centred caption with the day and time (“Yesterday, 11:20 AM”), never a hairline. Each exchange is one scroller item, with the day caption and placeholder inside it, so loading above never removes the item the scroller holds the reader to. An exchange's `after` holds what follows the owner's message inside that item: on the home page, the reply as it streams with its "Stopped" caption, the interruption card, and each site request card at the point in the reply where the bot asked. Queued messages follow the last exchange in their existing bubbles.
  - **Find** (`ConversationFind` in `apps/app/src/components/conversation-find.tsx`, states `find…` at `/design/conversation`): a ghost search icon at the conversation's top end (tooltip “Find ⌘K”) opens a find bar, like find in page. It floats under the header as a pill on `popover` and rises in with `message-in`. It searches the bot's original messages and its memory at once. Matching exchanges are stops, newest first, counted “2 of 4” in tabular figures; Enter or ↑ goes older, Shift+Enter or ↓ newer. Each stop loads earlier history if needed, scrolls to rest just under the bar and rings the exchange (a 2px `ring`-coloured outline that fades out over a second). Memory matches sit behind a secondary “N in memory” chip that opens a card below the bar: whose memory (“Ditto’s memory” or “Shared profile”), where it came from (“from your message to Writer, Today, 9:14 AM”, “read on posthog.com/pricing, unverified”, “in an email from billing@acme.example, unverified” or “from Researcher, unverified”) and, for a fact from a message, a Show the message button that jumps to it. The bar is a size container: under 28rem the count reads “2/4” and the chip shows only its number (screen readers still hear “2 of 4” and “1 in memory”), so the field keeps room to type, and a memory match's button drops under its text. The memory card stops at half the screen's height and scrolls. The matched words are one weight step up in `foreground`, never coloured. The bar says “No matches”, “Not in messages” when only memory matched, or “Find didn’t finish” in `destructive` with Try again. A failed find drops the step arrows, and under 28rem it reads “Didn’t finish”. Esc or the close button returns the reader to where they were and focus to the icon. ⌘K while the bar is open only refocuses the field, and it does nothing while a sheet or dialog is open. The workspace takes the bar through `WorkspaceView`'s `overlay`, which renders inside the conversation's scroller. Memory matches come from `GET …/bots/<botId>/memory/search?q=` (#75): the facts in use and the bot's memory files (longer notes outside the memory sheet, found only by search), each with its source; a file's match quotes the text around the query. On the home page the icon appears once the conversation has a message. The bar searches a quarter second after typing stops; matches are case-insensitive and exact as typed, so a task ID or a URL finds itself, and quote marks around the whole query are ignored. A stop older than the loaded history loads every page down to it in one read, then scrolls to it. The chip counts the bot's own matches (`GET …/memory/search?q=`, facts and memory files) and the shared profile's facts that hold the query, the bot's first (#81); a failed memory read only leaves those matches out. Show the message on a shared fact the owner gave another bot opens that bot's conversation at the exchange.
  - **Browser disconnect** (`ReplyConnection`): when the page loses a streaming reply, the reply freezes where it was and a caption under it says “Reconnecting. Ditto is still writing.” with `LinearDots`. Stop stays. If it stays down, the caption becomes “You’re offline. Ditto keeps writing, and the rest appears when you’re back.” with a Try now link. Back online, everything written meanwhile lands at once and the stream carries on, with no second turn. The caption is a polite live region. Only a running reply carries it. In the live home it shows from the first drop, turns to offline after about six seconds down, even while a join hangs, and the page keeps trying meanwhile, dropping a join that hasn't answered in ten seconds; Try now, or the browser coming back online, tries at once. Every open page follows the same conversation, so a second device streams the reply and can Stop it. Provider interruptions, queued messages and “Stopped” keep their own treatments beside it.
  - The page `h1` (“Welcome back, {display name}”, or “Welcome back”) is for screen readers; the bot's face and name lead visually.

- Email sign-in shows the same code screen for every submitted address. The description says a code is on its way only if the address has email sign-in, and when it expires. Every way out of the step sits under the code form: the resend line, then “Use a different email” and “Don’t have an account? Sign up” on one wrapping row. Other code steps say “Enter the code we sent to …” and keep the change-address action in the same row. The resend countdown starts when the request is accepted. An unusable code shows “That code didn’t work. Check it or request a new one.” While a new code is being sent, the code row, the submit button and “Send a new code” are disabled; the row clears when the new code is issued, and focus returns to it.

## Elevation & Depth

Depth comes from surface lightness and hairlines, not shadows.

- Cards nest: a shell one step lighter than the page with a `border` edge, holding panels one more step lighter with a `panel-border` edge. The gap between panels and the shell's inset are both 6px, so the shell reads as a frame.
- Floating surfaces (menus, select popups) use the popover color, the same ring, and a medium shadow.
- Dialogs sit over a dimmed backdrop.
- **Screen inset (`--screen-inset`):** an inner 12px shadow from the top edge that sinks the computer's display into its bezel in the bot panel. Black at 35% dark, 12% light.
- **Scrollbars:** one look everywhere, set for the whole app in `styles.css`: a 4px `muted-foreground` pill at 25% (45% under the pointer) in a 10px gutter, with no track and no arrows. Touch screens keep their own. Base UI scroll areas draw the same pill at 25%. Don’t style a scroller by itself.
- Never more than two floating layers at once. A third layer means a dialog.

## Shapes

- Buttons use 10px (`rounded-lg`), icon buttons too. Badges and switches are pills, and so is the conversation's floating chrome: the bot's name pill, the composer (24px) and its round attach and send buttons. A published file's chip is a pill too, and so is its round download icon, so the two stay concentric.
- Base radius 10px. Inputs, selects, tabs, and menus use 10px (`rounded-lg`).
- Card panels use 10px. The card shell uses 16px: the panel radius plus the shell's 6px inset, so the corners stay concentric.
- **Hoodie portraits** (`hoodie.tsx`) use the same dark visor, ivory rim and diagonal eyes. The 48px pixel art scales to 96px in the header, 40px in the sidebar and 28px beside group messages. Keep the full silhouette on transparent corners. Each column of `apps/app/src/components/hoodies.png` holds a body followed by its nine eye shapes in `MOODS` order. The column order follows `HOODIES`.
- **Default looks.** Ditto wears Cobalt, Writer wears Luna, Researcher wears Clover and Analyst wears Courier. Other names matching a look get that look. The remaining names seed a stable choice from the specialist looks. The seed uses the workspace’s name comparison (trimmed and lowercased). Every instance, including a task notice or group tile, uses the same bot’s choice.
- Dialogs use 14px (`rounded-xl`).
- Tooltips and sidebar items use 8px. Checkboxes use 4px.
- Badges and switches are fully rounded.
- Nested surfaces: outer radius = inner radius + padding. A marketplace row is 22px (`rounded-3xl`) around a 14px logo tile inset by 8px; an app chip is 14px around an 8px tile inset by 6px.

Icons come from HugeIcons (`@hugeicons/react` with `@hugeicons/core-free-icons`), stroke style, 16px in controls and navigation and 14px in dense rows. Icons take the color of their text; decorative icons beside a label stay muted.

Provider logos (GitHub, Google, OpenCode) are not in HugeIcons. `BrandIcon` (`apps/app/src/components/brand-icons.tsx`) draws them from Simple Icons paths: single color, `fill: currentColor`, so they follow the same color and size rules as HugeIcons. Never use multicolor brand marks for these. The one place for full color is an app a bot can use: `AppTile` (below) shows its own logo, because the owner finds an app in a list of hundreds by its color. Simple Icons removed OpenAI's mark at OpenAI's request, so the ChatGPT plan uses HugeIcons' `ChatGptIcon`; the included model uses `SparklesIcon`.

## Motion

Short, ease-out, and only on the properties that change.

- **Easing:** `ease-out`, `cubic-bezier(0, 0, 0.2, 1)`, for everything that responds to the user. Nothing eases in.
- **Durations:** 150ms for color changes, 200ms for hover and press, 300ms for something entering the page. Menus, selects, and tooltips open in 100ms, since they answer a click directly.
- **Press:** buttons scale to 0.97 on `:active` (not on menu triggers or disabled buttons). `will-change: transform` is set in advance so the press doesn't repaint.
- **Name the properties.** Transition `scale, color, background-color, box-shadow`, never `all`, so layout changes never animate by accident.
- **Hover on layered buttons** is a `filter: brightness()` step (darker on the white CTA, lighter on dark fills) inside the same 200ms transition, since a gradient fill can't interpolate.
- **Icon morph (copy → check):** both icons stay mounted in one grid cell. The outgoing one shrinks to `scale(0.25)`, blurs 4px, and fades; the incoming one does the reverse, over 300ms on `cubic-bezier(0.23, 1, 0.32, 1)`. Reduced motion keeps only the fade. A label beside it morphs letter by letter with torph (`TextMorph`, same duration and curve).
- **Character motion.** The sign-in, sign-up and design screens use the interactive Cobalt brand mark. In the workspace every bot wears a Hoodie. In the workspace, only the individual conversation header is interactive. The sidebar, thread tiles, messages, settings, task notices and other small portraits show the same mood at rest (`still`) without a click target or motion loop.
  - **One loop, not CSS transitions.** A single `requestAnimationFrame` loop (`createDitto` in `apps/app/src/components/ditto-mark.tsx`) writes SVG `transform` attributes through refs. The step caps at 64ms, and an `IntersectionObserver` stops the loop offscreen.
  - **Only the eyes follow the pointer.** They snap to the gaze in about 60ms on an exponential ease that never overshoots. The body never leans, turns or shifts toward it: the owner asked for eyes only, and rotating pixel art tears it.
  - **Eyes sit on a sphere.** Gaze becomes a yaw and pitch, and the eyes narrow as they turn toward an edge. They never slide flat, and they are clipped to the screen.
  - **Never still.** The body breathes: it rises 2% from its bottom edge on a 3.4s cycle, upward only, with its shoulders planted under the name pill. Blinks are a quiet background detail, never a show: each one shuts in 90ms, stays shut for 50ms and opens over 140ms (280ms in all). The first comes 1.5–3s after load, the rest 3.5–7s apart, and 12% are doubles. After 2.5s without the pointer, the eyes glance to a new spot every 1.5–4s, and 30% of big glances bring a blink. Touch pointers are not followed.
  - **Press is physical.** A primary pointer down squashes the body to 0.92 from its bottom edge. Release stretches it and hops it about 5px on a bouncy spring (stiffness 300, damping 16).
  - **Moods change behind a blink.** Clicking the character cycles through neutral, happy, love, surprised, wink, angry, sad, dizzy and sleepy. The brand mark and Ditto share the browser’s existing mood. Specialists remember their own moods in this browser per workspace. Changing the Hoodie keeps the mood.
  - **Keep these choices.** They were tuned by hand. Change the mark's motion model or its numbers only when the user asks. Never go back to eyes sliding flat on one spring, a crossfade between moods, a body that follows the pointer, a body that never breathes, or blinks that are fast and frequent: the user rejected each one as unnatural or too aggressive. When adding a mood to `MOODS`, include the matching row in the portrait sheet and update its height.
  - **Accessible and reduced.** The mark is a real `<button>` whose label names the current mood. Under reduced motion the loop never starts: the mark holds its resting pose and a click swaps the mood instantly.
- **Easing tokens:** `ease-out-strong` is `cubic-bezier(0.23, 1, 0.32, 1)` for things entering or opening; `ease-drawer` is `cubic-bezier(0.32, 0.72, 0, 1)` for sheets and panels.
- **Sidebar:** expanding and peeking take 260ms and collapsing 180ms, both on `ease-out-strong`, never shadcn's linear 200ms. Menu buttons resize their padding on the same timing, so labels and the frame move together. Reduced motion drops the transition.
- **Conversation:** a message enters with a fade, an 8px rise, a 0.98 scale and a 4px blur, over 400ms on `cubic-bezier(0.23, 1, 0.32, 1)`, from its speaker's corner (`message-in`, delay through `--enter-delay`). A group arrives on uneven, tightening gaps (0, 70, 130, 180ms), never a fixed step. The docked panel slides 12px in from its edge (`panel-in`, 300ms, drawer curve). Reduced motion keeps everything in place.
- **Progressive blur** (`progressive-blur.tsx`): content passing under floating chrome blurs harder toward the edge, in three layers at 1px, 4px and 12px, each masked to one band of the gradient, with a tint to `background` on top. Use it under floating headers and composers, never as decoration. Every layer is a `backdrop-filter` that repaints whenever something moves near it, so keep it to three layers. A scroller under it uses Base UI's `ScrollArea` with an overlay scrollbar stacked above the blur (`z-20`): a 4px `muted-foreground/25` thumb that fades in on hover or scroll.
- **Message scroller** (`message-scroller.tsx`): shadcn's Message Scroller on Ditto's tokens, holding Kobra's `Conversation`. Each turn is a `MessageScrollerItem` around its own `Conversation`; the owner's turns are `scrollAnchor`, so a sent turn rises to the content's top padding (under the header) with no peek of the turn before, and a spacer holds the rest of the view clear for the reply. `autoScroll` follows a reply that outgrows the view until the owner scrolls away; `MessageScrollerButton` then appears above the composer.
- **Validation:** forms validate in the page (`noValidate`, TanStack Form), never with browser bubbles. Messages appear after the first submit and then update as the user types. A failed submit shakes each invalid field once (6px, decaying, 320ms on `cubic-bezier(0.23, 1, 0.32, 1)`), turns its edge red, and focuses the first one. Reduced motion drops the shake and keeps the rest.
- **Reduced motion:** looping animations, such as the running-state ping, stop under `prefers-reduced-motion`. A press scale is under 3% and stays.

## Components

All components live in `apps/app/src/components/ui/` and are generated by the shadcn CLI (`components.json`: style `base-nova`, icon library `hugeicons`, aliases `#/…`). Add new ones with `npx shadcn@latest add <name>` from `apps/app`. If the CLI asks to overwrite an existing file, say no, because some files carry the local edits listed below.

- **Button:** layered, after physical buttons. Four layers: a fill lit from the top (vertical gradient), a 1px edge (the button's own border), a 1px inner highlight along the top edge, and a soft drop shadow. `default` is the white CTA (`layer-primary`: white to #d4d4d5 with a #868687 edge and a 1px inner shade along the bottom, since a highlight can't show on white; near-black #525254 to #161617 in light mode), `secondary` is a raised neutral (`layer-raised`), `outline` is a flat card-colored button with an alpha edge, `destructive` is a red tint with a red edge, plus `ghost` and `link`. Sizes `xs` 24px, `sm` 28px, `default` 32px, `lg` 36px, plus square `icon` sizes. Mark an icon's position with `data-icon="inline-start"` or `"inline-end"`. Pressing scales to 0.97. Every button has `cursor: pointer` from its base class, so components built on `Button` or `buttonVariants` get it automatically; disabled and loading buttons ignore the pointer.
  - `loading`: the content goes transparent but stays laid out, so the width holds, and a loading.dev `Ring` (16px, `currentColor`) is centered over it. The button gets `aria-busy` and ignores clicks; its label stays the accessible name.
- **CopyButton** (`copy-button.tsx`): copies `value`, morphs the copy icon into a check, and resets after 1.6s. Icon-only by default (`aria-label` "Copy"/"Copied"); pass `label` for a text button whose label morphs to "Copied" with torph. A polite live region announces "Copied to clipboard". If the clipboard write fails, nothing changes.
- **Loaders:** from loading.dev (`loading-dev`). Every loader takes `size`, `color`, and `duration`, and respects reduced motion. Use `color="currentColor"` so it follows the text. `Ring` is the default in buttons; `LinearDots` suits inline text; `Blocks` and `Pulse` suit empty panels.
- **Input, Textarea, Select:** 32px tall, sunken `field` fill with a quiet alpha edge and an inner top shadow (`field` utility), blue edge and soft ring on focus, destructive edge on `aria-invalid`.
- **Checkbox and Switch:** filled with `primary` when checked.
- **Card:** a shell (`Card`) holding panels. `CardPanel` is the inner surface; put `CardHeader`, `CardTitle`, `CardDescription`, `CardAction`, and `CardContent` inside it. `CardFooter` is its own panel with centered actions. Panels stack in a column by default; wrap them in a grid for side-by-side panels, or use one panel per row for lists. `size="sm"` tightens panel padding from 16px to 12px.

  ```tsx
  <Card>
    <CardPanel>
      <CardHeader>
        <CardTitle>ditto/web</CardTitle>
        <CardDescription>2 agents running on main</CardDescription>
      </CardHeader>
      <CardContent>…</CardContent>
    </CardPanel>
    <CardFooter>
      <Button variant="outline" size="sm">
        Stop agents
      </Button>
    </CardFooter>
  </Card>
  ```

- **InputOTP** (`input-otp.tsx`): one-time codes, adapted from Kobra's input-otp onto these tokens. Six sunken `field` slots, 48px tall, digits in JetBrains Mono. One 2px ring in `ring` blue slides between slots as focus moves, and turns `destructive` on `aria-invalid`. Digits flip in, a paste leaves a fading trail across the slots it filled, a full code dims in a wave while it's checked, and `success` sweeps the row in `success` and hops each digit. The form submits when the last digit lands; a rejected code shakes the row and clears it. Built on `input-otp` and `motion`; keyframes live in `styles.css` (`otp-*`). Reduced motion keeps the colors and drops the motion.
- **Toast** (`toast.tsx`): the result of an action or a redirect, reported at the bottom-end corner (bottom right, mirrored in RTL). Adapted from Kobra's toast onto these tokens. `/design` shows every state.

  - **Anatomy:** an optional mark, a one-line message, an optional description and an optional action. With only a message it's a slim 36px bar whose message truncates; a description morphs it into a card 340px wide (never wider than the viewport minus 32px) whose message wraps and turns medium weight. The surface is the floating one: `popover`, a 1px `foreground/10` ring, `shadow-md`, 14px radius (`rounded-xl`, like dialogs). An action is an `xs` primary button: at the end of the line on a bar, and on its own row under the description on a card, lined up with the text. The toast floats above the page as its own layer, so its one action may be primary even when the page has its own.
  - **States:**

    | `state`   | Mark                       | Role     | Lifetime                    | Use for                                       |
    | --------- | -------------------------- | -------- | --------------------------- | --------------------------------------------- |
    | none      | none                       | `status` | 2.4s                        | Quiet confirmations: "Branch name copied"     |
    | `success` | green check (`success`)    | `status` | 2.4s, 5s with a description | Finished actions: "Preview deployed"          |
    | `error`   | alert icon (`destructive`) | `alert`  | 5s with a description       | Failures nothing else on screen shows         |
    | `info`    | info icon (muted)          | `status` | 5s with a description       | Neutral news, such as where a redirect landed |
    | `pending` | loading.dev `Ring` (muted) | `status` | until resolved              | Work the user waits on                        |

    Any toast with an action stays 6s. All timers pause while the stack is hovered, focused or held, and while the tab is hidden.

  - **Behaviour:** new toasts enter at the front and older ones pile behind it, peeking 10px, shrinking 3% and fading per step, three deep. Pointing at, focusing or pressing the stack fans it into a column with 8px gaps. Drag a toast more than 44px, or flick it, to dismiss it. Changed text fades in from a 4px blur, letter by letter for messages and word by word for descriptions (joined scripts such as Arabic always go by word). The mark swaps with the icon morph (scale 0.25, 4px blur). Size changes use a 300ms spring with no bounce; exits take 200ms. Reduced motion keeps every toast and drops the motion.
  - **API:** `<Toasts />` is mounted once in `__root.tsx`. Call `toast("Message")` or `toast({ id?, message, description?, state?, action?: { label, run }, lifetime? })` from anywhere, including before `<Toasts />` mounts (early calls are queued). Reusing an `id` updates that toast in place, which is how `pending` resolves into `success` or `error`, and how one message replaces its earlier copy instead of stacking. An action dismisses its toast after running, unless the action itself toasts with the same id.
  - **Use it well:** one toast per outcome; reuse the id rather than stacking duplicates. Keep the message to a few words that name the result ("Google is linked"), and put the reason or next step in the description. Give an error a way forward, in the description or as an action such as Retry. Use at most one action, and keep anything critical somewhere else too, since the toast leaves on its own. A toast fired from a URL param (`?notice=`, `?outcome=`) shows once, then the param leaves the URL so a refresh won't repeat it.
  - **Don't** use a toast for validation, for an error the user must fix in place, or for something they need to read later. Those stay on the page beside what they're about.

- **Conversation** (`conversation.tsx`): adapted from Kobra's conversation onto these tokens. `Conversation` stacks one speaker’s messages 4px apart and leaves 16px where the speaker changes; `ConversationBubble` takes `variant="received"` (a bot, at the start) or `"sent"` (the owner, at the end); `ConversationContent` is the 18px-radius bubble (`rounded-2xl`, 16px by 10px padding). The corner nearest the speaker tucks to 8px, and so does the one a following message from the same speaker meets. Kobra's `tinted` variant (raw OKLCH), reactions and tap-to-reveal timestamps are left out.
- **Drawer** (`drawer.tsx`): Base UI's drawer as a bottom sheet on `popover`, 14px top corners, a grab handle, swipe to dismiss on the drawer curve. It bleeds 3rem below the screen so an overshooting swipe never shows a gap.
  - **Floating sheet** (`side="end"` with `swipeDirection="right"` on the root): a sheet from the inline end that floats 8px off the screen's edges with 14px corners, like the inset main panel, and never moves the page. It settles in like a message (`sheet-motion`: a fade, a 2rem slide from its edge, a 0.98 scale and a 4px blur over 420ms on `ease-out-strong`) and leaves the same way in 220ms. A swipe instead carries it off the edge at the speed of the flick (`data-swipe-dismiss`). The page dims behind it (black at 40%, 55% dark) so attention moves to it. No backdrop blur: a `backdrop-filter` over the Ditto mark's SVG layers mis-composites in Chrome. 26rem wide at most. Use it for settings that will grow; on phones the same content goes in the bottom drawer.
- **RadioGroup** (`radio-group.tsx`): shadcn's on Base UI's radio, drawn like the checkbox: an `input` edge, filled with `primary` when checked. Give each option its label and a caption line, and let the whole row take the hit area, filled with `muted` when checked.
- **Resizable** (`resizable.tsx`): shadcn's, on `react-resizable-panels`. Sizes in pixels are numbers; percentages are strings.
- **Bot screens** (`BotScreens`, `ScreenTaken`, `ScreenWait`, `ScreenWaitEnded`, `ScreenFrame` and `ScreenCaption` in `apps/app/src/components/bot-screen.tsx`, every state at `/design/screens`; #128 on sample data, wired by `LiveScreen` in `live-screen.tsx`, #131): whose screen the bot panel shows. In a bot's conversation, its own screen; in a group thread, the one the owner picks, at first the first bot on a screen, else the first waiting; with nobody on a screen or waiting, the shared browser. The view stays with its bot while that bot is on a screen or waiting. A notice on the display is also said by one `role="status"` region that is always there, since a screen reader can miss one that arrives with its words.
  - **Dock:** built into the bezel under the display, 46px, and there only once two or more bots are on a screen or waiting. It lists those bots and nobody else, so it stays short however big the team is. First the bots on a screen, in screen order, then a hairline, then the ones waiting, in greyscale. The bot being watched has its name beside its 28px face on a raised pill. The ones waiting sit in a pile, each tile cutting out the one it covers, with “3 waiting” after it; watching one of them, or reaching one by keyboard, spreads the pile out. Past the panel's width the row scrolls sideways under a 24px fade, and follows the bot being watched. It is one tab stop: arrow keys move, Enter or Space switches.
  - **Choreography:** one 420ms spring without bounce moves everything in the dock. The pill travels behind the faces to the new bot, its name fading in 140ms later, and the picture crosses over from the same side (20px, 4px blur, 260ms in over 180ms out), so the display never goes dark between two. The caption stays put. A bot that gets a screen keeps its face: it travels from the pile to the free place and gains its colour over 500ms. Reduced motion keeps the fades and drops the travel and blur.
  - **Screen passes on** (`ScreenTaken`): the display empties to the dotted surface with the new holder's face, “Analyst has this screen now”, “Writer hadn’t used it for 5 minutes.” or, when its turn ended or paused, “Writer gave it back.” (`why`), **Watch Analyst** (`outline`) and **Shared browser** (`ghost`). The view never follows the screen by itself. Pressing a button here moves focus to the watched bot in the dock, or to the display.
  - **Waiting** (`ScreenWait`): the same surface with the holders' faces (two, then “+4”), “Writer is waiting for a screen”, who has them, and “1:20 of 5:00” in tabular figures beside a ring. Without one in time (`ScreenWaitEnded`): “No screen came free in 5 minutes”, “Writer carried on without one.” and **Shared browser**.
- **Model access** (`model-access.tsx`, every state at `/design/models`; the rules it reads live in `lib/model-access.ts`):
  - **State badge:** a connection's state as a `Badge` with a label, so colour never carries it alone. Connected: `success` dot. Refreshing: a 10px `Ring`. Limit reached and Unavailable: muted dot. Reconnect needed: `destructive` badge with the alert icon.
  - **Settings section:** below sign-in methods. The included model is one quiet caption line with a sparkle, absent when the operator hasn't enabled it. The section is a size container, so its rows follow the room they have, not the viewport. The default model sits in its own panel, label beside the pair select from a 28rem section and above it when narrower. Connections are one card, one panel per row like sign-in methods: a 32px tile with the provider mark, name, a caption (the state's detail, or the models), then the state badge and at most one action (Disconnect `outline`, Check again `outline` with loading, Reconnect `primary`). Under a 32rem section the badge and action wrap under the name, lined up with it. A detail listing models names three and counts the rest ("Model A, Model B, Model C and 11 more"). Connect and Reconnect for a ChatGPT plan show the local import instructions. A ChatGPT plan the deployment doesn't offer is a muted row with no action. The last row, “Connect an OpenCode API key”, morphs in place into the key form (password field in mono, model, Connect and Cancel). A key the provider refuses stays in the field, which shakes and takes focus, and the reason replaces the field's note in `destructive` until the key changes. Reconnect on an OpenCode key opens the same form below its row, and the new key replaces the refused one. Disconnect shows only where the caller can disconnect. Disconnecting asks first in a dialog, a drawer on phones, with a `destructive` button.
  - **Pair select** (`PairSelect`): a field-styled trigger showing the pair's mark and “Model · Connection”. It opens a popover with a rail of connection marks on the left and, beside it, a search field, the chosen connection's models (a tick on the current one) and a status line. A connection that can't be used stays on the rail, dimmed with a dot (`destructive` for Reconnect needed) and says why instead of listing models. Search reaches every usable connection at once. The list opens scrolled to the chosen model, a truncated name shows in full on hover, and with no connections at all the popup says so and links to Model access. The popup sits on the trigger's own sunken `field` surface, so it reads as the field opened up, with `muted` rows for the active and chosen items. It enters with the same motion as the sheet, from its trigger (`pop-motion`: fade, 0.96 scale, 4px blur, 240ms on `ease-out-strong`, 150ms out), slower than other menus because it's a weightier choice. Its 14px corners hold 10px rows at a 4px inset, so the radii stay concentric.
  - **Bot settings** (`BotSettings`): the floating sheet on desktop, the bottom drawer on phones. A header with the bot's face (40px mark, name, role) and a close button, then a scrolling body of sections. Above Model, the Hoodie button shows the current look and expands a four-column, three-row radio group inline. The selection has a check and a ring. Tapping a portrait updates that bot everywhere immediately and saves it for this workspace in this browser. Model offers “Use the default” or “Choose for this bot” with a pair select. Each option is one row (radio, label, caption, and an optional control such as the pair select) that takes the pointer and the tap, bleeding 10px past the text on both sides, filled with `muted` when checked. A press on the row's own control stays with that control. Model changes apply from the bot's next turn, so there's no Save. With `onDelete`, a ghost ⋯ (“More for {bot}”) sits before the close button and holds one `destructive` item, “Delete {bot}…”. Ditto has none.
  - **Interruption card** (`InterruptionCard`): a group named by the turn's pair, posted under the reply so far, with the site request's anatomy (head, optional body, actions; wide actions in a row with the primary first, narrow ones stacked full width). The head is the turn's pair with its state badge, the body the state's detail. Limit reached offers “Resume on {pair}” (primary) only when the pair the bot would use now (its override, else the default) differs from the turn's pair, plus Model settings. Resume moves that one turn, with its reply so far, and nothing else; a refused Resume puts the card back with a toast. Unavailable offers Check again; Reconnect needed, Reconnect (primary, to Settings). While the turn waits, the badge follows the connection as it is now. The included model shows the fault reported by the turn. A resumed turn that stops again shows its new interruption. The Resume label truncates inside the card, with the full pair on hover. Settled is a `success` tick and “Carried on with {pair}”, with no Undo, since a resumed turn can't be taken back. A turn that carries on by itself once its connection recovers settles the same way, on its own pair.
- **Site request** (`SiteRequest` in `apps/app/src/components/site-request.tsx`, every state at `/design/site-request`; ADR-0014, wired by #51): posted when the shared computer's filter blocks a page load, at the point in the reply where the bot asked, so whatever it says after the owner answers follows the card. First a received bubble, “I need `host` to finish “{the owner's message}”. Our computer can’t reach it yet.”, the host in mono; then the card under it, a region named “Site request for {host}”, `max-w-md`. The host is always the one the filter blocked, never one the bot named. Every state is a Step (16px padding, 16px between head, body and actions, 12px within a body); the card's height follows the step through `Morph`.
  - **Waiting:** the host in mono with “Waiting for you” and a `signal` dot. Actions: Allow this site (`primary`, named “Allow {host}”), Choose a set (`outline`), and a ghost ⋯ at the row's end holding Paste a list…, Allow all sites…, then Not now after a separator. Wide, the actions sit in one row; on a phone they stack full width, 36px tall, and ⋯ becomes a full-width “More options”.
  - **Choices** open inside the card on a wide screen, under the request's head, with the choice as a 14px semibold title, and in the bottom drawer on a phone, where the drawer's title replaces the head and the card stays on Waiting. Each ends with its primary and a ghost Back. Choose a set: radio rows (the set, its size in tabular caption, View/Hide listing its hosts in 12px mono), the set holding the host picked first, and a `success` tick line saying whether the host is in the set or is added too; “Allow {n} sites”. Paste a list: a mono textarea and Read list, which has the bot's model read the words into exact sites; nothing is allowed until the owner confirms. The reading shows as removable mono chips under “Ditto read this as”, what it couldn't read in `destructive` caption, and the primary becomes “Allow {n} sites”; changing the words asks for a new reading. Allow all sites is the second confirmation: “All bots could reach any site and send files from the shared computer there. This doesn’t connect any of your accounts.”, with a `destructive` Allow all sites.
  - **Answered:** a 32px tile, the title and a caption, and an `outline` Undo. Allowed: a `success` tick, “{host, set name, Your list} allowed”, “{n} sites · Ditto is carrying on”, and chips of up to three allowed hosts (the blocked one ticked) with “+n more”. Every site: a `destructive` alert tile, “Every site allowed”, “All sites allowed · Ditto is carrying on”. Not now: a muted alert tile, “{host} not allowed”, “Not now · the site stays blocked”; the bot's reply under it says whether it carried on without the site or stopped.
  - **Behaviour:** the request is the workspace's, so an answer or Undo on one device updates the card on every open page through the bot's socket. The pressed button shows its loading state and the others disable until the Worker answers; a refused change leaves the card as it was with an error toast. An answer also settles every other waiting card for a site it allows, for every bot. Undo takes back only what that answer added, and every card it settled returns to Waiting.
- **Approval request** (`ApprovalRequest` in `apps/app/src/components/approval-request.tsx`, preview at `/design/approval-request`). Show “I need your OK to run a command for “{task}”.” and the exact shell command in a wrapped mono block, with the bot’s working folder below. The warning reads “This command can affect files shared by all your bots.” Use the site request’s `Step`, `Actions` and `Morph`. Offer **Allow once**, **Always allow** and **Deny** in that order. Keep the command visible after the answer. A success tick marks Allowed once or Always allowed. A muted cross marks Denied, Expired or Withdrawn, which says “You cancelled the task, so it didn’t run”. A command may have run by the time its card settles, so it has no Undo.
- **Delegated tasks** (`TaskNotice` and `TaskPill` in `apps/app/src/components/tasks.tsx`, types and state lines in `lib/tasks.ts`, every state at `/design/tasks`; #106 on sample data). #99 wires the home page for a task being handed over, running and waiting, #100 for a result that came back and a turn that ended without one, #101 for a result being checked, returned and verified, #102 for a task that went quiet and a result nobody checked, #103 for the uncertain action, and #104 for cancelling:
  - **Notice:** each change worth telling arrives in the thread when it happens, as its own notification from the specialist, never as one of Ditto's bubbles. A `card` surface with a hairline and 14px corners, the specialist's 36px face, then its name, the time and a mark, then one sentence naming the task: “Took on”, “Sent Ditto a result for … Not checked yet.” (“Ditto is checking it.” once it is), “Got more to do on” with the missing requirement, “Finished … Checked by Ditto.”, “Went quiet on” (tried again, the hand-over sends a new “Took on”), “Couldn’t finish” with what the owner can do, a result Ditto never got to checking (the result's notice once more, with “Ask Ditto to check it again.”), “Needs your answer on” with an Answer button, which gives way to what the owner decided once it is settled, “Needs your OK for” (answered on the approval request, which sits right under the notice in Ditto's conversation and in the specialist's own, with one decision shown in both), “Stopped, because you cancelled”. A notice keeps what was true when it arrived; the next change sends another. The hand-over is one notice, which settles from “Is being handed” to “Took on”, and starting work sends none. A subtask sends none either, except for an approval or an uncertain action; the pill lists it inside its task. Only a checked result says it finished and wears the `success` tick. A result's notice carries the files published for the task as it arrived, as the usual chips, which stay after a cancellation; the one that says it finished carries the verified files. A result that code finds incomplete goes back before Ditto replies, so its two notices follow each other. Ditto's reply to a result follows its notice with no bubble in between: the specialist's own words stay in its conversation.
  - **Pill:** the tasks still open, in a capsule just above the composer (`WorkspaceView`'s `dock`, which rises with the draft), 38px tall and 46px on phones. Round faces, 7px in from the edge so their curve follows the capsule's, then one line: the one task's state, “2 tasks in progress”, or who needs the owner, with a `signal` dot. It shows only in Ditto's conversation, and a subtask that needs the owner speaks for its task. A specialist that can't reach a site reads “needs your OK” too, and the panel says whose conversation to answer in. It goes once nothing is open; a failure leaves it after the owner has looked, and one from before the page opened lives only in the conversation. The list inside follows the same rule. A task cancelled from it stays in the open panel, with what it left behind, until the pill is opened again.
  - **The brief:** in the specialist's own conversation, the task opens its exchange as a received bubble under a “Task from Ditto” caption, never as one of the owner's. A result of work the specialist handed on opens one the same way, under “Result from Checker”, or “Update from Checker” when that work stalled.
  - **Opening it:** on desktop the pill itself unrolls into a 384px panel. Its own row stays still as the base, the frame grows up and out on a 420ms spring with no bounce, and the content follows 70ms behind. Closing, the content fades first (110ms) and the frame folds over it in 300ms. Escape, the row or a press outside closes it. On phones the pill gives way to the bottom drawer. Each view scrolls itself, on an overlay scrollbar, so a view sliding past never shows one.
  - **Inside:** one level at a time, sliding 16px from the end going in and from the start coming back: the list (face, title, who is doing what, a mark), a task (note, subtasks, files, Cancel task, which an ended task doesn't offer), then cancelling it. A lone task, or the only one needing the owner, opens straight to its details. Focus moves to each new view's start.
  - **Uncertain action:** what may already have happened, the exact command in a mono block, the risk of doing it twice in medium weight, then **Try once more** (`secondary`) and **Don’t try again** (`outline`). Neither is `primary`, since neither is the safe default, and there is no standing rule. The notice's Answer button opens it from the thread and goes once it is settled, leaving the decision in its place; trying once more sends a notice of its own once the command is sent again. It expires only when its task ends unanswered. Answered or expired, the command stays and a line says what was decided and that the first attempt may still have gone through. Outside a task there is no pill or notice: the same content sits in a card (`UncertainCard`) in the bot's own conversation, at the point in the reply where the command was sent, also for its turn on a group thread's message. That one never expires.
  - **Cancel task:** a quiet `outline` button with a cross. It asks first, naming the subtasks that stop with it, that published files stay and that nothing already sent is undone: **Cancel task** (`destructive`) and **Keep going**. While a decision is being sent, that task takes no other, even if the panel is closed and opened again. Cancelling never stops Ditto's reply; that is the composer's Stop. Afterwards “Already happened” and “Couldn’t confirm” are listed apart, in the panel and on the notice, each command with its time. A command the cancellation cut short is under “Couldn’t confirm”, as “started at 2:14 PM and stopped before it finished”. The notice also carries every file published in the task, its subtasks' included. A refused decision leaves the task as it was, with an error toast.
- **Desk** (`Desk` in `apps/app/src/components/desk.tsx`, every state at `/design/desk`; #110 on sample data, wired by #113): the owner's inbox for every request from every bot that waits on them, shown in the main pane in place of the conversation.
  - **Row:** a face-sized row under Ditto in the sidebar: a 40px `muted` tile with the inbox icon, “Desk” and “{n} requests waiting” (or “Nothing waiting”), and the count as a neutral pill at the row's end, `foreground` with `background` text at 12px (tabular), so blue stays for focus, links and running state. Collapsed, the count moves onto the tile's corner, ringed in `sidebar`. On a phone the count also rides on the sidebar trigger, ringed in `background`, and the trigger's name says it. Opening the Desk closes the phone's sheet; choosing a bot leaves it.
  - **Page:** `max-w-2xl`, the title “Desk” and one line, “{n} requests from your bots are waiting for you. Nothing runs until you answer.”, then a section per bot in the order of its longest wait: its 32px face, its name with its waiting count, and “Open {bot}’s conversation” in `link` at the end. Under a hairline at the section's start edge, each request oldest first: “For “{task}”” and “Waiting 12 min” (tabular) in caption, then the request's own card from its conversation (`ApprovalRequest`, `SiteRequest` with `bare`, or the uncertain action in a card), with every answer it offers there. Two requests from one bot are told apart by their task. Requests answered before the page opened list apart under “Answered”: a tick or a cross, “{bot} · {answer} for “{task}””, “Answered in Writer’s conversation · 2:14 PM” (or “on the Desk”), and the conversation's link.
  - **Answered elsewhere:** a request answered while the page is open stays where it was, so nothing moves under the pointer: its card settles as it does in the conversation, and its caption says where the answer came from, “Answered in Writer’s conversation · 2:31 PM”, or “Answered in Settings · 2:31 PM”. A site request settled by an answer to another bot's names the conversation the owner answered in. When another answer reached the Workspace before the owner's press, the card settles on the answer that counted and a toast says so: “Already answered”, “Denied in Writer’s conversation came first, so your “Allowed once” didn’t count.”
  - Each card keeps its own `primary` (Allow once, Allow this site), so a busy Desk shows several; the cards stay identical to the conversation's on purpose.
  - **Live:** the row's count and the page follow the Workspace's own feed of every bot's requests (approvals, site requests and uncertain actions), not one bot's socket, so they change on every open page without a reload. The page keeps one record of each request, so its Desk entry and its conversation's card always show the same state. An uncertain action sits under the bot that sent it; in a task, its card in a conversation is in Ditto's task pill, so a specialist's uncertain action carries its own “Open Ditto’s conversation” link under its card, and its “Answered in …” caption, lost-race toast and Answered link name Ditto’s conversation. Answered labels: “{host} allowed”, “All sites allowed” or “Not now” for a site; “One more try”, “Not tried again” or “Expired” for an uncertain action.
- **App tile** (`AppTile` in `apps/app/src/components/app-tile.tsx`): an app’s logo in full color, always on a white tile in both modes, because many logos are drawn dark for white, with a black 10% inset outline so the tile keeps its edge in light mode. Sizes and radii: 20 (6px), 24 (8px), 32 (10px), 48 (14px). A logo that won’t load becomes the app’s first letter. The tile is decorative; the app’s name is always beside it.
- **Apps** (`AppsPage` in `apps/app/src/components/apps.tsx`, types in `lib/apps.ts`, every state at `/design/apps`; #145 on sample data, wired by #97’s later tickets): the marketplace, in the main pane like the Desk.
  - **Row:** a face row under the timeline’s: “Apps” and “What your bots can use”, or what is wrong in `destructive`, “Gmail: sign in again”.
  - **Page:** `max-w-5xl`, the title and one line, then the kinds as a row of buttons (it scrolls sideways on a phone) with the search at its end. Connected comes first, then each kind with four apps and “See all {n}”. A row is the 48px tile, the name, one line (the account once connected, or “2 accounts”), and “Connected” with a `success` tick, “Sign in again” in `destructive`, or “Not set up”. Two columns once the pane is wide enough.
  - **Without a list:** skeleton rows while loading; “The list of apps didn’t load” with Try again, while connected apps stay; “Apps aren’t set up here” when the operator has no key.
  - **Before connecting:** a `TaskSheet`, the path the access takes in three stops on a dashed line: the app and what it gives access to (for GitHub, every repository the owner can access), Composio, which stores it, handles the data and may keep copies, then the bots, off until switched on. The primary is “Continue to {app}”. The sheet opens again after a connection that failed or took too long, with the reason in `destructive`; one the owner cancelled says so in muted text.
  - **A connected app** opens its own sheet: each account on `muted` with the bots it is on for, Disconnect, and Reconnect when it expired. “2 actions always allowed” unfolds the saved rules, each with “Ask again”. **Done** has the focus on opening, never Disconnect. Bots are switched on only in their own settings, and the sheet says so.
  - **Disconnecting** asks in the same sheet, naming the bots that lose it, with **Keep it** focused. If the app couldn’t be asked to withdraw the access, the sheet says the bots have lost it anyway and links to the app’s own access page.
- **A bot’s apps** (`BotApps` in `apps/app/src/components/bot-apps.tsx`): a folded section at the end of the bot’s settings, the only place to switch an app on. Folded, it lists what is on and the logos. Open, a switch per account, with the account or what is wrong with it. An app with repositories adds a link, “Choose repositories” or “2 repositories, 1 no longer available”, to a searchable checklist, the chosen ones first as they were on opening. A repository that is gone sits on top with Remove.
- **App chip** (`AppUseChip` in `apps/app/src/components/app-use.tsx`): which app a bot used, above its reply. 36px tall, `foreground` at 7%, the 24px tile and a sentence: “Reading GitHub”, “Read GitHub”, “Changed GitHub”, “Gmail didn’t answer”, or “GitHub from 9:12 AM” when the bot looked again at something it already had. Pressing it unfolds the account, the steps and the time.
  - **Badge:** the state sits on the tile’s bottom end corner, 12px. A mask cuts the tile 1.5px clear of it, so the gap is the real surface behind on every background and on hover. The ring turns in the badge’s place while the bot works, then the badge scales in and its tick draws itself (300ms), and only the word’s ending changes, so nothing jumps. A reply already finished on load doesn’t play it. `success` tick, `destructive` exclamation mark, `muted-foreground` clock hands for a result used again. The glyphs are drawn on a 12px grid, since a HugeIcon at 10px is too thin to read.
- **App requests** (`apps/app/src/components/app-requests.tsx`): the same card as a site request (`Step`, `Actions`, `Morph`), headed by the app’s tile, the action and “{app}, {account}”. The Desk shows them with `bare`.
  - **Approving a change** (`AppApprovalRequest`): what will be sent, as it will look. An email shows its subject, every recipient (To, Cc and Bcc), its text and any other field it carries, such as attachments. Anything else is a bordered box headed by its place and object (“acme/web / #482”), then the text, then its fields in groups, lists as mono chips, and the names of fields sent empty. Text from 90 words folds behind “Show all 184 words”, and nothing is left out without saying so. Allow once, Always allow, Deny. After Always allow the card says “Ditto asks again only when something looks off”, because a saved rule alone isn’t enough once a turn has read an app. Always allow is missing for a deletion and for an action nobody rated, and a line says why. A deletion has a `destructive` bin in place of the tile.
  - **A lost answer** (`UncertainAppRequest`): the change again, “Check in Gmail first. Ditto can’t look it up, and trying again could send it twice.”, then Try once more (`secondary`) and Don’t try again.
  - **Signing in again** (`ReconnectRequest`): Reconnect or Not now. Coming back with a different account says so, and that it is off for every bot, with “Open Support’s apps”, which leads to the settings of the bot that asked, from the Desk too.
  - **Not possible yet** (`MissingApp`, `ModelWithoutApps`): the bot lacks the app, or its model can’t use apps, each with the one `outline` button that leads to the fix.
- **Deleting a specialist** (`DeleteBot` in `apps/app/src/components/delete-bot.tsx`, every state at `/design/deletion`; live through `LiveDeleteBot` (#133, #134)): a `TaskSheet` over the settings, “Delete Writer?”. What goes and that it can't be undone; on `muted`, the unfinished tasks that will be cancelled, each with the other bots' work that stops with it (“Also stops Researcher’s “Check every price”.”); what stays; then the fixed line on recoverable copies. **Keep Writer** has the focus on opening, so Enter never deletes. While it deletes, the button loads and the sheet can't be closed. A failure is an alert above the actions, and the same button tries again. Afterwards the owner is in Ditto's conversation with a “Writer is deleted” toast. Other open pages remove Writer from the sidebar and return to Ditto if they were showing Writer’s conversation. Nothing the bot is doing keeps it from being deleted: its own replies and commands stop with it. If it got another task after the sheet opened, nothing is deleted, the failure shows, and the list names that task too.
- **Published files panel** (`FilesPanel` in `apps/app/src/components/files-panel.tsx`, every state at `/design/files`; #128, #132): every file the workspace's bots published, newest first, one step into the bot panel from its Files tile, with a back arrow. Days are headings that stay at the top while their files scroll under them. A row (52px) is the name, then “Writer · 4.2 KB · 2:14 PM” in caption, and the whole row opens the file; a deleted bot reads “Scout (deleted)”. A ⋯ holds Download and **Delete…**, which asks in the row's own place with **Delete file** and **Keep file**, so the list doesn't move; each file has its own question, so a failure stays on its row. From nine files a search field finds them by file or bot name. Only the list scrolls: the last row fades out while there is more, and the scrollbar is the conversation's 4px overlay, seen only on hover or while scrolling. Rows off screen aren't painted. Until the files are read, three skeleton rows hold their place; if they can't be, “Your files didn’t load. Try again” does. If a refresh fails, the last list stays visible with “The file list didn’t refresh. Try again” above it.
- **Group threads** (`GroupThreadMessages`, `ThreadStopped`, `MembersButton`, `ThreadMembersSheet` and `NewThread` in `apps/app/src/components/team.tsx`, the `threads` prop on `WorkspaceView`; every state at `/design/team`; #111 on sample data, wired by #117 through `useGroupThreads` in `apps/app/src/components/live-threads.tsx`, which reads the threads again every 2s): one conversation between the owner and the bots they chose. A bot's turn on a thread message also shows in that bot's own conversation, captioned “{sender} in {thread}” (“You in Launch”), so an approval or uncertain action it raises there has its card. A bot more than 100 messages behind is caught up first, oldest first: each earlier part shows there with no reply, captioned “Earlier in {thread}”, before the turn on the new message; the team timeline's pill on a thread message opens the thread.
  - **Sidebar:** a Threads group above Bots, with “New thread” as its heading’s +. Each thread is a face row: its tile (`ThreadTile`: the first member's face with the second over its lower corner, cut out of the surface behind it by a 2px ring, or “+{n}” for the rest), its name, and “{You or the bot}: {latest line}” in caption. An unnamed thread is called by its members, “Ditto, Analyst and Researcher” (`listNames`, en-GB). With no threads the group holds one dashed “New thread” row, “Talk to several bots at once”. On a phone, choosing a thread or New thread closes the sheet.
  - **Header:** the tile at 96px over the name pill, as a bot's face and name; the pill opens the bot panel (“Show computer” / “Hide computer”), the same panel and shared computer a bot's face opens, with no settings gear.
  - **Messages:** every message is attributed by the Workspace's record, never by what it says, so “Ada here: …” from Researcher reads as Researcher. The owner's runs are sent bubbles at the end. A bot's run (consecutive messages, broken by a thread note) is an `article` named “{bot}, {time}”: the name in `foreground` and the time in caption above it, its 28px face beside the run's last bubble. Thread notes are centred caption lines with their time: “You added Analyst. Analyst can read the whole thread.”, “You removed Researcher. Researcher won’t see new messages here.”, “You started this thread with Writer and Analyst.”
  - **Stopped:** when a bot hits the hop, rate or delegation-depth limit, the thread ends in a `status`: a hairline rule either side of the pause icon, “{bot} stopped the thread” and its time, then the reason and what to do, “Analyst and Researcher sent 8 messages back and forth without you. Reply to let them continue.”, “The bots sent 20 messages here in under a minute. Reply to let them continue.” or “Analyst tried to hand “{task}” on as a subtask, but subtasks can only go 2 levels deep. Ask Ditto to assign it, or do it yourself.” Replying clears it. Wired by #118: a thread stops at 8 bot messages since the owner last wrote there (`MAX_THREAD_HOPS`), at 20 bot-to-bot messages within a minute (`MAX_THREAD_RATE`), or when work started there is handed on past `MAX_TASK_DEPTH`. While it is stopped, what a bot still says there shows, but no other bot is told until the owner writes.
  - **Members:** a ghost group icon (`MembersButton`, “Members”) in the bot panel's top row, where Memory sits for one bot, opens `ThreadMembersSheet`, built like the memory sheet: the floating sheet from the inline end, the bottom drawer on phones, with only the list scrolling. Its head is the thread's tile, “{thread} members” and “You and {n} bots” (tabular); then In this thread (You, Owner; each bot with a ghost **Remove**) and Add a bot, each with an outline **Add**; the footer, by the group icon, says “Everyone here reads every message in this thread, including a bot you add, which reads what was said before it joined.” Rows are 48px; buttons 40px on phones. The last bot's Remove is `aria-disabled`, not `disabled`, so the keyboard still reaches it, and its caption says “A thread needs at least one bot.”
  - **Without bots** (`ThreadWithoutBots`, states `thread` and `full-team` at `/design/deletion`; live in `useGroupThreads`): deleting a thread's last bot leaves the thread, with a dashed outline for its tile and “You deleted Writer, so it left this thread. What it said stays.” Below that, a card, “No bots are left in this thread”, lists the bots to add, Ditto first, with an outline **Add** each; a team of six or more shows four, then “Show 6 more”. The composer is off until then (`no-bots`, “Add a bot to keep talking”).
  - **New thread:** a `TaskSheet` (dialog, drawer on phones): “New thread”, “The bots you pick see everything said here, including each other’s messages.”, a checklist of every bot (48px rows, face, name and role) and Name (optional) with the picked members as its placeholder. The primary reads “Pick at least one bot” and stays off until one is ticked, then “Start thread”. A refusal shows as an alert above the actions and keeps the form.
- **Team timeline** (`TeamTimeline` in `apps/app/src/components/team.tsx`, the `timeline` prop on `WorkspaceView`; states `timeline` and `empty` at `/design/team`; #111 on sample data): the owner's read-only record of everything said in the workspace, oldest first, in the main pane. Only the owner sees it. It has its own URL, `/timeline`, so it can be linked and reloaded; the Team timeline row is a link to it (wired by #116 through `LiveTimeline` in `apps/app/src/components/live-timeline.tsx`, which reads the timeline again every 5s while it is open).
  - **Row:** a face row under the Desk's: a 40px `muted` tile with the history icon, “Team timeline” and “Who said what to whom”. On a phone it closes the sheet.
  - **Page:** `max-w-2xl`, “Team timeline” and “Every message, assignment and result in your workspace, oldest first. Only you can see it.”, then a section per day. Each entry hangs on a rail: its time in a 72px column (inline after the sender on phones), a 28px node on a 1px `border` line, and its content. A message's node is its sender's face; its head reads “**{sender}** to {recipients}” with a muted pill naming where it was said (“Launch post”, “Ditto’s conversation”) that opens it. The same sender again in the same place hangs off a 6px dot without a head, which screen readers still hear. Assignments, results and stops are caption sentences on a `muted` icon disc: “Ditto assigned **{task}** to Writer.”, “Analyst handed **{task}** on to Researcher as a subtask.”, “Writer sent Ditto a result for **{task}**.” with its files as chips and “Ditto sent it back. {note}”, “Ditto verified it. {note}” (`success` tick) or “Not checked yet.”, and “Analyst stopped **{thread}**. {reason}” With nothing yet it says what will appear.
- **Published files** (`PublishedFiles` in `apps/app/src/components/published-files.tsx`, at `/design` under Conversation: one file, several, a long name; #91): the files a bot published in a turn, as chips under that turn's reply, a list named “Published files”. Each chip is a `sm` `outline` button link made a pill (28px, caption medium): a muted file icon, the name (truncating, full name on hover), then “ · 12 KB” in muted tabular figures, then a ghost `icon-xs` round Download icon named “Download {name}”, laid over the pill's end since one link can't hold another. Pressing the pill opens the file in a new tab; the icon downloads it. Both use the owner-only download link, so they work whether or not the shared computer is running. Several files sit side by side in a wrapping row, 6px apart. Only a publication whose upload succeeded has a chip: the turn keeps it, so it shows after a reload. A failed publish shows nothing; the bot's reply says so. A file the owner has deleted (`deleted`) keeps its place as a dashed pill with no links: its name struck through, then “ · Deleted”, under a reply and on a task alike.
- **Power switch** (`ComputerPowerControl` in `apps/app/src/components/computer-power.tsx`, states `panel`, `starting`, `running`, `stopping`, `restarting` and `stop-asks` at `/design/workspace`; #95): the default Switch beside the status badge, named “Shared computer”, in the same place on or off. The badge says its state, as a polite live region. While the computer moves, the badge trades its dot for a 10px ring and reads “Starting…”, “Stopping…” or “Restarting…”, and the switch rests at the end it is heading for, `aria-disabled` so it keeps focus. While it starts, the placeholder reads “It’s starting and bringing your files back.” The switch follows the computer, so it also turns when a bot starts it or it stops when idle. Stopping goes ahead at once unless something would be lost. Then a `TaskSheet` asks “Stop the computer?” and says what: “A bot is using it. Stopping now cuts that work short.”, “Your latest files aren’t backed up. Stopping deletes them.” (recovery failed at the start, or the backup just did), or both. **Keep it running** has the focus on opening; **Stop computer** is `destructive`. A failure shows an error toast with Try again, and the switch goes back to where the computer really is.
- **Shared computer** (`LiveScreen` in `apps/app/src/components/live-screen.tsx`). Opening the panel only watches. Keep the stopped placeholder “It’s off. It starts when a bot needs it.” When a bot starts the computer, the 1280×800 view fits the same bezel at 8:5. A pill over the bottom of the screen shows a 12px ring and “Connecting…” until the first connection, then an eye and “Watching only”. It shows the screen the conversation's bot holds, or a member of the open group thread (“Writer’s screen, live”), and otherwise the shared browser (“The shared browser, live”). The screen takes no input. The top row keeps the badge and the power switch. When file recovery fails, a warning above the screen explains the risk and offers **Restart**.
- **Memory sheet** (`BotMemorySheet` in `apps/app/src/components/bot-memory.tsx`, states `memory…` at `/design/conversation`; types in `lib/memory.ts`): a bot's private memory, opened from the brain (`MemoryButton`, tooltip “Memory”) in the bot panel. Built like bot settings: the floating sheet on desktop, the bottom drawer on phones. The header (face, “Ditto’s memory”, “5 things remembered · 1 to check” in tabular figures, and the close button on desktop) and the footer (a lock and “Only Ditto uses these. Changes apply from your next message.”) stay put, with hairlines, and only the facts scroll; on phones the drawer itself stops scrolling and the footer sits above the safe area. The home page wires it to the bot's real memory (#74): a reply whose turn saved a fact carries the memory receipt, every change goes to the bot at once and holds one level of Undo, a change that doesn't go through leaves the row as it was with an error toast (“Ditto’s memory didn’t change”), and Show the message loads earlier pages until the exchange is shown, then scrolls to it and rings it. A fact saved in a turn that read a site, an email or another bot's words (#75) is that source's claim, not the owner's: it arrives unverified, the bot doesn't use it, and It's right confirms it (“Confirmed · Ditto treats it as true from your next message”, with Undo). Editing it confirms it too, in the owner's words, and Undo makes it unverified again. A site's address and an email's sender are set in mono.
  - **Fact rows** keep one shape in every state: the fact, one caption line, and one action at the end. The fact reads first; the caption and the action are muted. A state changes only the caption and the action.

    | State                             | Caption                                                                                                                                 | Action |
    | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------ |
    | From the owner                    | From your message · Yesterday, 11:20 AM                                                                                                 | ⋯      |
    | Unverified (read on a site)       | ⚠ Unverified · read on `host`, not used until you confirm it; then It’s right (`outline` xs) and Forget it (`ghost` xs) under it        | ⋯      |
    | Unverified (other sources)        | ⚠ Unverified · from the shared computer, in an email from `sender`, or from Researcher. The same confirmation and forget actions apply. |
    | Confirmed, not the owner's words  | Read on `host` · Friday, 10:07 AM (or: In an email from `sender` · …, From Researcher · …)                                              | ⋯      |
    | Edited or restored earlier        | Edited by you · just now                                                                                                                | ⋯      |
    | Merged by an idle tidy-up         | Tidied by Ditto while idle · today, 3:10 AM                                                                                             | ⋯      |
    | Just saved, restored or confirmed | `success` tick, then what it does: “Saved · Ditto uses this from your next message”                                                     | Undo   |
    | Just forgotten                    | The fact stays, struck through in `muted-foreground`: “Forgotten · Ditto won’t use it from your next message”                           | Undo   |

  - **⋯ menu:** Edit, Show the message (closes the sheet and jumps to the exchange, ringed), See versions (n) when there are some, then Forget in `destructive` after a separator. Edit morphs the row into a textarea with Save and Cancel. Versions list newest first under a `border` rule, “In use” on the current one and “Use this one” on older ones; each older one says how it was made: Saved, Edited, Restored or Tidied.
  - **Focus** follows the action slot: to Undo after a change, back to ⋯ after Undo or Cancel. Show the message closes the sheet and hands focus to the ringed exchange. The caption is a polite live region. Empty: the brain in a muted circle, “Ditto hasn’t remembered anything yet” and what will appear.
- **Shared profile** (ADR-0006; states `share…` at `/design/conversation`): the preferences every bot uses, kept by Ditto, so they live in Ditto's memory sheet. With `shared`, `BotMemorySheet` lists two groups, each a caption-size heading with its icon and a line on who reads it: “Shared profile · Every bot uses these. Ditto keeps them for you.” (`UserGroupIcon`) above “Only Ditto” (the lock). The footer says “Shared ones reach every bot; the rest stay with Ditto.” Shared rows are ordinary fact rows whose words name the team: “Saved · every bot uses this from your next message”, “Forgotten · no bot uses it from your next message”, and the editor's hint starts “Every bot uses your wording”. A shared fact's caption names the bot the owner said it to: “From your message to Writer · Today, 9:14 AM”. A group icon always means the team and a lock always means one bot. The home page wires the group to the workspace's real shared profile (#76): Ditto's sheet always lists it, read with the rest of the bot while the home opens and again after each turn, and each change goes to the workspace at once with its own Undo, beside the Undo of Ditto's own facts. Show the message on a shared fact switches to the bot the owner said it to and rings that exchange there (#81). A sheet opened at a fact (`at`, as View on a share card or caption does) scrolls it into view and rings its row with the exchange's ring, which fades out after a moment.
  - **Memory receipt** (`MemoryReceipt` in `memory-share.tsx`): one caption line under a reply that saved something privately, “🔒 Saved to Writer’s memory · only Writer uses it”, with a View link to that bot's memory.
  - **Share card** (`ShareCard`): posted by a specialist when the owner asks for a preference to apply to every bot, with the interruption card's anatomy. Head: the group icon and “Shared profile”, then a status at the end, “Ditto is adding it” with a 12px `Ring` while Ditto works, then a `success` tick and “Added by Ditto”. In a narrow card the status wraps under the title rather than breaking either label. Body: the preference, then what it does, “Every bot uses this from its next message. It moved out of Writer’s own memory.” Actions: View in Ditto’s memory (`outline`) and Undo (`ghost`). Undo moves it back into the specialist's own memory, says “Not shared”, and offers Share again. On the home page (#81) each preference the turn shared has its own card under the reply, in order, and follows the real profile: “Ditto is adding it” from the moment the turn shares until the page has read the profile back (or while Share again is on its way), “Added by Ditto” while the profile holds it, “Not shared” while the specialist keeps it again, and no card once the preference is in neither (forgotten or corrected away). View opens Ditto's memory at the preference.
  - **Profile caption** (`ProfileCaption`): another bot that applies it says so in a caption under its reply, the group icon, then “Kept under 150 words, from your shared profile”, with a View link to Ditto's memory at that preference. It shows only when the reply really used it: the model calls `used_shared_preference` during the owner's turn, naming the preference, and the Bot records it on the turn only if that preference was in the shared profile this turn was given. Nothing the reply says counts, and a model without tools never shows one. The words before “from your shared profile” are the model's own few, at most 80 characters.
- **Idle bots** (`IdleBotsSection` in `idle-bots.tsx`, states `idle…` at `/design/conversation`): a Settings section under Model access, for every bot at once. One card with one switch row, “Let idle bots tidy their memory”; the whole row is the switch's label, and the switch is named by the title and described by the line under it, a polite live region. Off by default: “Off. Bots only use your models when you message them.” On: “After an hour with no messages, a bot may start one short turn on its own model to merge duplicates and drop stale facts. It counts toward that connection’s limits.”, then the latest run in tabular caption (“Ditto last tidied today, 3:10 AM · merged 2 facts”, then “dropped 1 fact” when it dropped any, or “nothing to change”). Switched back off: “Off. No bot starts an idle turn from now; one already running finishes.” Settings wires it to the account's own setting (#78): the switch moves at once, and a change that doesn't go through puts it back with an error toast (“Idle bots didn’t change”).
- **Action rules** (`ActionRulesSection` in `action-rules.tsx`, preview at `/design/conversation?state=idle-on`). Below Idle bots, group command patterns under Never allow, Ask first and Allow. Hide empty groups. Each row shows the command pattern in mono, “Added {date}” in tabular caption and **Remove**. Confirm removal in a `TaskSheet`. **Add a rule** opens the effect selector and a mono command field. The default is Never allow. Explain that `*` matches any text and show an empty field’s validation in destructive text.
- **Sites** (`ApprovedSitesSection` in `approved-sites.tsx`, preview at `/design/conversation?state=idle-on`; ADR-0014). Below Action rules: what the shared computer can reach, in the order that matters.
  - **Every site:** shown only while it is on, first, as one panel with the site request's `destructive` alert tile, “Every site is allowed”, what that exposes, and an `outline` Turn off. It acts at once, since it only narrows access. Settings never offers to turn it on.
  - **Lists:** Site sets, then Single sites, each hidden when empty. A set's row shows its name, its size in tabular caption and View/Hide, which lists its hosts in 12px mono. A site's row shows the host in mono, with “Also in {set}” when a chosen set holds it too. With none of these: “No sites yet. A bot asks you when it needs one.”
  - **Remove** (`outline`) confirms in a `TaskSheet`, which says when bots can still reach the site, through a set or because every site is allowed. The sheet stays open and loading until the filter has answered, then focus moves to **Add a site**.
  - **Add a site** opens one mono field in a `TaskSheet`. A pasted URL gives its host. The note says that only the exact name is allowed; an error replaces it in `destructive`.
  - **Confirmation:** a caption under the list, a polite live region, says whether the running computer is using this list, is off or starting, or hasn’t confirmed it (`destructive`). The section reads the list again every ten seconds, so an answer on a card shows here too.
- **Badge:** 20px pill, 12px medium text. `secondary` for neutral states, `destructive` for failures, `default` for the rare emphasized state.
- **Task sheets** (`TaskSheet` in `model-access.tsx`): a dialog on desktop, the bottom drawer on phones, where the actions stack at 40px and stay pinned to the bottom while a long sheet scrolls.
- **New bot** (`useNewBot` in `apps/app/src/components/new-bot.tsx`, states `bots` and `full-team` at `/design/workspace`): the + on the Bots heading, or the dashed “New bot” row (“Ditto can assign it work”) while there are no specialists, opens a short form in a `TaskSheet`, the dialog on desktop and the bottom drawer on phones, over the sidebar's sheet. “New bot”, “Ditto can assign it work.”, then Name (required) and Role (optional, hint “Helps Ditto pick who does what.”). Desktop ends with a ghost **Cancel** and the primary **Create bot** at the end; a phone has only a full-width **Create bot**, and swiping, Escape or the backdrop closes it. Fields are 40px tall on phones and their text is 16px on any touch screen. The model isn't asked for: the bot starts on the default pair, changed in its settings. A refusal sits under Name in the server's words (“You already have a bot named Bubble.”), and an order with no answer says “We couldn’t create the bot. Try again.” above the buttons; both keep the form open with what was typed, and trying again never makes a second bot. Both errors are also alerts, so a screen reader hears them wherever focus is. Once made, the form closes, the bot joins the sidebar and its conversation opens, with focus on its row (on phones, on the sidebar's trigger). Closing it any other way returns focus to New bot. At 10 specialists the + is dimmed and `aria-disabled`, still reachable by keyboard, and “Your team is full at 10” sits in caption under the last bot.
- **Dialog, Dropdown menu, Tooltip, Tabs, Separator, Label, Avatar, Kbd, Breadcrumb, Sheet, Skeleton, Sidebar:** shadcn defaults on the tokens above.
- **Sidebar:** 256px, 36px rows, active row filled with `sidebar-accent`, group labels in caption size. The workspace's face rows are the exception: 56px, 14px corners, and the active one on `background` with `shadow-sm` to match the inset panel.

Running state: an 8px `signal` dot with a ping animation, which `motion-reduce` turns off.

Local edits to generated files:

- The `link` variants of `button.tsx` and `badge.tsx` use `text-link` instead of `text-primary`.
- The default `SidebarMenuButton` size in `sidebar.tsx` is 36px (`h-9`) instead of 32px.
- `button.tsx` uses the layered variants (`layer-primary`, `layer-raised`), `rounded-lg`, the 0.97 press, and a `loading` prop.
- `input.tsx`, `textarea.tsx`, and `select.tsx` use the `field` utility instead of `border-input` and the gray tint.
- `card.tsx` is rewritten as the shell-and-panel card, with a new `CardPanel` export. Never let the CLI overwrite it.
- `sidebar.tsx` opens in 260ms and closes in 180ms on `ease-out-strong` instead of linear 200ms, menu buttons and actions get `cursor-pointer`, and `Sidebar` takes `peeking`, which shows a collapsed sidebar at full width over the page while its gap stays collapsed.
- `switch.tsx`, `tabs.tsx`, `badge.tsx` and the rail in `sidebar.tsx` name the properties they transition instead of shadcn's `transition-all`, and the rail eases out instead of linearly. Lint refuses `transition-all` (`ditto/name-transitions`).
- `message-scroller.tsx` passes `preserveScrollOnPrepend` from `MessageScrollerViewport` to the engine's viewport; the workspace sets it, so earlier history loads above the reader without moving them.
- `resizable.tsx` replaces shadcn's grip with a small pill that grows and brightens on hover and drag, and widens the hit area to 12px.

## Do's and Don'ts

- **Do** report the outcome of an action or a redirect in a toast. Keep validation on the field it belongs to, and never use a toast for an error the user must fix in place.
- **Do** fill exactly one action per view with `primary`. Other actions in the same view use `secondary`, `outline`, or `ghost`. The one exception is the Desk: each request's card keeps the `primary` it has in its conversation, so a card reads the same in both places.
- **Do** use blue only for focus, links, and running state. Status meaning comes from `success` and `destructive` plus an icon or a label, never from color alone.
- **Do** use semantic tokens in components. **Don't** use raw hex, `oklch()` literals, or `--gray-*` and `--blue-*` primitives outside `styles.css`.
- **Do** pick the delta arrow from the number's direction and the color from whether that direction is good. A faster run time is a green down arrow.
- **Do** set `tabular-nums` on counters, timers, and numeric columns.
- **Do** keep text at weight 400 or heavier.
- **Don't** add a second accent hue. Use more neutral steps instead.
- **Don't** use `primary` as a text color for links. Use `link`.
- **Don't** use shadows to separate in-flow content. Use a surface step or a hairline.
- **Don't** put content directly in a `Card` shell. Put it in a `CardPanel`.
- **Don't** use pure black or anything darker than the sidebar (#19191a) in dark mode.
- **Don't** give text fields a solid gray edge. Use the `field` utility. Checkboxes and switches keep `input`.
- **Don't** put a solid accent fill on more than one button per view, outside the Desk's request cards. Layered `secondary` is for the second action.
- **Don't** transition `all`. Name the properties.
- **Don't** blur a backdrop the Ditto mark sits behind. Chrome mis-composites its SVG layers; dim it instead.
- **Do** use `aria-disabled`, not `disabled`, when the reason sits beside the control, so the keyboard still reaches it.
- **Do** give a button whose action can change while it is pressed, such as Stop turning into Send, `type="button"`. The browser would otherwise submit the form with that same press.
- **Don't** create a new color without measuring it against every surface it renders on, in both modes.
