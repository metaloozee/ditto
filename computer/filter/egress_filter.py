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
from mitmproxy.proxy import server_hooks
from mitmproxy.certs import CertStore

STARTED = uuid.uuid4().hex
MAX_BLOCKED = 1000
WORKSPACE = os.environ["WORKSPACE_ID"]
DESTINATIONS = Path("/destinations") / f"{WORKSPACE}.txt"
ISOLATION = Path("/run/egress/isolation.json")
POLICY_PORT = os.environ.get("POLICY_PORT")
EVERY_SITE = "*"
HOST = re.compile(
    r"^(?=.{1,253}\Z)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\Z"
)
MAX_BODY = 1 << 20
LOAD_PORT = 8090
SHELL_PORT = 8092
SCREEN_PORTS = 8100
JOB = re.compile(r"^[0-9a-f]{32}\Z")
PRIVATE_GIT_HOST = os.environ.get("PRIVATE_GIT_HOST", "").lower()
INTERCEPTED_ADDRESS = "192.0.2.1"
JOB_HEADER = "x-ditto-job"


def source_of(client: connection.Client) -> int | str:
    port = (client.sockname or (None, None))[1]
    if port == LOAD_PORT:
        return "load"
    if port == SHELL_PORT:
        return "shell"
    if isinstance(port, int) and port > SCREEN_PORTS:
        return port - SCREEN_PORTS
    return 0


def named_job(flow: http.HTTPFlow) -> str | None:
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


def is_private_git(host: str) -> bool:
    return PRIVATE_GIT_HOST != "" and host.lower() == PRIVATE_GIT_HOST


def is_allowed(host: str, approved: set[str]) -> bool:
    if is_private_git(host):
        return False
    return EVERY_SITE in approved or host.lower() in approved


def decide(host: str, kind: str | None = None, **fields) -> bool:
    allowed = is_allowed(host, approved_hosts())
    entry = {"workspace": WORKSPACE, "host": host, "decision": "allow" if allowed else "deny"}
    if kind and not allowed:
        entry["kind"] = kind
    print(json.dumps(entry | fields), flush=True)
    return allowed


def kind_of(flow: http.HTTPFlow) -> str:
    headers = flow.request.headers
    page_load = (
        headers.get("sec-fetch-mode") == "navigate" and headers.get("sec-fetch-dest") == "document"
    )
    return "navigation" if page_load else "subresource"


def held(flow: http.HTTPFlow) -> http.Response:
    now = time.time()
    return http.Response(
        flow.request.data.http_version, 200, b"Connection established", http.Headers(), b"", None, now, now
    )


def path_only(flow: http.HTTPFlow) -> str:
    return flow.request.path.split("?")[0].split("#")[0]


def refuse(flow: http.HTTPFlow) -> None:
    flow.response = http.Response.make(
        403, f"Blocked by the {WORKSPACE} egress filter\n", {"content-type": "text/plain"}
    )


def report() -> dict:
    approved = approved_hosts()
    return json.loads(ISOLATION.read_text()) | {
        "hosts": sorted(approved - {EVERY_SITE}),
        "everySite": EVERY_SITE in approved,
    }


def parse_policy(body: bytes) -> tuple[list[str], bool] | str:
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
    os.replace(staged, DESTINATIONS)


class HeldTunnels:
    def tls_clienthello(self, data: tls.ClientHelloData) -> None:
        address = data.context.server.address
        if address and not is_allowed(address[0], approved_hosts()):
            data.establish_server_tls_first = False


class EgressFilter:
    def __init__(self) -> None:
        self.reached: dict[str, set[str]] = {}
        self.blocked: dict[tuple[str, str, int | str, str | None], dict] = {}
        self.shell_reached: dict[str, dict] = {}
        self.jobs: dict[str, str] = {}
        self.seq = 0

    async def running(self) -> None:
        confdir = Path(ctx.options.confdir).expanduser()
        CertStore.from_store(confdir, "mitmproxy", 2048)
        shutil.copyfile(confdir / "mitmproxy-ca-cert.pem", "/ca-public/ca.pem.tmp")
        os.replace("/ca-public/ca.pem.tmp", "/ca-public/ca.pem")
        ctx.master.addons.add(HeldTunnels())
        if POLICY_PORT:
            await asyncio.start_server(self.serve_policy, "0.0.0.0", int(POLICY_PORT))

    def allowed(self, flow: http.HTTPFlow, host: str, kind: str | None = None, **fields) -> bool:
        screen = source_of(flow.client_conn)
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
        if source_of(flow.client_conn) == "shell" and (job := named_job(flow)):
            self.jobs[flow.client_conn.id] = job
        flow.request.headers.pop("proxy-authorization", None)

    def carries_private_git(self, flow: http.HTTPFlow) -> bool:
        request = flow.request
        return (
            is_private_git(request.host)
            and is_private_git(request.pretty_host)
            and request.scheme == "http"
            and request.port == 80
            and flow.client_conn.id in self.jobs
        )

    def requestheaders(self, flow: http.HTTPFlow) -> None:
        flow.request.headers.pop(JOB_HEADER, None)
        self.name_job(flow)
        if not self.carries_private_git(flow):
            return
        flow.request.headers[JOB_HEADER] = self.jobs[flow.client_conn.id]
        flow.request.stream = True
        entry = {"workspace": WORKSPACE, "host": PRIVATE_GIT_HOST, "decision": "hand-over"}
        print(
            json.dumps(entry | {"method": flow.request.method, "path": path_only(flow)}), flush=True
        )

    def responseheaders(self, flow: http.HTTPFlow) -> None:
        if self.carries_private_git(flow):
            flow.response.stream = True

    def http_connect(self, flow: http.HTTPFlow) -> None:
        self.name_job(flow)
        if is_private_git(flow.request.host):
            refuse(flow)
            return
        if not self.allowed(flow, flow.request.host, method="CONNECT", port=flow.request.port):
            flow.response = held(flow)

    def request(self, flow: http.HTTPFlow) -> None:
        if self.carries_private_git(flow):
            return
        self.name_job(flow)
        if is_private_git(flow.request.host):
            refuse(flow)
            return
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

    def server_connect(self, data: server_hooks.ServerConnectionHookData) -> None:
        host, port = data.server.address[:2]
        if is_private_git(host):
            if port != 80 or data.client.id not in self.jobs:
                data.server.error = "private Git takes only a shell command's plain HTTP request"
                return
            data.server.address = (INTERCEPTED_ADDRESS, port)
            return
        if is_allowed(host, approved_hosts()):
            return
        source = source_of(data.client)
        decide(host, "subresource", screen=source, method="CONNECT", port=port)
        self.block(host.lower(), "subresource", source, self.jobs.get(data.client.id))
        data.server.error = f"{host} is not an approved site"

    def websocket_start(self, flow: http.HTTPFlow) -> None:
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
