"""The command runner (ADR-0015), run as root on port 8085.

Runs a bot's shell command as the `shell` user, in that bot's own folder under /work, and keeps
its output for the Workspace object to read. The fence keeps every local process off this port,
so only the Workspace object, from outside, can start, read or stop a command. A command's web
traffic goes through the filter on its own port, 8092, so what the filter refuses is the shell's.

POST   /jobs        {command, bot, generation, timeout?} -> 201 with the job; 409 while the owner
                    holds the screen or when sent under another generation
GET    /jobs/<id>   the job; `?wait=s` waits up to s seconds for it to end
DELETE /jobs/<id>   stops the job and everything it started
GET    /probe       the bypass probe run now as the browser and the shell user, as the
                    entrypoint ran it once the fence applied; null for one that couldn't run

A job is `running`, then `exited` with its exit code, `timed-out` or `killed`. Either way nothing
it started is left running. Its answer holds the start and end of its output when it is long.
"""

import json
import os
import pwd
import re
import signal
import subprocess
import threading
import urllib.parse
import uuid
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from holding import held_from

WORK = Path("/work")
LOGS = Path("/run/shell")
SHELL = pwd.getpwnam("shell")
BOT = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}\Z")
MAX_COMMAND = 2_000
DEFAULT_TIMEOUT = 60
MAX_TIMEOUT = 600
MAX_WAIT = 60
# How much of a long output an answer holds from its start, and from its end.
HEAD = TAIL = 15_000
# Ended jobs kept for reading, oldest dropped first.
KEEP = 50
FILTER = "http://127.0.0.1:8092"
CA = "/ca-public/ca.pem"
ENV = {
    "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    "HOME": SHELL.pw_dir,
    "USER": "shell",
    "LANG": "C.UTF-8",
    # Every tool reads its own variable, in either case, for the proxy and the filter's CA.
    **{name: FILTER for name in ("HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy")},
    **{name: "localhost,127.0.0.1" for name in ("NO_PROXY", "no_proxy")},
    **{
        name: CA
        for name in (
            "SSL_CERT_FILE",
            "CURL_CA_BUNDLE",
            "GIT_SSL_CAINFO",
            "NODE_EXTRA_CA_CERTS",
            "REQUESTS_CA_BUNDLE",
        )
    },
}


# agent-browser drives the shared Chrome through the DevTools gate (9223), which take-over locks,
# each bot in a tab of its own. What a page says comes back marked, so it reads as the page's.
AGENT_BROWSER = {
    "AGENT_BROWSER_CDP": "9223",
    "AGENT_BROWSER_PIN_TAB": "1",
    "AGENT_BROWSER_CONTENT_BOUNDARIES": "1",
    "AGENT_BROWSER_NO_VERSION_CHECK": "1",
}



def probe_as(user: str) -> dict | None:
    """What probe.py finds run as `user`, or None when it didn't run or answer."""
    try:
        run = subprocess.run(
            ["setpriv", f"--reuid={user}", f"--regid={user}", "--init-groups",
             "/usr/local/bin/python3", "/opt/workspace/probe.py"],
            capture_output=True, timeout=20, check=True,
        )
        found = json.loads(run.stdout)
    except (OSError, ValueError, subprocess.SubprocessError):
        return None
    return found if isinstance(found, dict) else None

