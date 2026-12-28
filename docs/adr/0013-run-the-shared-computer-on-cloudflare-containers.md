---
status: accepted
---

# Run the shared computer on Cloudflare Containers

Each Workspace Durable Object owns one Cloudflare Container through `@cloudflare/containers`. The object outlives the instance. It can answer a chat or deliver a published file without starting Linux. The first permitted computer tool starts the instance, or joins a start already in progress.

Ditto needs a real display for some work. For example, a bot reproducing a bug can clone a public repository, run a development server in its working folder and inspect the result in headed Chromium. A shell alone cannot show the owner the failure. A remote browser alone cannot run the repository. Containers lets a self-deployed operator run both on the same machine behind the workspace's destination filter.

## Consequences

- Route the live view through the authenticated Workspace object. The view-only VNC server ignores keyboard, pointer and clipboard input. The relay opens its own upstream connection and watching never renews the idle timer.
- A running instance has a five-minute idle timeout and a separate lifetime deadline of one hour by default. The Workspace schedules work through the container library, which owns the alarm. A stop discards the instance disk. Each bot’s folder under `/work` recovers from its own last successful private R2 backup. The browser profile and shell user’s home are disposable. What happens at that deadline is in the section below.
- Display 0 and its Chrome run as long as the computer does. They are agent-browser's, with a tab per bot. `use_screen` acts on screens of their own, each a separate display and Chrome that starts when bots first need it and runs until the computer stops.
- One bot holds a screen at a time, until its turn ends or pauses, or until another bot asks once it went five minutes without an action. The same bot finds its page again if nobody else took the screen. Anyone else starts on a blank page. `SCREEN_LIMIT` sets how many there are: two, until the active-task benchmark on a deployment confirms or changes it in [#23](https://github.com/metaloozee/ditto/issues/23).
- Holding a screen keeps bots from typing over each other. It is not a security boundary: bots share one Linux user and one computer, and cookies a page leaves on a screen are there for the next bot.
- [ADR-0016](0016-keep-accounts-outside-the-shared-computer.md) supersedes the original requirement to share website logins across screens.

## Let awaited work outlive the deadline (2026-12-27)

At first the instance stopped at its lifetime deadline without waiting for a running command or a final upload, and a command could run for ten minutes ([ADR-0015](0015-review-bot-actions-before-they-run.md)). That cut off builds and lost the files changed since the last backup. Since [#192](https://github.com/metaloozee/ditto/issues/192) a command may run for an hour and a turn can wait for it, and since [#208](https://github.com/metaloozee/ditto/issues/208) the instance stays up for it and saves files before a deadline stop.

- A command may ask for longer than ten minutes, up to an hour.
- If a turn waits on a running command at the deadline, the lifetime is extended in steps of 15 minutes, up to a hard limit of four hours by default. A container bills while it runs, so the hard limit always wins, over a longer configured lifetime too. The time granted is counted as well as the clock, so a clock that steps back between two extensions can't add one.
- Only an awaited command extends it. A development server never ends, so counting every running process would keep each computer up until the hard limit.
- Before a deadline stop, the Workspace backs up the bots' folders for up to five minutes, which the hard limit includes. If that runs out, the instance stops anyway and the owner is told. An eviction doesn't restart those five minutes.
- An owner who switches the computer off waits for no command, and at most as long for the backup. Once the deadline has passed, their stop doesn't wait for the backup either.

## Alternatives considered

[Browser Run](0012-run-the-browser-on-browser-run.md) adds a separate browser provider and cannot run the workspace's Linux programs. The Sandbox SDK adds a command and file interface on top of Containers, but Ditto still needs the display and filter. E2B Desktop and Fly.io Machines require another provider for each self-deployed installation. The [feasibility record](../feasibility/decision-record.md) keeps the measurements and trade-offs from the original trials.
