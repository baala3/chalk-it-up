"""Explains things out loud while drawing them on a whiteboard in the browser."""

import os
from importlib.metadata import version
from pathlib import Path

VERSION = version("chalk-it-up")
PORT = int(os.environ.get("CHALK_IT_UP_PORT", "8766"))


def home() -> Path:
    """Where the voice and the saved lessons are kept."""
    return Path(os.environ.get("CHALK_IT_UP_HOME") or Path.home() / ".chalk-it-up")
