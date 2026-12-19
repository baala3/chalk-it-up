"""Explains things out loud while drawing them on a whiteboard in the browser."""

import os
from importlib.metadata import version
from pathlib import Path

VERSION = version("whiteboard-skill")
PORT = int(os.environ.get("WHITEBOARD_PORT", "8766"))


def home() -> Path:
    """Where the voice and the saved lessons are kept."""
    return Path(os.environ.get("WHITEBOARD_HOME") or Path.home() / ".whiteboard")
