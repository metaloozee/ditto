"""Control port (8081) for the owner's commands, reached only through the gated Worker.

GET  /ready           200 once Chrome's DevTools answers through the gate
GET  /decisions       the filter's JSON lines, with the workspace on each
GET  /isolation       whether the network fence applied, the workspace, and the hosts the filter
                      approves now, or that it allows every site
GET  /memory          the instance's memory use, in MiB
GET  /bypass          whether this (browser) user can resolve DNS or connect out without the filter
GET  /samples         memory, pressure and desktop processes, sampled every 3 s (#37)
GET  /sandbox         whether Chrome runs sandboxed, and why not (#37)
GET  /devtools-reach  which of `?screen=`'s DevTools ports this (browser) user, standing in for a bot,
                      can reach
GET  /screens         the extra screens and whether each Chrome is alive
POST /screens?url=    open one more screen on its own display, for the capacity measurement
POST /screens?screen= start that extra screen unless it runs, and answer once its browser does:
                      `started` says it is new. `&blank=1` leaves a running one a single blank page
                      (#130)
POST /reach?host=     load https://<host>/ through the filter, as Chrome would, and report the
                      filter's decision for it
POST /reach?url=      the same for one https page, path and query included, as a bot asks
GET  /page            the address and title of the page on `?screen=`
POST /act?screen=     one bounded action on that screen (#85)

A screen is its display's number: 0 the computer's first, where agent-browser works, and 1 to 8 the
extra ones. One left out is 0, except that /act always names its screen.

Only /act's `read` serves page content: the accessible names a bot reads. It serves no cookies or
profile files.
"""

import json
import os
import re
import socket
import ssl
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from probe import bypass
from wsproto import ConnectionType, WSConnection
from wsproto.events import AcceptConnection, CloseConnection, Ping, Request, TextMessage

STATE = Path("/run/egress")
# The filter's port for a bot's page load, which it records as the load's own source.
LOAD_FILTER = "http://127.0.0.1:8090"
# Extra screens, each Chrome on its own display and filter port (8100+N); the entrypoint opens
# the filter on that many.
MAX_SCREENS = int(os.environ["MAX_SCREENS"])
FILTER_CA = "/ca-public/ca.pem"
# The Workspace object's exact-host rule, checked again so the URL below can't be bent.
HOST = re.compile(
    r"^(?=.{1,253}\Z)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\Z"
)
DESTINATIONS = Path("/destinations")
BROWSER_STATE = Path("/run/browser")
SAMPLE_SECONDS = 3
# Two hours of samples; the owner's commands poll and keep their own copy.
samples: deque = deque(maxlen=2400)
screens: dict[int, subprocess.Popen] = {}
opening = threading.Lock()
# One line for each extra screen, so a slow start on one never holds up another.
readying = {screen: threading.Lock() for screen in range(1, MAX_SCREENS + 1)}
DESKTOP = ("Xvfb", "x11vnc", "websockify", "chromium")


def read_mib(path: str) -> float | None:
    try:
        return round(int(Path(path).read_text().split()[0]) / 2**20, 1)
    except (OSError, ValueError, IndexError):
        return None


def meminfo() -> dict[str, float]:
    fields = {}
    for line in Path("/proc/meminfo").read_text().splitlines():
        name, value = line.split(":", 1)
        if name in ("MemTotal", "MemAvailable"):
            fields[name] = round(int(value.split()[0]) / 1024, 1)
    return fields


def memory() -> dict:
    info = meminfo()
    current = read_mib("/sys/fs/cgroup/memory.current")
    total, available = info.get("MemTotal"), info.get("MemAvailable")
    return {
        "currentMib": current if current is not None else round(total - available, 1),
        "peakMib": read_mib("/sys/fs/cgroup/memory.peak"),
        "limitMib": read_mib("/sys/fs/cgroup/memory.max"),
        "memTotalMib": total,
        "memAvailableMib": available,
    }


