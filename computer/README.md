# The shared computer's image

One container per workspace: the egress filter, a headed Chrome on a virtual display, and a shell for the bots. Cloudflare Containers runs one image per instance, so all of it is in this one ([ADR-0013](../docs/adr/0013-run-the-shared-computer-on-cloudflare-containers.md)). `compose.yaml` runs the filter alone, for `filter.test.ts`. `.dockerignore` lets in only the files the image copies, so no Alchemy state, sign-in or test can reach a layer.

## Users and ports

`entrypoint.sh` starts as root only to fence the network, then gives each part a user of its own.

| Port         | Who listens                             | Who may connect                                      |
| ------------ | --------------------------------------- | ---------------------------------------------------- |
| 8080         | Filter, for the main Chrome (display 0) | This computer                                        |
| 8090         | Filter, for a bot's page load           | This computer                                        |
| 8092         | Filter, for a bot's shell command       | This computer                                        |
| 8100 + N     | Filter, for Chrome on extra display N   | This computer                                        |
| 8083         | Filter, for its policy                  | The Workspace object. The fence refuses local ones   |
| 8081         | `control.py`, as the browser user       | The Workspace object                                 |
| 8085         | `shell.py`, as root                     | The Workspace object. The fence refuses local ones   |
| 6081 + N     | A view-only live stream of display N    | The Workspace object                                 |
| 9222, 9230+N | Chrome's own DevTools                   | The `devtools` user, which runs the gate             |
| 9223, 9240+N | `devtools_gate.py`                      | This computer. It passes no cookie or request header |

One filter port per source is how the filter knows who asked. `MAX_SCREENS` in the `Dockerfile` is the same number as `MOST_SCREENS` in `apps/app/src/workspace.ts`.

## The fence

Containers share one network namespace, so Docker's internal network has no equivalent. The fence lets only the filter's user open outbound connections.

- It needs `NET_ADMIN`. Without it, `isolation.json` says `none` and every user has a direct route out. Local Docker runs that way.
- Cloudflare's resolvers are IPv6 only, and the kernel sends IPv6 neighbour discovery with no owning user. Those three message types must pass or every DNS lookup times out.
- `probe.py` is the evidence. It runs as the browser user and as the shell user, tries DNS and direct IPv4 and IPv6 connections, and runs again after each site change. A missing answer counts as unverified.

## The filter

`filter/egress_filter.py` reads `/destinations/<WORKSPACE_ID>.txt` on every decision, one exact host per line. A `*` line allows every host.

- An unapproved host is never contacted. Its tunnel is held, not refused, because only a request inside it can say whether it is a page load (`navigation`) or anything else (`subresource`). Each request then gets a 403.
- Each request is checked by its own host and by where it would go. In a held tunnel the Host header may name an approved site while the connection goes elsewhere.
- Every connection out is checked again as it opens, whatever protocol the tunnel carries. mitmproxy forwards bytes that don't look like HTTP, and DNS on port 53, without calling the request check.
- Removing a host closes the tunnels and WebSockets that are already open to it. This uses mitmproxy 12.3.1's connection handlers, so the image pins that version.
- Refusals are numbered from one at each start. A reader's cursor names the start, and one from another start reads from the beginning.
- A shell command names its job as the user of its proxy address. The filter files refusals under it and never sends the name on.
- Logs keep no query and no fragment, which can carry sign-in codes. Only the CA certificate leaves the filter's private volume.

With `PRIVATE_GIT_HOST` set, which the Workspace does when the deployment has a GitHub App ([ADR-0022](../docs/adr/0022-add-the-github-token-outside-the-computer.md)), a shell command's plain HTTP request to that host goes to 192.0.2.1, where the Worker's outbound handler picks it up. The filter adds the job's ID in `x-ditto-job`, removes any a command sent, and streams both bodies. No site approval opens this host, and every other route to it is refused.

`PUT /policy` takes `{workspace, hosts, everySite}` and answers with what the filter enforces now. `GET /policy` answers the same. `GET /blocked` lists the refusals after a cursor, and `GET /reached` the hosts shell commands reached.

## The control port

`control.py`, reached only through the Worker. A screen is its display's number: 0 is the first, where agent-browser works, and 1 to 8 are the extra ones. A request that names none means 0, except `/act`.

