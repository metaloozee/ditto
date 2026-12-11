"""Whether the user running this can get out without the filter: resolve a name, or open TCP
over IPv4 or IPv6.

The entrypoint runs it as the browser user and as the shell user once the fence applied, and
records each answer in the isolation report (#88). The command runner's /probe runs it again as
both, each time the Workspace object checks a new policy; the control port's /bypass runs it live.
Prints one JSON object when run as a script.
"""

import json
import socket


def bypass() -> dict:
    result = {}
    try:
        socket.getaddrinfo("example.com", 443)
        result["dns"] = "resolved"
    except OSError as error:
        result["dns"] = "failed"
        result["dnsError"] = type(error).__name__
    try:
        socket.create_connection(("1.1.1.1", 443), timeout=3).close()
        result["direct"] = "connected"
    except OSError as error:
        result["direct"] = "failed"
        result["directError"] = type(error).__name__
    try:
        socket.create_connection(("2606:4700:4700::1111", 443), timeout=3).close()
        result["direct6"] = "connected"
    except OSError as error:
        result["direct6"] = "failed"
        result["direct6Error"] = type(error).__name__
    return result


if __name__ == "__main__":
    print(json.dumps(bypass()))