def isolation() -> dict | None:
    """The entrypoint's fence result, with the list the filter reads on every decision."""
    try:
        report = json.loads((STATE / "isolation.json").read_text())
    except FileNotFoundError:
        return None
    try:
        lines = (DESTINATIONS / f"{report['workspace']}.txt").read_text().splitlines()
    except FileNotFoundError:
        lines = []
    # Parsed as egress_filter.approved_hosts does; a `*` line allows every host.
    approved = {line.split("#")[0].strip().lower() for line in lines} - {""}
    report["hosts"] = sorted(approved - {"*"})
    report["everySite"] = "*" in approved
    return report


def processes() -> list[tuple[str, float | None]]:
    """(name, PSS in MiB) of every process; PSS only for this user's, which include Chrome's."""
    found = []
    for entry in Path("/proc").iterdir():
        if not entry.name.isdigit():
            continue
        try:
            name = (entry / "comm").read_text().strip()
        except OSError:
            continue
        pss = None
        try:
            for line in (entry / "smaps_rollup").read_text().splitlines():
                if line.startswith("Pss:"):
                    pss = int(line.split()[1]) / 1024
                    break
        except OSError:
            pass
        found.append((name, pss))
    return found


def pressure(resource: str) -> float | None:
    try:
        line = Path(f"/proc/pressure/{resource}").read_text().splitlines()[0]
        return float(dict(part.split("=") for part in line.split()[1:])["avg10"])
    except (OSError, ValueError, KeyError, IndexError):
        return None


def oom_kills() -> int | None:
    try:
        for line in Path("/sys/fs/cgroup/memory.events").read_text().splitlines():
            name, value = line.split()
            if name == "oom_kill":
                return int(value)
    except (OSError, ValueError):
        pass
    return None


def sample() -> dict:
    found = processes()
    chrome = [pss for name, pss in found if name.startswith("chrom")]
    return {
        "at": int(time.time() * 1000),
        "memory": memory(),
        "chromeProcesses": len(chrome),
        "chromePssMib": round(sum(pss or 0 for pss in chrome), 1),
        "desktop": {name: any(found_name == name for found_name, _ in found) for name in DESKTOP},
        "oomKills": oom_kills(),
        "pressure": {"cpu": pressure("cpu"), "memory": pressure("memory")},
        "load1": os.getloadavg()[0],
        "screens": sum(1 for screen in screens.values() if screen.poll() is None),
    }


def sampler() -> None:
    while True:
        try:
            samples.append(sample())
        except Exception as error:  # a missed sample must not end the sampling
            samples.append({"at": int(time.time() * 1000), "error": type(error).__name__})
        time.sleep(SAMPLE_SECONDS)


def reach(port: int, path: str) -> str:
    try:
        urllib.request.urlopen(f"http://127.0.0.1:{port}{path}", timeout=2).close()
        return "reachable"
    except urllib.error.HTTPError:
        return "reachable"
    except OSError:
        return "refused"


def gate_of(screen: int) -> int:
    """The DevTools gate's port for `screen`."""
    return 9223 if screen == 0 else 9240 + screen


def devtools_reach(screen: int) -> dict:
    return {
        "chrome": reach(9222 if screen == 0 else 9230 + screen, "/json/version"),
        "gate": reach(gate_of(screen), "/json/version"),
    }


