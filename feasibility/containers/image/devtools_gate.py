"""The only way to Chrome's DevTools (#37, ADR-0007), run as the `devtools` user.

Chrome listens on 127.0.0.1:9222, and the entrypoint's fence lets only this user connect there.
This gate relays port 9223, which the Worker reaches, to it. Take-over locks the gate: every
relayed session is closed and new ones are refused until hand-back unlocks it.

POST /lock    close every session, refuse new ones  -> {"locked": true, "closed": n}
POST /unlock  accept sessions again                 -> {"locked": false}
GET  /        the current state
GET  /cookies the main screen's cookies, as CDP's Storage.getCookies reports them (#89)
PUT  /cookies sets the JSON list of cookies sent, through Storage.setCookies -> {"set": n}

The lock port (8082) is fenced from every local process, so no bot on the computer can unlock it,
and only the Workspace object reads or sets the owner's cookies there, to keep them across
instances. Bots' sessions through 9223 never can.

The gate also keeps the owner's sign-ins in the browser (ADR-0015): it reads every DevTools message
both ways, answers a cookie method or request interception with an error instead of passing it on,
and drops the events that carry raw Cookie and Set-Cookie headers. It refuses WebSocket
compression, so every message can be read. A cookie a page's own script can read is not covered.
"""

import asyncio
import json
import os
import socket
import struct
import time
import urllib.parse
import urllib.request

from wsproto import ConnectionType, WSConnection
from wsproto.events import AcceptConnection, CloseConnection, Ping, Request, TextMessage

CHROME = ("127.0.0.1", 9222)
state = {"locked": False}
sessions: set[asyncio.StreamWriter] = set()

# What no client may ask Chrome: to read, set or clear cookies, or to see requests before they go.
REFUSED = {
    "Network.getCookies",
    "Network.getAllCookies",
    "Network.setCookie",
    "Network.setCookies",
    "Network.deleteCookies",
    "Network.clearBrowserCookies",
    "Network.setRequestInterception",
    "Storage.getCookies",
    "Storage.setCookies",
    "Storage.clearCookies",
    "Storage.clearDataForOrigin",
    "Storage.clearDataForStorageKey",
    "Page.getCookies",
    "Fetch.enable",
}
# Events Chrome sends with a request's raw headers, cookies among them.
DROPPED = {
    "Network.requestWillBeSentExtraInfo",
    "Network.responseReceivedExtraInfo",
    "Network.responseReceivedEarlyHints",
}
MAX_HEAD = 16_384
MAX_MESSAGE = 64 * 1024 * 1024
# The most a PUT /cookies may send.
MAX_COOKIES_BODY = 8 * 1024 * 1024
CDP_TIMEOUT_SECONDS = 15
CHROME_START_SECONDS = 60


def browser_command(method: str, params: dict) -> dict:
    """One CDP command on Chrome's browser target, straight to 9222, which only this user reaches."""
    url = f"http://{CHROME[0]}:{CHROME[1]}/json/version"
    # The Workspace object restores cookies as soon as the instance answers, which can be before
    # Chrome does.
    deadline = time.monotonic() + CHROME_START_SECONDS
    while True:
        try:
            with urllib.request.urlopen(url, timeout=CDP_TIMEOUT_SECONDS) as answer:
                path = urllib.parse.urlsplit(json.load(answer)["webSocketDebuggerUrl"]).path
            break
        except OSError:
            if time.monotonic() > deadline:
                raise
            time.sleep(0.5)
    connection = socket.create_connection(CHROME, timeout=CDP_TIMEOUT_SECONDS)
    ws = WSConnection(ConnectionType.CLIENT)
    try:
        connection.sendall(ws.send(Request(host=f"{CHROME[0]}:{CHROME[1]}", target=path)))
        text = ""
        accepted = False
        while True:
            data = connection.recv(65536)
            if not data:
                raise ConnectionError("DevTools closed the session")
            ws.receive_data(data)
            for event in ws.events():
                if isinstance(event, AcceptConnection):
                    accepted = True
                    message = json.dumps({"id": 1, "method": method, "params": params})
                    connection.sendall(ws.send(TextMessage(data=message)))
                elif isinstance(event, Ping):
                    connection.sendall(ws.send(event.response()))
                elif isinstance(event, CloseConnection) or not accepted:
                    raise ConnectionError("DevTools refused the session")
                elif isinstance(event, TextMessage):
                    text += event.data
                    if not event.message_finished:
                        continue
                    reply, text = json.loads(text), ""
                    if reply.get("id") != 1:
                        continue
                    if "error" in reply:
                        raise ValueError(reply["error"].get("message", "DevTools refused"))
                    return reply.get("result", {})
    finally:
        connection.close()


