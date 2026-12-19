"""The lessons in the menu: two examples, and the latest ones the agent wrote."""

import json
import logging
import time
from pathlib import Path

from chalk_it_up import home, lessons
from chalk_it_up.board_script import Step

EXAMPLES = ("url-shortener", "chat-app")
MAX_LESSONS = 10

log = logging.getLogger("uvicorn.error")


class Library:
    def __init__(self, folder: Path | None = None) -> None:
        self._folder = folder or home() / "lessons"

    def menu(self) -> list[dict]:
        """Every lesson, the newest first and the examples last."""
        saved = [
            {"id": path.stem, "question": question, "saved": True}
            for path, question, _ in self._saved()
        ]
        examples = [
            {"id": name, "question": lessons.example(name)[0], "saved": False} for name in EXAMPLES
        ]
        return saved[: MAX_LESSONS - len(examples)] + examples

    def load(self, lesson: str) -> list[Step]:
        """The steps of a lesson in the menu. Raises KeyError if there is none with this id."""
        if lesson in EXAMPLES:
            return lessons.check(lessons.example(lesson)[1])
        for path, _, script in self._saved():
            if path.stem == lesson:
                return lessons.check(script)
        raise KeyError(lesson)

    def save(self, question: str, steps: list[Step]) -> str:
        """Keep a lesson, in place of an older answer to the same question. Returns its id."""
        older = self._saved()
        self._folder.mkdir(parents=True, exist_ok=True)
        path = self._folder / f"{time.time_ns()}.json"
        script = [step.model_dump(by_alias=True, exclude_none=True) for step in steps]
        # Renamed once complete, so a half-written lesson is never read
        partial = path.with_suffix(".part")
        partial.write_text(
            json.dumps({"question": question, "steps": script}, ensure_ascii=False, indent=1),
            encoding="utf-8",
        )
        partial.replace(path)

        same = [old for old, asked, _ in older if asked.casefold() == question.casefold()]
        others = [old for old, _, _ in older if old not in same]
        for old in same + others[MAX_LESSONS - len(EXAMPLES) - 1 :]:
            old.unlink(missing_ok=True)
        return path.stem

    def _saved(self) -> list[tuple[Path, str, list[dict]]]:
        """Saved lessons, newest first. Their names are the times they were saved."""
        found = []
        for path in sorted(self._folder.glob("*.json"), reverse=True):
            try:
                found.append((path, *lessons.read(path)))
            except (OSError, ValueError, KeyError, TypeError) as error:
                log.warning("Cannot read the saved lesson %s: %s", path, error)
        return found
