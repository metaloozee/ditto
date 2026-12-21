"""Workspace egress filter: allow a request only if its host is on the workspace's list.

The list is /destinations/<WORKSPACE_ID>.txt, one host per line, `#` comments. A `*` line allows
every host. It is read on every decision, so editing it takes effect without a restart.
Each decision is one JSON line on stdout. HTTP/2 requests go through `request` like
HTTP/1.1; a WebSocket is decided again when its upgrade completes.

An unapproved host is never contacted. Its tunnel is held rather than refused, and each request
in it gets the filter's 403 with its kind: a `navigation` (a page load) or a `subresource`
(#49). Only a request can say which, so a refused tunnel alone carries no kind.

With POLICY_PORT set, the filter also takes its policy on that port (#48), and reports the hosts
it refused there (#49): only the Workspace object reaches it, because the image's fence refuses
every local connection to it.
"""

import asyncio
import base64
import binascii
import json
import os
import re
import shutil
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from mitmproxy import connection, ctx, http, tls
from mitmproxy.certs import CertStore

# Each start of the filter numbers its refusals from one again; a reader's cursor names the start.
STARTED = uuid.uuid4().hex
# The most refused hosts kept for the Workspace object, the oldest dropped first.
MAX_BLOCKED = 1000
WORKSPACE = os.environ["WORKSPACE_ID"]
DESTINATIONS = Path("/destinations") / f"{WORKSPACE}.txt"
ISOLATION = Path("/run/egress/isolation.json")
POLICY_PORT = os.environ.get("POLICY_PORT")
EVERY_SITE = "*"
# The Workspace object's exact-host rule.
HOST = re.compile(
    r"^(?=.{1,253}\Z)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\Z"
)
MAX_BODY = 1 << 20
# Where a request came from, by the port it reached the filter on: a bot's page load at
# LOAD_PORT, a bot's shell command at SHELL_PORT, Chrome on display N at SCREEN_PORTS + N, and
# anything else (the main Chrome, on display 0, and every caller that knows one port) at the usual
# 8080.
LOAD_PORT = 8090
SHELL_PORT = 8092
SCREEN_PORTS = 8100
# A shell command names its job as the user of its proxy address, so its refusals are its own.
JOB = re.compile(r"^[0-9a-f]{32}\Z")


def source_of(flow: http.HTTPFlow) -> int | str:
    """`load` for a bot's page load, `shell` for its shell command, else the display of the Chrome
    that asked."""
    port = (flow.client_conn.sockname or (None, None))[1]
    if port == LOAD_PORT:
        return "load"
    if port == SHELL_PORT:
        return "shell"
    if isinstance(port, int) and port > SCREEN_PORTS:
        return port - SCREEN_PORTS
    return 0


def named_job(flow: http.HTTPFlow) -> str | None:
    """The job a shell command's request names in its Proxy-Authorization, if any."""
    scheme, _, credentials = flow.request.headers.get("proxy-authorization", "").partition(" ")
    if scheme.lower() != "basic":
        return None
    try:
        user = base64.b64decode(credentials, validate=True).decode().partition(":")[0]
    except (binascii.Error, UnicodeDecodeError):
        return None
    return user if JOB.match(user) else None


def approved_hosts() -> set[str]:
    try:
        lines = DESTINATIONS.read_text().splitlines()
    except FileNotFoundError:
        return set()
    return {line.split("#")[0].strip().lower() for line in lines} - {""}


def is_allowed(host: str, approved: set[str]) -> bool:
    return EVERY_SITE in approved or host.lower() in approved


def decide(host: str, kind: str | None = None, **fields) -> bool:
    """Logs the decision for `host`, with the request's kind when it is refused."""
    allowed = is_allowed(host, approved_hosts())
    entry = {"workspace": WORKSPACE, "host": host, "decision": "allow" if allowed else "deny"}
    if kind and not allowed:
        entry["kind"] = kind
    print(json.dumps(entry | fields), flush=True)
    return allowed


def kind_of(flow: http.HTTPFlow) -> str:
    """`navigation` when Chrome marks the request as a top-level page load. Anything else is a
    `subresource`, Chromium's own requests too, since they carry no such mark."""
    headers = flow.request.headers
    page_load = (
        headers.get("sec-fetch-mode") == "navigate" and headers.get("sec-fetch-dest") == "document"
    )
    return "navigation" if page_load else "subresource"


def held(flow: http.HTTPFlow) -> http.Response:
    """The answer to a CONNECT the filter takes itself, as mitmproxy answers one it forwards."""
    now = time.time()
    return http.Response(
        flow.request.data.http_version, 200, b"Connection established", http.Headers(), b"", None, now, now
    )


def path_only(flow: http.HTTPFlow) -> str:
    # The query and fragment can carry login and OAuth callback codes; the logs keep neither.
    return flow.request.path.split("?")[0].split("#")[0]


def refuse(flow: http.HTTPFlow) -> None:
    flow.response = http.Response.make(
        403, f"Blocked by the {WORKSPACE} egress filter\n", {"content-type": "text/plain"}
    )