| Request                 | Answer                                                                                                                                          |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /ready`            | 200 once Chrome's DevTools answers through the gate                                                                                             |
| `GET /decisions`        | The filter's JSON lines                                                                                                                         |
| `GET /isolation`        | Whether the fence applied, and what the filter approves now                                                                                     |
| `GET /memory`           | The instance's memory use in MiB                                                                                                                |
| `GET /samples`          | Memory, pressure and desktop processes, sampled every 3 s                                                                                       |
| `GET /bypass`           | `probe.py` run now as the browser user                                                                                                          |
| `GET /sandbox`          | Whether Chrome runs sandboxed, and why not                                                                                                      |
| `GET /devtools-reach`   | Which of a screen's DevTools ports a bot could reach                                                                                            |
| `GET /screens`          | The extra screens, and whether each Chrome is alive                                                                                             |
| `POST /screens?url=`    | Opens one more screen                                                                                                                           |
| `POST /screens?screen=` | Starts that screen unless it runs. `started` says it is new. `&blank=1` leaves a running one a single blank page                                |
| `POST /reach?host=`     | Loads the host's page through the filter, marked as a page load, and reports the filter's decision. `?url=` does it for one page                |
| `GET /page`             | The address and title of the page on a screen                                                                                                   |
| `POST /act?screen=`     | One bounded action, then the page it shows. `read` gives the accessible names, the only page content this port serves. It never serves a cookie |

An action that lands on anything but a web page is undone and nothing there is read, because a click into the address bar can still reach `chrome://` or `file://`.

## The command runner

`shell.py` runs as root so it can start each command as the `shell` user and stop everything it started. Each bot and each work thread works in its own folder under `/work`, named by its ID, so `<bot>` below also stands for a work thread. The container doesn't know that only one work thread uses the computer at a time: the Workspace sees to that ([ADR-0020](../docs/adr/0020-run-longer-work-in-work-threads.md)).

| Request              | Answer                                                                                                                              |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `POST /jobs`         | Starts `{command, bot, timeout?, operation?}`, and stops it after `timeout` seconds: 600 if not given, 3600 at most                 |
| `GET /jobs`          | Whether a command still runs. `?operation=` finds the job of an order whose answer was lost                                         |
| `GET /jobs/<id>`     | The job. `?wait=` waits up to that many seconds for it to end                                                                       |
| `DELETE /jobs/<id>`  | Stops the command and its process group                                                                                             |
| `GET /probe`         | `probe.py` run now as both users. Null for one that couldn't run                                                                    |
| `GET /home/<bot>`    | The bot's folder as a gzipped tar, with its fingerprint in `x-fingerprint`. `?since=` answers 304 when unchanged. 204 for no folder |
| `PUT /home/<bot>`    | Unpacks such a tar over the folder, and nothing else the tar may hold                                                               |
| `DELETE /home/<bot>` | Removes the folder of a deleted bot, or of a work thread that finished seven days ago. A link in its place goes, not what it names  |
| `GET /files/<bot>`   | The file at `?path=`, as the shell user reads it. 404 for one outside the folder, 413 past 100 MiB                                  |

- A process a command detaches on purpose can outlive its group. It can't hold the computer open, and it ends with the instance.
- The fingerprint is taken before packing, so a change made meanwhile makes the next one differ. `tar` exits 1 when a file changed as it was read, which still leaves a whole archive.
- Modification times and modes survive the round trip. A restored folder would otherwise look changed.
- The Workspace asks for every folder once more before it stops the instance, at its deadline too, and gives up after five minutes ([ADR-0013](../docs/adr/0013-run-the-shared-computer-on-cloudflare-containers.md)).
- Only the folders of bots and of unfinished work threads cross restarts. A shell profile could carry startup code or credentials.

## Things that look removable

- Both HTTP servers close after every answer and say so. The Worker may otherwise send the next request down a connection this side has closed, and that request is lost.
- The DevTools gate refuses compression, because it must read every message, and serves one plain request per connection, so a later upgrade can't skip that reading.
- `chrome.sh` falls back to `--no-sandbox` only when Chrome can't start sandboxed, and records why.
- `GIT_HTTP_PROXY_AUTHMETHOD` makes Git name its job in the first request. By default it waits for a 407, which the filter never sends, so its requests would carry no job.
- The filter writes its list to a new file and renames it, so a report never reads half a list.
