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
