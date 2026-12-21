"""The command runner (ADR-0015), run as root on port 8085.

Runs a bot's shell command as the `shell` user, in that bot's own folder under /work, and keeps
its output for the Workspace object to read. The fence keeps every local process off this port,
so only the Workspace object, from outside, can start, read or stop a command. A command's web
traffic goes through the filter on its own port, 8092, so what the filter refuses is the shell's.

POST   /jobs        {command, bot, timeout?, operation?} -> 201 with the job
GET    /jobs        whether a command is still running, for the idle check; `?operation=o` the job
                    sent as `o`, for a Workspace whose answer was lost, or 404 when none is kept
GET    /jobs/<id>   the job; `?wait=s` waits up to s seconds for it to end
DELETE /jobs/<id>   stops the command and its process group
GET    /probe       the bypass probe run now as the browser and the shell user, as the
                    entrypoint ran it once the fence applied; null for one that couldn't run
GET    /home/<bot>  that bot's folder as a gzipped tar with its fingerprint in x-fingerprint
                    (#90, #129); `?since=f` answers 304 when it is still f, so an unchanged
                    folder sends nothing; 204 when the bot has no folder
PUT    /home/<bot>  unpacks such a tar of that bot's folder over it, as the shell user
DELETE /home/<bot>  removes that bot's folder, for a deleted bot; 204 also when it has none
GET    /files/<bot> the regular file at `?path=p`, relative to that bot's folder, as the shell user
                    reads it (#91); 404 when there is none it can read, 413 past 100 MiB

A job is `running`, then `exited` with its exit code, `timed-out` or `killed`. The runner tracks
the foreground command and stops its process group. An explicitly detached process can outlive
that group. It cannot hold the computer open and is discarded when the instance stops.
"""

import hashlib
import json
import os
import shutil
import pwd
import re
import signal
import subprocess
import tempfile
import threading
import urllib.parse
import uuid
from collections import OrderedDict
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


