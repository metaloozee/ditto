"""Relay Chrome's DevTools without exposing raw cookies or request interception to bots.

Display 0's Chrome is relayed at 9223. Extra screen N has its own gate at 9240+N, for this
computer only. The network fence restricts each Chrome's own port to this user. The public browser and its
whole profile live only for the lifetime of this untrusted instance.
"""

import asyncio
import json
import os
import struct
from functools import partial

MAX_SCREENS = int(os.environ["MAX_SCREENS"])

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
MAX_MESSAGE = 64 * 1024 * 1024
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


async def relay(
    chrome_port: int, client_reader: asyncio.StreamReader, client: asyncio.StreamWriter
) -> None:
    try:
        head = await read_head(client_reader)
    except Refused:
        client.close()
        return
    try:
        chrome_reader, chrome = await asyncio.open_connection("127.0.0.1", chrome_port)
    except OSError:
        client.close()
        return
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


async def main() -> None:
    gates = [await asyncio.start_server(partial(relay, 9222), "0.0.0.0", 9223)]
    for screen in range(1, MAX_SCREENS + 1):
        gates.append(
            await asyncio.start_server(partial(relay, 9230 + screen), "127.0.0.1", 9240 + screen)
        )
    await asyncio.gather(*(gate.serve_forever() for gate in gates))


asyncio.run(main())