def start_screen(screen: int, url: str) -> bool:
    """Starts extra `screen` on `url` unless its Chrome runs. Whether it started now."""
    running = screens.get(screen)
    if running and running.poll() is None:
        return False
    screens[screen] = subprocess.Popen(
        ["/opt/workspace/screen.sh", str(screen), url],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    return True


def open_screen(url: str) -> dict | None:
    """Opens one more screen on `url`, or None once the filter has no port left for one."""
    with opening:
        free = next((n for n in range(1, MAX_SCREENS + 1) if n not in screens), None)
        if free is None:
            return None
        start_screen(free, url)
        return {"screens": len(screens)}


def ready_screen(screen: int, blank: bool) -> tuple[int, dict]:
    """Has extra `screen` running, with only a blank page on it when `blank`."""
    with readying[screen]:
        with opening:
            started = start_screen(screen, "about:blank")
        deadline = time.monotonic() + SCREEN_START_SECONDS
        while True:
            try:
                if pages_on(screen):
                    break
            except (OSError, ValueError):
                pass
            if time.monotonic() > deadline or screens[screen].poll() is not None:
                return 503, {"error": "The screen's browser didn't start"}
            time.sleep(0.2)
        if blank and not started:
            try:
                blank_screen(screen)
            except (OSError, ValueError) as error:
                return 502, {"error": f"The screen couldn't be cleared: {error}"}
        return 200, {"screen": screen, "started": started}


def ask_gate(screen: int, path: str, method: str = "GET") -> bytes:
    request = urllib.request.Request(f"http://127.0.0.1:{gate_of(screen)}{path}", method=method)
    with urllib.request.urlopen(request, timeout=5) as response:
        return response.read()


def pages_on(screen: int) -> list[dict]:
    """The pages `screen`'s browser has open, the one in front first."""
    targets = json.loads(ask_gate(screen, "/json/list"))
    return [target for target in targets if target.get("type") == "page"]


def blank_screen(screen: int) -> None:
    """Opens a blank page on `screen` and closes every other one, its history with it."""
    left = pages_on(screen)
    page = json.loads(ask_gate(screen, "/json/new?about:blank", "PUT"))
    for each in left:
        try:
            ask_gate(screen, f"/json/close/{each['id']}")
        except urllib.error.HTTPError:
            pass  # It closed by itself, or with the page that opened it.
    deadline = time.monotonic() + 10
    while [each["id"] for each in pages_on(screen)] != [page["id"]]:
        if time.monotonic() > deadline:
            raise ValueError("an earlier page is still open")
        time.sleep(0.1)


def filter_decision(host: str, offset: int) -> str | None:
    """The filter's first decision for `host` logged past `offset`, waiting briefly for the pipe."""
    deadline = time.monotonic() + 3
    while True:
        with (STATE / "decisions.jsonl").open() as log:
            log.seek(offset)
            for line in log:
                try:
                    entry = json.loads(line)
                except ValueError:
                    continue
                if entry.get("host") == host:
                    return entry.get("decision")
        if time.monotonic() > deadline:
            return None
        time.sleep(0.1)


def page_url(url: str) -> str | None:
    """`url` when it is an https page on an exact host name, with no credentials or port."""
    try:
        parts = urllib.parse.urlsplit(url)
        port = parts.port
    except ValueError:
        return None
    if parts.scheme != "https" or parts.username or parts.password or port is not None:
        return None
    if not HOST.match(parts.hostname or ""):
        return None
    return urllib.parse.urlunsplit(("https", parts.hostname, parts.path or "/", parts.query, ""))


def reach_host(host: str) -> tuple[int, dict]:
    """Loads https://<host>/, as `reach_url` does."""
    return reach_url(f"https://{host}/")


def reach_url(url: str) -> tuple[int, dict]:
    """Loads the page at `url` through the filter, as the browser user, and asks the filter's log
    what it decided for its host. Nothing here writes the approved sites."""
    host = urllib.parse.urlsplit(url).hostname or ""
    offset = (STATE / "decisions.jsonl").stat().st_size
    opener = urllib.request.build_opener(
        urllib.request.ProxyHandler({"https": LOAD_FILTER}),
        urllib.request.HTTPSHandler(context=ssl.create_default_context(cafile=FILTER_CA)),
    )
    result: dict = {"host": host}
    # Marked as a page load, as Chrome marks one, so the filter reports a refusal as a navigation.
    # Redirects keep the marks.
    page_load = urllib.request.Request(
        url,
        headers={
            "Sec-Fetch-Mode": "navigate",
            "Sec-Fetch-Dest": "document",
            "Sec-Fetch-Site": "none",
            "Sec-Fetch-User": "?1",
        },
    )
    try:
        with opener.open(page_load, timeout=20) as response:
            result["status"] = response.status
    except urllib.error.HTTPError as error:
        result["status"] = error.code
    except OSError as error:
        result["error"] = str(error)
    decision = filter_decision(host, offset)
    if decision is None:
        return 502, {
            "host": host,
            "error": "The filter logged no decision for this host",
            "requestError": result.get("error"),
        }
    return 200, result | {"decision": decision}


SCREEN = {"width": 1280, "height": 800}
# The keys a bot may press, as xdotool names them: editing and moving, never a window manager's.
KEYS = {
    "Return", "Tab", "Escape", "BackSpace", "Delete", "space",
    "Up", "Down", "Left", "Right", "Page_Up", "Page_Down", "Home", "End",
    "shift+Tab", "ctrl+a", "ctrl+c", "ctrl+v", "ctrl+x", "ctrl+z",
}  # fmt: skip
# Where a bot's screen may be. A click into the address bar can still reach chrome:// or file://
# pages, so an action that lands anywhere else is undone, and nothing there is read.
WEB = ("https:", "http:")
MAX_TYPED = 500
MAX_SCROLL = 10
# The most of the accessibility tree a read returns, in characters.
MAX_READ = 8000
SETTLE_SECONDS = 15
SCREEN_START_SECONDS = 30
# The computer's own ports, which no screen may open.
OWN_PORTS = {
    8080, 8081, 8083, 8085, 8090, 8092, 9222, 9223,
    *range(5901, 5902 + MAX_SCREENS), *range(6081, 6082 + MAX_SCREENS),
    *range(8101, 8101 + MAX_SCREENS), *range(9231, 9231 + MAX_SCREENS),
    *range(9241, 9241 + MAX_SCREENS),
}  # fmt: skip


class DevTools:
    """One session with the page in front on `screen`, through its DevTools gate."""

    def __init__(self, screen: int) -> None:
        gate = ("127.0.0.1", gate_of(screen))
        page = next(iter(pages_on(screen)), None)
        if page is None:
            raise ConnectionError("The screen's browser has no page open")
        path = urllib.parse.urlsplit(page["webSocketDebuggerUrl"]).path
        self.socket = socket.create_connection(gate, timeout=SETTLE_SECONDS)
        self.ws = WSConnection(ConnectionType.CLIENT)
        self.events: deque = deque()
        self.sent = 0
        self.socket.sendall(self.ws.send(Request(host=f"{gate[0]}:{gate[1]}", target=path)))
        if not isinstance(self.event(), AcceptConnection):
            raise ConnectionError("DevTools refused the session")

    def event(self):
        while not self.events:
            data = self.socket.recv(65536)
            if not data:
                raise ConnectionError("DevTools closed the session")
            self.ws.receive_data(data)
            self.events.extend(self.ws.events())
        return self.events.popleft()

    def call(self, method: str, **params) -> dict:
        self.sent += 1
        message = json.dumps({"id": self.sent, "method": method, "params": params})
        self.socket.sendall(self.ws.send(TextMessage(data=message)))
        text = ""
        while True:
            event = self.event()
            if isinstance(event, Ping):
                self.socket.sendall(self.ws.send(event.response()))
            elif isinstance(event, CloseConnection):
                raise ConnectionError("DevTools closed the session")
            elif isinstance(event, TextMessage):
                text += event.data
                if not event.message_finished:
                    continue
                answer, text = json.loads(text), ""
                if answer.get("id") != self.sent:
                    continue
                if "error" in answer:
                    raise ValueError(answer["error"].get("message", "DevTools refused"))
                return answer.get("result", {})

    def evaluate(self, expression: str):
        result = self.call("Runtime.evaluate", expression=expression, returnByValue=True)
        return result.get("result", {}).get("value")

    def page(self) -> dict:
        return {"url": self.evaluate("location.href"), "title": self.evaluate("document.title")}

    def close(self) -> None:
        self.socket.close()


def settle(devtools: DevTools) -> None:
    """Waits until the page has loaded, or gives up quietly: a slow page is still on screen."""
    deadline = time.monotonic() + SETTLE_SECONDS
    while time.monotonic() < deadline and devtools.evaluate("document.readyState") != "complete":
        time.sleep(0.2)


def accessible_text(devtools: DevTools) -> str:
    """The page's accessibility tree as one line per named node, the way a screen reader reads it."""
    nodes = devtools.call("Accessibility.getFullAXTree").get("nodes", [])
    lines = []
    for node in nodes:
        if node.get("ignored"):
            continue
        role = node.get("role", {}).get("value", "")
        name = str(node.get("name", {}).get("value", "")).strip()
        if name and role not in ("none", "generic", "InlineTextBox", "StaticText"):
            lines.append(f"{role}: {name}")
        elif name and role == "StaticText":
            lines.append(name)
    return "\n".join(lines)[:MAX_READ]


def xdotool(screen: int, *args: str) -> None:
    subprocess.run(
        ["xdotool", *args],
        check=True,
        timeout=30,
        capture_output=True,
        env={**os.environ, "DISPLAY": f":{screen}"},
    )


def is_int(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def screen_url(value) -> str | None:
    """Public HTTPS or a development server on this computer's loopback."""
    if not isinstance(value, str):
        return None
    try:
        parts = urllib.parse.urlsplit(value)
        port = parts.port
    except ValueError:
        return None
    if parts.scheme == "http" and parts.hostname in ("127.0.0.1", "localhost"):
        if parts.username is not None or parts.password is not None or not port or port < 1024:
            return None
        if port in OWN_PORTS:
            return None
        return urllib.parse.urlunsplit(("http", f"{parts.hostname}:{port}", parts.path or "/", parts.query, parts.fragment))
    return page_url(value)


def parse_action(action) -> dict | str:
    """The action when it is one of the bounded few, or why not."""
    if not isinstance(action, dict):
        return "send one action as a JSON object"
    kind = action.get("kind")
    if kind == "navigate":
        url = screen_url(action.get("url"))
        return {"kind": kind, "url": url} if url else "navigate takes an http or https page"
    if kind == "click":
        x, y = action.get("x"), action.get("y")
        if is_int(x) and is_int(y) and 0 <= x < SCREEN["width"] and 0 <= y < SCREEN["height"]:
            return {"kind": kind, "x": x, "y": y}
        return f"click takes whole x and y on the {SCREEN['width']}×{SCREEN['height']} screen"
    if kind == "type":
        text = action.get("text")
        if isinstance(text, str) and 0 < len(text) <= MAX_TYPED and text.isprintable():
            return {"kind": kind, "text": text}
        return f"type takes up to {MAX_TYPED} printable characters"
    if kind == "key":
        return {"kind": kind, "key": action["key"]} if action.get("key") in KEYS else "no such key"
    if kind == "scroll":
        direction, amount = action.get("direction"), action.get("amount", 3)
        if direction in ("up", "down") and is_int(amount) and 1 <= amount <= MAX_SCROLL:
            return {"kind": kind, "direction": direction, "amount": amount}
        return f"scroll takes up or down, and an amount from 1 to {MAX_SCROLL}"
    if kind == "read":
        return {"kind": kind}
    return "no such action"


def act(screen: int, sent) -> tuple[int, dict]:
    """Does one bounded action on `screen`, then reports the page it shows. Browser actions go
    through the DevTools gate; keys, clicks and scrolls land on the display, as a person's would."""
    action = parse_action(sent)
    if isinstance(action, str):
        return 400, {"error": action}
    try:
        devtools = DevTools(screen)
    except (OSError, ValueError) as error:
        return 503, {"error": f"The screen's browser can't be reached: {error}"}
    try:
        kind = action["kind"]
        result: dict = {}
        if kind == "navigate":
            host = urllib.parse.urlsplit(action["url"]).hostname or ""
            offset = (STATE / "decisions.jsonl").stat().st_size
            navigated = devtools.call("Page.navigate", url=action["url"])
            settle(devtools)
            if host not in ("localhost", "127.0.0.1"):
                result["decision"] = filter_decision(host, offset)
            if navigated.get("errorText"):
                result["error"] = navigated["errorText"]
        elif kind == "click":
            xdotool(screen, "mousemove", str(action["x"]), str(action["y"]), "click", "1")
        elif kind == "type":
            xdotool(screen, "type", "--delay", "20", "--", action["text"])
        elif kind == "key":
            xdotool(screen, "key", action["key"])
        elif kind == "scroll":
            button = "4" if action["direction"] == "up" else "5"
            xdotool(screen, "click", "--repeat", str(action["amount"]), button)
        if kind in ("click", "key"):
            # A click or Return may start a page load; the report waits for it.
            time.sleep(0.5)
            settle(devtools)
        page = devtools.page()
        url = str(page.get("url") or "")
        if url != "about:blank" and not url.startswith(WEB):
            devtools.call("Page.navigate", url="about:blank")
            settle(devtools)
            closed = f"That reached {url[:100]}, outside the web, so it was closed"
            return 200, devtools.page() | {"error": closed}
        if kind == "read":
            result["text"] = accessible_text(devtools)
        return 200, page | result
    except (OSError, ValueError, subprocess.SubprocessError) as error:
        return 502, {"error": f"The action failed: {error}"}
    finally:
        devtools.close()


def on_screen(screen: int) -> tuple[int, dict]:
    try:
        devtools = DevTools(screen)
    except (OSError, ValueError) as error:
        return 503, {"error": f"The screen's browser can't be reached: {error}"}
    try:
        return 200, devtools.page()
    finally:
        devtools.close()


def devtools_ready() -> bool:
    try:
        # Only the gate's user may reach Chrome's own port once the fence applies.
        with urllib.request.urlopen("http://127.0.0.1:9223/json/version", timeout=2) as response:
            return response.status == 200
    except OSError:
        return False


def screen_in(query: dict[str, list[str]]) -> int | None:
    """The screen a request names, 0 when it names none, or None when there is no such screen."""
    named = query.get("screen", ["0"])[0]
    return int(named) if re.fullmatch(r"[0-9]", named) and int(named) <= MAX_SCREENS else None


class Control(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        url = urllib.parse.urlsplit(self.path)
        screen = screen_in(urllib.parse.parse_qs(url.query))
        if self.path == "/ready":
            ready = devtools_ready()
            self.send(200 if ready else 503, {"ready": ready})
        elif self.path == "/decisions":
            self.send(200, (STATE / "decisions.jsonl").read_text(), "application/x-ndjson")
        elif self.path == "/isolation":
            report = isolation()
            self.send(200 if report else 404, report or {"error": "no isolation report"})
        elif self.path == "/memory":
            self.send(200, memory())
        elif self.path == "/bypass":
            self.send(200, bypass())
        elif self.path == "/samples":
            self.send(200, list(samples))
        elif self.path == "/sandbox":
            self.send(200, (BROWSER_STATE / "sandbox.json").read_text(), "application/json")
        elif url.path == "/devtools-reach" and screen is not None:
            self.send(200, devtools_reach(screen))
        elif url.path == "/page" and screen is not None:
            self.send(*on_screen(screen))
        elif self.path == "/screens":
            self.send(
                200,
                [{"display": n, "alive": s.poll() is None} for n, s in sorted(screens.items())],
            )
        else:
            self.send(404, {"error": "not found"})

    def do_POST(self) -> None:
        url = urllib.parse.urlsplit(self.path)
        query = urllib.parse.parse_qs(url.query)
        target = query.get("url", [""])[0]
        screen = screen_in(query)
        if url.path == "/act" and "screen" in query and screen is not None:
            length = int(self.headers.get("content-length") or 0)
            try:
                sent = json.loads(self.rfile.read(min(length, 4096)) or b"null")
            except ValueError:
                sent = None
            self.send(*act(screen, sent))
        elif url.path == "/screens" and screen:
            self.send(*ready_screen(screen, query.get("blank") == ["1"]))
        elif url.path == "/screens" and target.startswith("https://"):
            opened = open_screen(target)
            if opened is None:
                self.send(409, {"error": f"at most {MAX_SCREENS} extra screens"})
            else:
                self.send(200, opened)
        elif url.path == "/reach" and "url" in query:
            page = page_url(target)
            if page:
                self.send(*reach_url(page))
            else:
                self.send(400, {"error": "not an https page on an exact host name"})
        elif url.path == "/reach":
            host = query.get("host", [""])[0]
            if HOST.match(host):
                self.send(*reach_host(host))
            else:
                self.send(400, {"error": "not an exact host name"})
        else:
            self.send(404, {"error": "not found"})

    def end_headers(self) -> None:
        # Each connection serves one request. Without saying so, the Worker may send the next
        # request down a connection this side has closed, and that request is lost.
        self.send_header("connection", "close")
        super().end_headers()

    def send(self, status: int, body, content_type: str = "application/json") -> None:
        data = (body if isinstance(body, str) else json.dumps(body)).encode()
        self.send_response(status)
        self.send_header("content-type", content_type)
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_args) -> None:
        pass


threading.Thread(target=sampler, daemon=True).start()
ThreadingHTTPServer(("0.0.0.0", 8081), Control).serve_forever()