def report() -> dict:
    """The entrypoint's fence result with what the filter enforces now."""
    approved = approved_hosts()
    return json.loads(ISOLATION.read_text()) | {
        "hosts": sorted(approved - {EVERY_SITE}),
        "everySite": EVERY_SITE in approved,
    }


def parse_policy(body: bytes) -> tuple[list[str], bool] | str:
    """The hosts and every-site flag of a policy for this workspace, or why it was refused."""
    try:
        policy = json.loads(body)
    except ValueError:
        return "the policy is not JSON"
    if not isinstance(policy, dict) or policy.get("workspace") != WORKSPACE:
        return "the policy is for another workspace"
    hosts, every_site = policy.get("hosts"), policy.get("everySite")
    if not isinstance(every_site, bool) or not isinstance(hosts, list):
        return "send {workspace, hosts: string[], everySite: boolean}"
    if not all(isinstance(host, str) and HOST.match(host) for host in hosts):
        return "every host must be an exact host name"
    return sorted(set(hosts)), every_site


def write_policy(hosts: list[str], every_site: bool) -> None:
    lines = hosts + ([EVERY_SITE] if every_site else [])
    staged = DESTINATIONS.with_suffix(".next")
    staged.write_text("".join(f"{line}\n" for line in lines))
    # Atomic, so the control port's report never reads half a list.
    os.replace(staged, DESTINATIONS)


class HeldTunnels:
    """Keeps a held tunnel's host uncontacted during the TLS handshake. mitmproxy's own TLS addon
    would connect to it first to copy its certificate, and runs after the script's hooks, so the
    filter adds this addon behind it."""

    def tls_clienthello(self, data: tls.ClientHelloData) -> None:
        address = data.context.server.address
        if address and not is_allowed(address[0], approved_hosts()):
            data.establish_server_tls_first = False


