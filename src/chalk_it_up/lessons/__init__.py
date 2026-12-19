"""Example lessons, written by hand."""

import json
import logging
from pathlib import Path

from chalk_it_up.board_script import InvalidStep, Step, StepParser

_FOLDER = Path(__file__).parent

log = logging.getLogger(__name__)


def read(path: Path) -> tuple[str, list[dict]]:
    """A lesson file's question, and its steps as written, before they are checked."""
    lesson = json.loads(path.read_text(encoding="utf-8"))
    return lesson["question"], lesson["steps"]


def example(name: str) -> tuple[str, list[dict]]:
    return read(_FOLDER / f"{name}.json")


def check(script: list[dict]) -> list[Step]:
    """The valid steps. Others are left out."""
    parser = StepParser()
    steps = []
    for number, step in enumerate(script, 1):
        try:
            steps.append(parser.parse(json.dumps(step)))
        except InvalidStep as error:
            log.warning("Skipped step %d: %s", number, error)
    return steps