class Job:
    def __init__(self, command: list[str], folder: Path, timeout: int, env: dict) -> None:
        self.id = uuid.uuid4().hex
        self.log = LOGS / f"{self.id}.log"
        self.state = "running"
        self.exit: int | None = None
        self.ended = threading.Event()
        with self.log.open("wb") as out:
            # Its own session, so stopping it reaches everything it started.
            self.process = subprocess.Popen(
                command,
                cwd=folder,
                env=env,
                stdin=subprocess.DEVNULL,
                stdout=out,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
        threading.Thread(target=self.watch, args=(timeout,), daemon=True).start()

    def watch(self, timeout: int) -> None:
        try:
            code = self.process.wait(timeout=timeout)
            if self.state == "running":
                self.state, self.exit = "exited", code
        except subprocess.TimeoutExpired:
            self.stop("timed-out")
            self.process.wait()
        # Whatever it left running in the background ends with it.
        self.kill_group()
        self.ended.set()

    def stop(self, state: str) -> None:
        if self.state == "running":
            self.state = state
        self.kill_group()

    def kill_group(self) -> None:
        try:
            os.killpg(self.process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass

    def view(self) -> dict:
        data = self.log.read_bytes() if self.log.exists() else b""
        truncated = len(data) > HEAD + TAIL
        if truncated:
            cut = len(data) - HEAD - TAIL
            data = data[:HEAD] + f"\n[{cut} bytes cut]\n".encode() + data[-TAIL:]
        return {
            "job": self.id,
            "state": self.state,
            "exit": self.exit,
            "output": data.decode("utf-8", errors="replace"),
            "truncated": truncated,
        }


jobs: "OrderedDict[str, Job]" = OrderedDict()
lock = threading.Lock()


def keep(job: Job) -> None:
    with lock:
        jobs[job.id] = job
        ended = [each for each in jobs.values() if each.ended.is_set()]
        for old in ended[: max(0, len(jobs) - KEEP)]:
            del jobs[old.id]
            old.log.unlink(missing_ok=True)


def start(sent) -> tuple[int, dict]:
    if not isinstance(sent, dict):
        return 400, {"error": "send {command, bot, generation}"}
    command, bot, timeout = sent.get("command"), sent.get("bot"), sent.get("timeout", DEFAULT_TIMEOUT)
    if not isinstance(command, str) or not 0 < len(command) <= MAX_COMMAND or "\0" in command:
        return 400, {"error": f"command takes up to {MAX_COMMAND} characters"}
    if not isinstance(bot, str) or not BOT.match(bot):
        return 400, {"error": "bot takes a bot's ID"}
    if not isinstance(timeout, int) or isinstance(timeout, bool) or not 0 < timeout <= MAX_TIMEOUT:
        return 400, {"error": f"timeout takes 1 to {MAX_TIMEOUT} seconds"}
    held = held_from(sent)
    if held:
        return 409, {"error": held, "held": True}
    folder = WORK / bot
    folder.mkdir(mode=0o755, exist_ok=True)
    os.chown(folder, SHELL.pw_uid, SHELL.pw_gid)
    shell = ["setpriv", "--reuid=shell", "--regid=shell", "--init-groups", "bash", "-lc", command]
    job = Job(shell, folder, timeout, {**ENV, **AGENT_BROWSER, "AGENT_BROWSER_SESSION": bot})
    keep(job)
    return 201, job.view()


def find(path: str) -> Job | None:
    match = re.fullmatch(r"/jobs/([0-9a-f]{32})", path)
    with lock:
        return jobs.get(match.group(1)) if match else None


class Runner(BaseHTTPRequestHandler):
    def do_POST(self) -> None:
        if self.path != "/jobs":
            return self.send(404, {"error": "not found"})
        length = int(self.headers.get("content-length") or 0)
        try:
            sent = json.loads(self.rfile.read(min(length, 8192)) or b"null")
        except ValueError:
            sent = None
        self.send(*start(sent))

    def do_GET(self) -> None:
        url = urllib.parse.urlsplit(self.path)
        if url.path == "/probe":
            return self.send(200, {user: probe_as(user) for user in ("browser", "shell")})
        job = find(url.path)
        if job is None:
            return self.send(404, {"error": "no such job"})
        wait = urllib.parse.parse_qs(url.query).get("wait", ["0"])[0]
        try:
            seconds = min(max(float(wait), 0), MAX_WAIT)
        except ValueError:
            return self.send(400, {"error": "wait takes seconds"})
        job.ended.wait(seconds)
        self.send(200, job.view())

    def do_DELETE(self) -> None:
        job = find(self.path)
        if job is None:
            return self.send(404, {"error": "no such job"})
        job.stop("killed")
        job.ended.wait(5)
        self.send(200, job.view())

    def send(self, status: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_args) -> None:
        pass


LOGS.mkdir(mode=0o700, exist_ok=True)
ThreadingHTTPServer(("0.0.0.0", 8085), Runner).serve_forever()
