"""The board script: what the model writes and the browser draws.

The model streams one JSON step per line. Each line is checked on its own, so a
step can be spoken while later ones are still being written, and a bad step is
skipped without losing the rest of the lesson.
"""

import json
import re
from collections.abc import Iterable
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, ValidationError

ElementId = Annotated[str, Field(pattern=r"^[a-z][a-z0-9_-]*$", max_length=40)]

# LaTeX in a label: $...$, $$...$$, \(...\) or \[...\].
# The page has the same rule (web/src/markup.ts).
_FORMULA = re.compile(
    r"\\\$|\$\$[^$]+\$\$|\\\(.+?\\\)|\\\[.+?\\\]|\$(?!\s)(?:\\.|[^$\\])+(?<!\s)\$(?!\d)"
)
LONGEST_WITH_LATEX = 300


def _written(longest: int) -> AfterValidator:
    """Limits what is written on the board. LaTeX is long for what it draws, so it counts as 1."""

    def check(text: str) -> str:
        # JSON reads the \f of \frac and the \t of \times as control characters
        if re.search(r"[\x00-\x1f]", text) and re.search(r"[$\\]", text):
            raise ValueError("write each backslash of LaTeX twice in JSON, such as \\\\frac")
        if len(_FORMULA.sub("x", text)) > longest:
            raise ValueError(f"should have at most {longest} characters besides LaTeX")
        return text

    return AfterValidator(check)


Label = Annotated[str, Field(min_length=1, max_length=LONGEST_WITH_LATEX), _written(60)]


class _Action(BaseModel):
    model_config = ConfigDict(extra="forbid")
    cue: str | None = None


class Diagram(_Action):
    """Starts a new drawing below the last one, which stays as it is."""

    op: Literal["diagram"]
    title: Label


class Box(_Action):
    op: Literal["box"]
    id: ElementId
    label: Label
    kind: Literal["service", "db", "cache", "queue", "client", "external"] = "service"


class Arrow(_Action):
    op: Literal["arrow"]
    id: ElementId | None = None
    # "from" is a Python keyword, so the field needs an alias
    source: ElementId = Field(alias="from")
    to: ElementId
    label: Label | None = None
    style: Literal["solid", "dashed"] = "solid"


class Note(_Action):
    op: Literal["note"]
    text: Annotated[str, Field(min_length=1, max_length=LONGEST_WITH_LATEX), _written(120)]
    near: ElementId


class Group(_Action):
    op: Literal["group"]
    id: ElementId
    label: Label
    members: Annotated[list[ElementId], Field(min_length=1)]


class Highlight(_Action):
    op: Literal["highlight"]
    target: ElementId


class Underline(_Action):
    op: Literal["underline"]
    target: ElementId


class Erase(_Action):
    op: Literal["erase"]
    target: ElementId


Action = Annotated[
    Diagram | Box | Arrow | Note | Group | Highlight | Underline | Erase,
    Field(discriminator="op"),
]


class Step(BaseModel):
    model_config = ConfigDict(extra="forbid")
    say: Annotated[str, Field(min_length=1)]
    draw: list[Action] = []
    # On the first step of an answer to a follow-up question, which starts a new part of the board
    asked: str | None = None


class InvalidStep(ValueError):
    """A step that must be skipped, with the reason to log."""


def _words(text: str) -> list[str]:
    return re.findall(r"[a-z0-9]+", text.lower())


def cue_is_spoken(cue: str, say: str) -> bool:
    """Whether the cue's words appear, in order and together, in the narration."""
    wanted, spoken = _words(cue), _words(say)
    return bool(wanted) and any(
        spoken[i : i + len(wanted)] == wanted for i in range(len(spoken) - len(wanted) + 1)
    )


class StepParser:
    """Turns model output lines into steps, tracking which ids are in the diagram."""

    def __init__(self, on_board: Iterable[str] = ()) -> None:
        self.ids: set[str] = set(on_board)

    def parse(self, line: str) -> Step:
        """Validate one line. A rejected step leaves the known ids unchanged."""
        try:
            step = Step.model_validate(json.loads(line))
        except json.JSONDecodeError as error:
            raise InvalidStep(f"not JSON: {error}") from error
        except ValidationError as error:
            first = error.errors()[0]
            where = ".".join(map(str, first["loc"]))
            raise InvalidStep(f"{where}: {first['msg']}") from error

        ids = set() if step.asked else set(self.ids)
        for action in step.draw:
            self._apply(action, ids)
        self.ids = ids
        return step

    @staticmethod
    def _apply(action: Action, ids: set[str]) -> None:
        match action:
            case Box(id=new) | Group(id=new) | Arrow(id=new) if new in ids:
                raise InvalidStep(f"{action.op}: id {new!r} is already on the board")
            case Diagram():
                ids.clear()
                needed = []
            case Box():
                needed = []
            case Group(members=members):
                needed = members
            case Arrow(source=source, to=to):
                needed = [source, to]
            case Note(near=near):
                needed = [near]
            case Highlight(target=target) | Underline(target=target) | Erase(target=target):
                needed = [target]

        if missing := [element for element in needed if element not in ids]:
            raise InvalidStep(f"{action.op}: unknown id {missing[0]!r}")

        if isinstance(action, Box | Group | Arrow) and action.id:
            ids.add(action.id)
        elif isinstance(action, Erase):
            ids.discard(action.target)