WORK = Path("/work")
LOGS = Path("/run/shell")
SHELL = pwd.getpwnam("shell")
BOT = re.compile(r"^[a-z0-9][a-z0-9-]{0,62}\Z")
OPERATION = BOT
MAX_COMMAND = 2_000
MAX_TIMEOUT = 600
MAX_WAIT = 60
# How much of a long output an answer holds from its start, and from its end.
HEAD = TAIL = 15_000
# Ended jobs kept for reading, oldest dropped first.
KEEP = 50
FILTER = "http://127.0.0.1:8092"
# Only the bots' folders cross restarts. A shell profile can contain startup code or credentials.
BACKUPS = Path("/var/tmp/home-backups")
MAX_BACKUP = 4 * 1024**3
# A file to publish is copied here, root's alone, until it is sent.
PUBLISHING = Path("/var/tmp/publishing")
MAX_PUBLISHED = 100 * 1024**2
MAX_PATH = 1_000
AS_SHELL = ["setpriv", "--reuid=shell", "--regid=shell", "--init-groups"]
CA = "/ca-public/ca.pem"
PROXIES = ("HTTPS_PROXY", "HTTP_PROXY", "https_proxy", "http_proxy")
ENV = {
    "PATH": "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    "HOME": SHELL.pw_dir,
    "USER": "shell",
    "GIT_TERMINAL_PROMPT": "0",
    "LANG": "C.UTF-8",
    # Every tool reads its own variable, in either case, for the proxy and the filter's CA.
    **{name: FILTER for name in PROXIES},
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


# agent-browser drives the shared Chrome through the DevTools gate (9223),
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
    def __init__(self, command: list[str], folder: Path, timeout: int, env: dict,
                 operation: str | None) -> None:
        self.id = uuid.uuid4().hex
        # The filter files the command's refusals under the job its proxy address names.
        named = FILTER.replace("://", f"://{self.id}:@", 1)
        env = env | {name: named for name in PROXIES}
        self.operation = operation
        self.log = LOGS / f"{self.id}.log"
        self.state = "running"
        self.exit: int | None = None
        self.ended = threading.Event()
        with self.log.open("wb") as out:
            # Give the foreground job its own process group.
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
        # Clean up children still in this group.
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
        try:
            with self.log.open("rb") as output:
                size = os.fstat(output.fileno()).st_size
                truncated = size > HEAD + TAIL
                if truncated:
                    data = output.read(HEAD)
                    data += f"\n[{size - HEAD - TAIL} bytes cut]\n".encode()
                    output.seek(size - TAIL)
                    data += output.read(TAIL)
                else:
                    data = output.read(size)
        except FileNotFoundError:
            data, truncated = b"", False
        return {
            "job": self.id,
            "state": self.state,
            "exit": self.exit,
            "output": data.decode("utf-8", errors="replace"),
            "truncated": truncated,
        }


def fingerprint(bot: str) -> str:
    """Changes whenever the name, kind, size, mode, mtime or link target of a file in `bot`'s
    folder does."""
    digest = hashlib.sha256()
    for folder, dirs, files in os.walk(WORK / bot):
        dirs.sort()
        for name in [".", *sorted(dirs), *sorted(files)]:
            path = os.path.join(folder, name)
            try:
                st = os.lstat(path)
                link = os.readlink(path) if os.path.islink(path) else ""
            except OSError:
                continue
            entry = (os.path.normpath(path), st.st_mode, st.st_size, st.st_mtime_ns, link)
            digest.update(json.dumps(entry).encode() + b"\n")
    return digest.hexdigest()


def pack(bot: str) -> tuple[int, Path | str]:
    """Packs `bot`'s folder into a new archive. A file that changes while it is read is packed
    as tar finds it; the next backup, whose fingerprint differs, carries the rest."""
    BACKUPS.mkdir(mode=0o700, exist_ok=True)
    archive = BACKUPS / f"{uuid.uuid4().hex}.tar.gz"
    try:
        with archive.open("wb") as out:
            run = subprocess.run(
                [*AS_SHELL, "tar", "--create", "--gzip", "--file", "-", "--directory", str(WORK),
                 "--warning=no-file-changed", "--warning=no-file-removed",
                 # Keeps mtimes whole, or a restored folder would look changed since its backup.
                 "--format=posix",
                 # A file the shell user can't read is left out, not every file with it.
                 "--ignore-failed-read", bot],
                stdout=out, stderr=subprocess.PIPE, timeout=600,
            )
    except subprocess.TimeoutExpired:
        archive.unlink(missing_ok=True)
        return 504, "packing the working files took over 10 minutes"
    # tar exits 1 when a file changed as it was read, which still leaves a whole archive.
    if run.returncode not in (0, 1):
        archive.unlink(missing_ok=True)
        return 500, run.stderr.decode(errors="replace")[-2000:]
    if archive.stat().st_size > MAX_BACKUP:
        archive.unlink(missing_ok=True)
        return 413, f"the working files pack to more than {MAX_BACKUP} bytes"
    return 200, archive


def unpack(bot: str, source, length: int) -> tuple[int, dict]:
    """Unpacks `length` bytes of a gzipped tar from `source` over `bot`'s folder, and nothing else
    the tar may hold."""
    if not BOT.match(bot):
        return 400, {"error": "name a bot's ID"}
    if not 0 < length <= MAX_BACKUP:
        return 400, {"error": f"send a backup of 1 to {MAX_BACKUP} bytes with its length"}
    # tar's complaints go to a file, so a long one can't stall it while it is still being fed.
    with tempfile.TemporaryFile() as complaints:
        run = subprocess.Popen(
            [*AS_SHELL, "tar", "--extract", "--gzip", "--file", "-",
             "--directory", str(WORK), "--no-same-owner",
             # With the modes it had, or it would look changed since the backup.
             "--preserve-permissions", bot],
            stdin=subprocess.PIPE, stderr=complaints,
        )
        left = length
        try:
            while left > 0:
                chunk = source.read(min(left, 1 << 20))
                if not chunk:
                    break
                run.stdin.write(chunk)
                left -= len(chunk)
            run.stdin.close()
        except BrokenPipeError:
            pass
        code = run.wait()
        complaints.seek(0)
        error = complaints.read().decode(errors="replace")[-2000:]
    if code != 0 or left > 0:
        return 422, {"error": error or "the backup ended early"}
    return 200, {"fingerprint": fingerprint(bot)}


def remove(bot: str) -> None:
    """Removes `bot`'s folder with everything in it. A link in its place goes, not what it names."""
    folder = WORK / bot
    if folder.is_symlink():
        folder.unlink(missing_ok=True)
    elif folder.exists():
        shutil.rmtree(folder)


def copy_to_publish(bot: str, path: str) -> tuple[int, Path | str]:
    """Copies the regular file at `path`, from `bot`'s folder, as the shell user, so publishing
    can read nothing a bot's command couldn't. A FIFO or device is no regular file, and a path
    that leads out of the folder, by `..`, from / or through a link, names no file."""
    if not BOT.match(bot):
        return 400, "bot takes a bot's ID"
    if not 0 < len(path) <= MAX_PATH or "\0" in path:
        return 400, f"path takes up to {MAX_PATH} characters"
    folder = WORK / bot
    # The folder itself, not a link a command put in its place.
    if not folder.is_dir() or os.path.realpath(folder) != str(folder):
        return 404, "no such file"
    PUBLISHING.mkdir(mode=0o700, exist_ok=True)
    copy = PUBLISHING / uuid.uuid4().hex
    # Resolved as the shell user, following every link. One byte past the limit tells a file that
    # is too large from one that just fits.
    read = (
        'real=$(realpath -e -- "$1") && case "$real" in "$3"/*) ;; *) exit 1 ;; esac'
        ' && test -f "$real" && exec head --bytes="$2" -- "$real"'
    )
    try:
        with copy.open("wb") as out:
            run = subprocess.run(
                [*AS_SHELL, "sh", "-c", read, "sh", path, str(MAX_PUBLISHED + 1), str(folder)],
                cwd=folder, env=ENV, stdout=out, stderr=subprocess.DEVNULL, timeout=120,
            )
    except subprocess.TimeoutExpired:
        copy.unlink(missing_ok=True)
        return 504, "reading the file took over 2 minutes"
    if run.returncode != 0:
        copy.unlink(missing_ok=True)
        return 404, "no such file"
    if copy.stat().st_size > MAX_PUBLISHED:
        copy.unlink(missing_ok=True)
        return 413, f"the file is larger than {MAX_PUBLISHED} bytes"
    return 200, copy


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
        return 400, {"error": "send {command, bot}"}
    command, bot, timeout = sent.get("command"), sent.get("bot"), sent.get("timeout", MAX_TIMEOUT)
    if not isinstance(command, str) or not 0 < len(command) <= MAX_COMMAND or "\0" in command:
        return 400, {"error": f"command takes up to {MAX_COMMAND} characters"}
    if not isinstance(bot, str) or not BOT.match(bot):
        return 400, {"error": "bot takes a bot's ID"}
    if not isinstance(timeout, int) or isinstance(timeout, bool) or not 0 < timeout <= MAX_TIMEOUT:
        return 400, {"error": f"timeout takes 1 to {MAX_TIMEOUT} seconds"}
    operation = sent.get("operation")
    if operation is not None and not (isinstance(operation, str) and OPERATION.match(operation)):
        return 400, {"error": "operation takes an ID"}
    folder = WORK / bot
    folder.mkdir(mode=0o755, exist_ok=True)
    if folder.is_symlink():
        return 400, {"error": "a bot's folder cannot be a symlink"}
    os.chown(folder, SHELL.pw_uid, SHELL.pw_gid, follow_symlinks=False)
    shell = ["setpriv", "--reuid=shell", "--regid=shell", "--init-groups", "bash", "-lc", command]
    job = Job(shell, folder, timeout, {**ENV, **AGENT_BROWSER, "AGENT_BROWSER_SESSION": bot},
              operation)
    keep(job)
    return 201, job.view()


def find_operation(operation: str) -> Job | None:
    with lock:
        return next((job for job in jobs.values() if job.operation == operation), None)


def find(path: str) -> Job | None:
    match = re.fullmatch(r"/jobs/([0-9a-f]{32})", path)
    with lock:
        return jobs.get(match.group(1)) if match else None


class Runner(BaseHTTPRequestHandler):
    def do_PUT(self) -> None:
        if not self.path.startswith("/home/"):
            return self.send(404, {"error": "not found"})
        bot = self.path[len("/home/"):]
        self.send(*unpack(bot, self.rfile, int(self.headers.get("content-length") or 0)))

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
        operation = urllib.parse.parse_qs(url.query).get("operation", [""])[0]
        if url.path == "/jobs" and operation:
            job = find_operation(operation)
            return self.send(200, job.view()) if job else self.send(404, {"error": "no such job"})
        if url.path == "/jobs":
            with lock:
                running = any(not job.ended.is_set() for job in jobs.values())
            return self.send(200, {"running": running})
        if url.path == "/probe":
            return self.send(200, {user: probe_as(user) for user in ("browser", "shell")})
        if url.path.startswith("/home/"):
            since = urllib.parse.parse_qs(url.query).get("since", [""])[0]
            return self.send_home(url.path[len("/home/"):], since)
        if url.path.startswith("/files/"):
            path = urllib.parse.parse_qs(url.query).get("path", [""])[0]
            return self.send_file(url.path[len("/files/"):], path)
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
        if self.path.startswith("/home/"):
            bot = self.path[len("/home/"):]
            if not BOT.match(bot):
                return self.send(400, {"error": "name a bot's ID"})
            try:
                remove(bot)
            except OSError as error:
                return self.send(500, {"error": str(error)})
            self.send_response(204)
            self.end_headers()
            return
        job = find(self.path)
        if job is None:
            return self.send(404, {"error": "no such job"})
        job.stop("killed")
        job.ended.wait(5)
        self.send(200, job.view())

    def send_home(self, bot: str, since: str) -> None:
        if not BOT.match(bot):
            return self.send(400, {"error": "name a bot's ID"})
        folder = WORK / bot
        if folder.is_symlink() or not folder.is_dir():
            self.send_response(204)
            self.end_headers()
            return
        # Taken before packing, so a change made meanwhile makes the next one differ.
        found = fingerprint(bot)
        if since == found:
            self.send_response(304)
            self.send_header("x-fingerprint", found)
            self.end_headers()
            return
        status, archive = pack(bot)
        if not isinstance(archive, Path):
            return self.send(status, {"error": archive})
        try:
            self.send_response(200)
            self.send_header("content-type", "application/gzip")
            self.send_header("content-length", str(archive.stat().st_size))
            self.send_header("x-fingerprint", found)
            self.end_headers()
            with archive.open("rb") as packed:
                shutil.copyfileobj(packed, self.wfile, 1 << 20)
        finally:
            archive.unlink(missing_ok=True)

    def send_file(self, bot: str, path: str) -> None:
        status, copy = copy_to_publish(bot, path)
        if not isinstance(copy, Path):
            return self.send(status, {"error": copy})
        try:
            self.send_response(200)
            self.send_header("content-type", "application/octet-stream")
            self.send_header("content-length", str(copy.stat().st_size))
            self.end_headers()
            with copy.open("rb") as read:
                shutil.copyfileobj(read, self.wfile, 1 << 20)
        finally:
            copy.unlink(missing_ok=True)

    def end_headers(self) -> None:
        # Each connection serves one request. Without saying so, the Worker may send the next
        # request down a connection this side has closed, and that request is lost.
        self.send_header("connection", "close")
        super().end_headers()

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