def cookies(method: str, body: bytes) -> tuple[int, object]:
    """The main screen's cookies for GET, or sets those `body` sends for PUT."""
    if method == "GET":
        return 200, browser_command("Storage.getCookies", {}).get("cookies", [])
    try:
        sent = json.loads(body)
    except ValueError:
        sent = None
    if not isinstance(sent, list) or not all(isinstance(each, dict) for each in sent):
        return 400, {"error": "Send a JSON list of cookies"}
    browser_command("Storage.setCookies", {"cookies": sent})
    return 200, {"set": len(sent)}


class Refused(Exception):
    """The client broke the WebSocket protocol, or asked for compression."""


async def read_head(reader: asyncio.StreamReader) -> bytes:
    try:
        return await reader.readuntil(b"\r\n\r\n")
    except (asyncio.IncompleteReadError, asyncio.LimitOverrunError) as error:
        raise Refused("unreadable request") from error


def content_length(head: bytes) -> int | None:
    for line in head.decode("latin-1").split("\r\n")[1:]:
        name, _, value = line.partition(":")
        if name.strip().lower() == "content-length" and value.strip().isdigit():
            return int(value.strip())
    return None


def with_headers(head: bytes, drop: set[str], add: dict[str, str]) -> bytes:
    lines = head.decode("latin-1").split("\r\n")[:-2]
    kept = [lines[0]] + [
        line for line in lines[1:] if line.partition(":")[0].strip().lower() not in drop
    ]
    kept += [f"{name}: {value}" for name, value in add.items()]
    return ("\r\n".join(kept) + "\r\n\r\n").encode("latin-1")


async def read_frame(reader: asyncio.StreamReader) -> tuple[bool, int, bytes]:
    """One frame: whether it ends its message, its opcode and its unmasked payload."""
    first, second = await reader.readexactly(2)
    if first & 0x70:
        raise Refused("compressed or extended frame")
    length = second & 0x7F
    if length == 126:
        (length,) = struct.unpack("!H", await reader.readexactly(2))
    elif length == 127:
        (length,) = struct.unpack("!Q", await reader.readexactly(8))
    if length > MAX_MESSAGE:
        raise Refused("message too large")
    mask = await reader.readexactly(4) if second & 0x80 else b""
    payload = await reader.readexactly(length)
    if mask:
        payload = masked(payload, mask)
    return bool(first & 0x80), first & 0x0F, payload


