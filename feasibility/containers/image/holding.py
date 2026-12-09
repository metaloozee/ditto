"""Reads who holds the screen (#86) from root's record, which `hold.py` writes and no bot can.

`control.py` checks it before every screen action and `shell.py` before every command, so a
delayed one can't land after take-over or reach a screen it was not sent for.
"""

import json
from pathlib import Path

HOLD = Path("/run/hold/hold.json")


def held_from(sent) -> str | None:
    """Why an action sent under `sent`'s generation must not reach the display, or None. Read from
    root's record, which no bot can write, so a delayed action can't land after take-over."""
    try:
        hold = json.loads(HOLD.read_text())
    except FileNotFoundError:
        hold = {"generation": 0, "holder": "bot"}
    except ValueError:
        return "the screen's hold can't be read"
    generation = sent.get("generation", 0) if isinstance(sent, dict) else None
    if hold.get("holder") != "bot":
        return "the owner has taken over the screen"
    if generation != hold.get("generation"):
        return "the action was sent before the owner took over the screen"
    return None