class EgressFilter:
    def __init__(self) -> None:
        # The hosts each client connection was allowed to reach, so a removed host's open tunnels
        # and WebSockets can be closed, not only refused from the next request.
        self.reached: dict[str, set[str]] = {}
        # The latest refusal of each host and kind, in the order they were numbered.
        self.blocked: dict[tuple[str, str, int | str, str | None], dict] = {}
        # The latest time shell traffic reached each host, numbered with the refusals, so the
        # Workspace object can tell what a command fetched: its output is that site's words.
        self.shell_reached: dict[str, dict] = {}
        # The job each shell client connection named when it opened its tunnel.
        self.jobs: dict[str, str] = {}
        self.seq = 0

    async def running(self) -> None:
        # Publish only the CA certificate; the key stays in the filter's private volume.
        # from_store creates the CA on first start and loads it after; mitmproxy may not have yet.
        confdir = Path(ctx.options.confdir).expanduser()
        CertStore.from_store(confdir, "mitmproxy", 2048)
        shutil.copyfile(confdir / "mitmproxy-ca-cert.pem", "/ca-public/ca.pem.tmp")
        os.replace("/ca-public/ca.pem.tmp", "/ca-public/ca.pem")
        ctx.master.addons.add(HeldTunnels())
        if POLICY_PORT:
            await asyncio.start_server(self.serve_policy, "0.0.0.0", int(POLICY_PORT))

    def allowed(self, flow: http.HTTPFlow, host: str, kind: str | None = None, **fields) -> bool:
        screen = source_of(flow)
        job = self.jobs.get(flow.client_conn.id) if screen == "shell" else None
        if not decide(host, kind, screen=screen, **fields):
            if kind:
                self.block(host.lower(), kind, screen, job)
            return False
        self.reached.setdefault(flow.client_conn.id, set()).add(host.lower())
        if screen == "shell":
            self.seq += 1
            self.shell_reached.pop(host.lower(), None)
            self.shell_reached[host.lower()] = {"seq": self.seq, "host": host.lower()}
            if len(self.shell_reached) > MAX_BLOCKED:
                del self.shell_reached[next(iter(self.shell_reached))]
        return True

    def block(self, host: str, kind: str, screen: int | str, job: str | None) -> None:
        """Records a refusal for the Workspace object, with where it came from and the shell job
        that named itself; a repeat from the same source only renumbers the host's record."""
        self.seq += 1
        self.blocked.pop((host, kind, screen, job), None)
        self.blocked[(host, kind, screen, job)] = {
            "seq": self.seq,
            "host": host,
            "kind": kind,
            "screen": screen,
            "at": datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        } | ({"job": job} if job else {})
        if len(self.blocked) > MAX_BLOCKED:
            del self.blocked[next(iter(self.blocked))]

    def client_disconnected(self, client: connection.Client) -> None:
        self.reached.pop(client.id, None)
        self.jobs.pop(client.id, None)

    def name_job(self, flow: http.HTTPFlow) -> None:
        """Keeps the job a shell request names for its connection, and never sends the name on."""
        if source_of(flow) == "shell" and (job := named_job(flow)):
            self.jobs[flow.client_conn.id] = job
        flow.request.headers.pop("proxy-authorization", None)

    def http_connect(self, flow: http.HTTPFlow) -> None:
        self.name_job(flow)
        # Hold an unapproved host's tunnel without contacting it, so its requests can be refused
        # each with its kind.
        if not self.allowed(flow, flow.request.host, method="CONNECT", port=flow.request.port):
            flow.response = held(flow)

    def request(self, flow: http.HTTPFlow) -> None:
        # Every request is checked again by its own host, and by where it would go: in a held
        # tunnel its Host header may name an approved site, yet it would go to the tunnel's host.
        # http_version is Chrome to filter; upstream_alpn is filter to origin.
        self.name_job(flow)
        host = flow.request.pretty_host
        if not is_allowed(flow.request.host, approved_hosts()):
            host = flow.request.host
        if not self.allowed(
            flow,
            host,
            kind_of(flow),
            method=flow.request.method,
            port=flow.request.port,
            path=path_only(flow),
            http_version=flow.request.http_version,
            upstream_alpn=(flow.server_conn.alpn or b"").decode() or None,
        ):
            refuse(flow)

    def websocket_start(self, flow: http.HTTPFlow) -> None:
        # The upgrade request already passed `request`; decide again once it is a WebSocket.
        if not self.allowed(
            flow,
            flow.request.pretty_host,
            kind_of(flow),
            method="WEBSOCKET",
            port=flow.request.port,
            path=path_only(flow),
        ):
            flow.kill()

    def close_unapproved(self) -> int:
        """Closes every client connection that reached a host the list no longer allows: an open
        tunnel or WebSocket is decided once, so refusing new requests alone would leave it up.
        Uses mitmproxy 12.3.1's connection handlers, which the image pins."""
        approved = approved_hosts()
        closed = 0
        for handler in list(ctx.master.addons.get("proxyserver").connections.values()):
            reached = self.reached.get(handler.client.id, set())
            if all(is_allowed(host, approved) for host in reached):
                continue
            io = handler.transports.get(handler.client)
            if io and io.handler:
                io.handler.cancel("the approved sites changed")
                closed += 1
        return closed

    async def serve_policy(
        self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> None:
        """PUT /policy {workspace, hosts, everySite} replaces the policy and answers with what the
        filter enforces now; GET /policy answers with it unchanged. GET /blocked?started=&after=
        answers the hosts refused since that cursor (#49), and GET /reached?started=&after= the
        hosts shell traffic reached since it, with the latest cursor. One request per connection."""
        try:
            method, target, _ = (await reader.readline()).decode("latin-1").split(" ", 2)
            length = 0
            while (line := await reader.readline()) not in (b"\r\n", b"\n", b""):
                name, _, value = line.decode("latin-1").partition(":")
                if name.strip().lower() == "content-length":
                    length = int(value)
            if length > MAX_BODY:
                raise ValueError("too large")
            body = await reader.readexactly(length)
        except (ValueError, asyncio.IncompleteReadError):
            status, answer = 400, {"error": "unreadable request"}
        else:
            status, answer = self.policy(method, target, body)
        data = json.dumps(answer).encode()
        writer.write(
            f"HTTP/1.1 {status} {'OK' if status == 200 else 'Error'}\r\n"
            f"content-type: application/json\r\ncontent-length: {len(data)}\r\n"
            "connection: close\r\n\r\n".encode()
            + data
        )
        try:
            await writer.drain()
        except ConnectionError:
            pass
        writer.close()

    def blocked_since(self, query: dict[str, list[str]]) -> dict:
        """The refused hosts numbered after `after` in this start, each with its kind and when it
        was last refused. A cursor from another start reads from the beginning."""
        try:
            after = int(query.get("after", ["0"])[0])
        except ValueError:
            after = 0
        if query.get("started", [STARTED])[0] != STARTED:
            after = 0
        return {
            "started": STARTED,
            "blocked": [record for record in self.blocked.values() if record["seq"] > after],
        }

    def reached_since(self, query: dict[str, list[str]]) -> dict:
        """The hosts shell traffic reached after `after` in this start, and the latest cursor. A
        cursor from another start reads from the beginning."""
        try:
            after = int(query.get("after", ["0"])[0])
        except ValueError:
            after = 0
        if query.get("started", [STARTED])[0] != STARTED:
            after = 0
        return {
            "started": STARTED,
            "latest": self.seq,
            "reached": [record for record in self.shell_reached.values() if record["seq"] > after],
        }

    def policy(self, method: str, target: str, body: bytes) -> tuple[int, dict]:
        url = urlsplit(target)
        if url.path == "/blocked" and method == "GET":
            return 200, self.blocked_since(parse_qs(url.query))
        if url.path == "/reached" and method == "GET":
            return 200, self.reached_since(parse_qs(url.query))
        if target != "/policy":
            return 404, {"error": "not found"}
        if method == "GET":
            return 200, report()
        if method != "PUT":
            return 405, {"error": "use GET or PUT"}
        policy = parse_policy(body)
        if isinstance(policy, str):
            return 400, {"error": policy}
        write_policy(*policy)
        return 200, report() | {"closed": self.close_unapproved()}


addons = [EgressFilter()]
