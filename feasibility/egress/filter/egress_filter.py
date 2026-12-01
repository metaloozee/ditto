"""Workspace egress filter: allow a request only if its host is on the workspace's list.

The list is /destinations/<WORKSPACE_ID>.txt, one host per line, `#` comments. A `*` line allows
every host. It is read on every decision, so editing it takes effect without a restart.
Each decision is one JSON line on stdout. HTTP/2 requests go through `request` like
HTTP/1.1; a WebSocket is decided again when its upgrade completes.

With POLICY_PORT set, the filter also takes its policy on that port (#48): only the Workspace
object reaches it, because the image's fence refuses every local connection to it.
"""

import asyncio
import json
import os
import re
import shutil
from pathlib import Path

from mitmproxy import connection, ctx, http
from mitmproxy.certs import CertStore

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


def approved_hosts() -> set[str]:
    try:
        lines = DESTINATIONS.read_text().splitlines()
    except FileNotFoundError:
        return set()
    return {line.split("#")[0].strip().lower() for line in lines} - {""}


def is_allowed(host: str, approved: set[str]) -> bool:
    return EVERY_SITE in approved or host.lower() in approved


def decide(host: str, **fields) -> bool:
    allowed = is_allowed(host, approved_hosts())
    entry = {"workspace": WORKSPACE, "host": host, "decision": "allow" if allowed else "deny"}
    print(json.dumps(entry | fields), flush=True)
    return allowed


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


class EgressFilter:
    def __init__(self) -> None:
        # The hosts each client connection was allowed to reach, so a removed host's open tunnels
        # and WebSockets can be closed, not only refused from the next request.
        self.reached: dict[str, set[str]] = {}

    async def running(self) -> None:
        # Publish only the CA certificate; the key stays in the filter's private volume.
        # from_store creates the CA on first start and loads it after; mitmproxy may not have yet.
        confdir = Path(ctx.options.confdir).expanduser()
        CertStore.from_store(confdir, "mitmproxy", 2048)
        shutil.copyfile(confdir / "mitmproxy-ca-cert.pem", "/ca-public/ca.pem.tmp")
        os.replace("/ca-public/ca.pem.tmp", "/ca-public/ca.pem")
        if POLICY_PORT:
            await asyncio.start_server(self.serve_policy, "0.0.0.0", int(POLICY_PORT))

    def allowed(self, flow: http.HTTPFlow, host: str, **fields) -> bool:
        if not decide(host, **fields):
            return False
        self.reached.setdefault(flow.client_conn.id, set()).add(host.lower())
        return True

    def client_disconnected(self, client: connection.Client) -> None:
        self.reached.pop(client.id, None)

    def http_connect(self, flow: http.HTTPFlow) -> None:
        # Refuse the tunnel before any TLS, so an unapproved host is never contacted.
        if not self.allowed(flow, flow.request.host, method="CONNECT", port=flow.request.port):
            refuse(flow)

    def request(self, flow: http.HTTPFlow) -> None:
        # Every request inside an approved tunnel is checked again by its own host.
        # http_version is Chrome to filter; upstream_alpn is filter to origin.
        if not self.allowed(
            flow,
            flow.request.pretty_host,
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
        filter enforces now; GET /policy answers with it unchanged. One request per connection."""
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

    def policy(self, method: str, target: str, body: bytes) -> tuple[int, dict]:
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
