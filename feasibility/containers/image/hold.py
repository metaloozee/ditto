"""Who holds the screen (#86, ADR-0007), run as root, on port 8084.

Take-over hands the screen to the owner under a new control generation. Before the Workspace
object says take-over is ready it locks the DevTools gate and calls this, which records the
generation and suspends every process of the `shell` user, the user bots' shell commands run as,
so none started before take-over can observe or change the screen. Hand-back records the next
generation and lets them run again.

PUT /hold  {"generation": n, "holder": "owner" | "bot"}  -> the hold as recorded

The record is root's, so only this daemon writes it; `control.py` reads it before every action
and refuses one sent under another generation or while the owner holds the screen. Port 8084 is
fenced from every local process, so no bot on the computer can hand the screen back.
"""

import json
import os
import pwd
import signal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

RECORD = Path("/run/hold/hold.json")
SHELL = pwd.getpwnam("shell").pw_uid


def shell_processes() -> set[int]:
    """The IDs of every process the shell user runs now."""
    found = set()
    for entry in Path("/proc").iterdir():
        if not entry.name.isdigit():
            continue
        try:
            if entry.stat().st_uid == SHELL:
                found.add(int(entry.name))
        except OSError:
            continue
    return found


def signal_all(sig: int) -> None:
    """Sends `sig` to every shell process, again to any forked meanwhile, until none is new."""
    sent: set[int] = set()
    while new := shell_processes() - sent:
        for pid in new:
            try:
                os.kill(pid, sig)
            except ProcessLookupError:
                pass
        sent |= new


def record(hold: dict) -> None:
    """Records `hold` for `control.py`. Written whole and moved into place, so a reader never
    sees half of it."""
    partial = RECORD.with_suffix(".partial")
    partial.write_text(json.dumps(hold))
    partial.chmod(0o644)
    partial.replace(RECORD)


class Hold(BaseHTTPRequestHandler):
    """The Workspace object's only way to the hold."""

    def do_PUT(self) -> None:
        if self.path != "/hold":
            return self.send(404, {"error": "not found"})
        length = int(self.headers.get("content-length") or 0)
        try:
            sent = json.loads(self.rfile.read(min(length, 1024)) or b"null")
        except ValueError:
            sent = None
        generation = sent.get("generation") if isinstance(sent, dict) else None
        holder = sent.get("holder") if isinstance(sent, dict) else None
        if not isinstance(generation, int) or isinstance(generation, bool) or generation < 0:
            return self.send(400, {"error": "send a whole generation"})
        if holder not in ("owner", "bot"):
            return self.send(400, {"error": "send holder owner or bot"})
        hold = {"generation": generation, "holder": holder}
        # Recorded before the shells stop, so an action that slips past the suspension is refused.
        record(hold)
        signal_all(signal.SIGSTOP if holder == "owner" else signal.SIGCONT)
        self.send(200, hold)

    def send(self, status: int, body: dict) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_args) -> None:
        pass


RECORD.parent.mkdir(mode=0o755, exist_ok=True)
ThreadingHTTPServer(("0.0.0.0", 8084), Hold).serve_forever()
