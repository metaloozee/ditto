---
status: accepted
---

# Run the shared computer on Cloudflare Containers

Each Workspace Durable Object owns one Cloudflare Container through `@cloudflare/containers`. The object outlives the instance. It can answer a chat or deliver a published file without starting Linux. The first permitted computer tool starts the instance, or joins a start already in progress.

Ditto needs a real display for some work. For example, a bot reproducing a bug can clone a public repository, run a development server in its working folder and inspect the result in headed Chromium. A shell alone cannot show the owner the failure. A remote browser alone cannot run the repository. Containers lets a self-deployed operator run both on the same machine behind the workspace's destination filter.

## Consequences

- Route the live view through the authenticated Workspace object. The view-only VNC server ignores keyboard, pointer and clipboard input. The relay opens its own upstream connection and watching never renews the idle timer.
- A running instance has a five-minute idle timeout and a separate lifetime deadline of one hour by default. The Workspace schedules work through the container library, which owns the alarm. A stop discards the instance disk. Each bot’s folder under `/work` recovers from its own last successful private R2 backup. The browser profile and shell user’s home are disposable. At the hard deadline the instance stops without waiting for a final upload.
- The first version has one shared screen. The number of concurrent screens depends on the active-task benchmark in [#23](https://github.com/metaloozee/ditto/issues/23). Extra screens give bots independent input. They cannot isolate secrets on a shared machine.
- [ADR-0016](0016-keep-accounts-outside-the-shared-computer.md) supersedes the original requirement to share website logins across screens.

## Alternatives considered

[Browser Run](0012-run-the-browser-on-browser-run.md) adds a separate browser provider and cannot run the workspace's Linux programs. The Sandbox SDK adds a command and file interface on top of Containers, but Ditto still needs the display and filter. E2B Desktop and Fly.io Machines require another provider for each self-deployed installation. The [feasibility record](../feasibility/decision-record.md) keeps the measurements and trade-offs from the original trials.