def masked(data: bytes, mask: bytes) -> bytes:
    """`data` XORed with the repeating 4-byte `mask`, which both masks and unmasks it."""
    if not data:
        return data
    key = (mask * (len(data) // 4 + 1))[: len(data)]
    return (int.from_bytes(data, "big") ^ int.from_bytes(key, "big")).to_bytes(len(data), "big")


def frame(opcode: int, payload: bytes, to_chrome: bool) -> bytes:
    length = len(payload)
    if length < 126:
        size = bytes([length | (0x80 if to_chrome else 0)])
    elif length < 1 << 16:
        size = bytes([126 | (0x80 if to_chrome else 0)]) + struct.pack("!H", length)
    else:
        size = bytes([127 | (0x80 if to_chrome else 0)]) + struct.pack("!Q", length)
    if not to_chrome:
        return bytes([0x80 | opcode]) + size + payload
    mask = os.urandom(4)
    return bytes([0x80 | opcode]) + size + mask + masked(payload, mask)


async def messages(reader: asyncio.StreamReader):
    """Each whole message as (opcode, payload), its fragments joined; control frames as they come."""
    parts: list[bytes] = []
    kind = 0
    while True:
        fin, opcode, payload = await read_frame(reader)
        if opcode >= 0x8:
            yield opcode, payload
            continue
        if opcode:
            kind = opcode
        parts.append(payload)
        if sum(map(len, parts)) > MAX_MESSAGE:
            raise Refused("message too large")
        if fin:
            yield kind, b"".join(parts)
            parts = []


def method_of(payload: bytes) -> tuple[str | None, dict | None]:
    try:
        message = json.loads(payload)
    except ValueError:
        return None, None
    if not isinstance(message, dict):
        return None, None
    method = message.get("method")
    return (method if isinstance(method, str) else None), message


async def pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
    except (ConnectionError, OSError):
        pass
    finally:
        writer.close()


async def relay(client_reader: asyncio.StreamReader, client: asyncio.StreamWriter) -> None:
    try:
        head = await read_head(client_reader)
    except Refused:
        client.close()
        return
    try:
        chrome_reader, chrome = await asyncio.open_connection(*CHROME)
    except OSError:
        client.close()
        return
    # Checked after the connect, with no await before registering, so a /lock that ran while
    # this connection was opening still stops it.
    if state["locked"]:
        chrome.close()
        client.close()
        return
    sessions.update((client, chrome))
    try:
        if b"upgrade: websocket" in head.lower():
            # No compression, so every message can be read.
            chrome.write(with_headers(head, {"sec-websocket-extensions"}, {}))
            await chrome.drain()
            answer = await read_head(chrome_reader)
            client.write(with_headers(answer, {"sec-websocket-extensions"}, {}))
            await client.drain()
            to_client = asyncio.Lock()
            await asyncio.gather(
                from_client(client_reader, chrome, client, to_client),
                from_chrome(chrome_reader, client, to_client),
            )
        else:
            # One plain request per connection, so a later upgrade can't skip the reading above:
            # the answer is passed on whole, then both connections close.
            chrome.write(with_headers(head, {"connection", "keep-alive"}, {"Connection": "close"}))
            await chrome.drain()
            answer = await read_head(chrome_reader)
            client.write(with_headers(answer, {"connection", "keep-alive"}, {"Connection": "close"}))
            length = content_length(answer)
            if length is None:
                await pipe(chrome_reader, client)
            else:
                client.write(await chrome_reader.readexactly(length))
                await client.drain()
    except (Refused, asyncio.IncompleteReadError, ConnectionError, OSError):
        pass
    finally:
        for each in (client, chrome):
            each.close()
        sessions.difference_update((client, chrome))


async def from_client(
    reader: asyncio.StreamReader,
    chrome: asyncio.StreamWriter,
    client: asyncio.StreamWriter,
    to_client: asyncio.Lock,
) -> None:
    async for opcode, payload in messages(reader):
        if opcode in (0x1, 0x2):
            method, message = method_of(payload)
            if method in REFUSED and message is not None:
                refusal = {
                    "id": message.get("id"),
                    "error": {"code": -32000, "message": f"{method} is refused: bots can't use cookies"},
                }
                if "sessionId" in message:
                    refusal["sessionId"] = message["sessionId"]
                async with to_client:
                    client.write(frame(0x1, json.dumps(refusal).encode(), to_chrome=False))
                    await client.drain()
                continue
        chrome.write(frame(opcode, payload, to_chrome=True))
        await chrome.drain()
        if opcode == 0x8:
            return


async def from_chrome(
    reader: asyncio.StreamReader, client: asyncio.StreamWriter, to_client: asyncio.Lock
) -> None:
    async for opcode, payload in messages(reader):
        # Only an event names its method early on; a reply's result never starts with it.
        start = payload[:200]
        if opcode == 0x1 and (b"ExtraInfo" in start or b"EarlyHints" in start):
            method, _ = method_of(payload)
            if method in DROPPED:
                continue
        async with to_client:
            client.write(frame(opcode, payload, to_chrome=False))
            await client.drain()
        if opcode == 0x8:
            return


async def control(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    request = (await reader.readline()).decode(errors="replace").split()
    length = 0
    while (line := await reader.readline()) not in (b"\r\n", b"\n", b""):
        name, _, value = line.decode("latin-1").partition(":")
        if name.strip().lower() == "content-length" and value.strip().isdigit():
            length = int(value.strip())
    method, path = (request + ["", ""])[:2]
    status, body = 200, {}
    if path == "/cookies" and method in ("GET", "PUT"):
        if length > MAX_COOKIES_BODY:
            status, body = 413, {"error": "too many cookies"}
        else:
            sent = await reader.readexactly(length) if length else b""
            try:
                status, body = await asyncio.to_thread(cookies, method, sent)
            except (OSError, ValueError, KeyError) as error:
                status, body = 502, {"error": f"Chrome's cookies: {error}"}
    elif method == "POST" and path == "/lock":
        state["locked"] = True
        closed = len(sessions) // 2
        for session in list(sessions):
            session.close()
        body = {"locked": True, "closed": closed}
    elif method == "POST" and path == "/unlock":
        state["locked"] = False
        body = {"locked": False}
    elif method == "GET" and path == "/":
        body = {"locked": state["locked"], "sessions": len(sessions) // 2}
    else:
        status, body = 404, {"error": "not found"}
    data = json.dumps(body).encode()
    writer.write(
        f"HTTP/1.1 {status} {REASONS.get(status, 'Error')}\r\n"
        f"content-type: application/json\r\ncontent-length: {len(data)}\r\n"
        "connection: close\r\n\r\n".encode()
        + data
    )
    await writer.drain()
    writer.close()


REASONS = {200: "OK", 400: "Bad Request", 404: "Not Found", 413: "Too Large", 502: "Bad Gateway"}


async def main() -> None:
    gate = await asyncio.start_server(relay, "0.0.0.0", 9223)
    lock = await asyncio.start_server(control, "0.0.0.0", 8082)
    async with gate, lock:
        await asyncio.gather(gate.serve_forever(), lock.serve_forever())


asyncio.run(main())
