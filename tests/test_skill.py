"""The skill, the guide and the program must agree with each other."""

import json
import re
import tomllib
from pathlib import Path

import pytest

from chalk_it_up import lessons
from chalk_it_up.board_script import Box, Diagram, Note, StepParser, cue_is_spoken
from chalk_it_up.cli import COMMAND, GUIDE
from chalk_it_up.library import EXAMPLES
from chalk_it_up.stage import read_steps

ROOT = Path(__file__).parents[1]
SKILL = (ROOT / "skills/chalk-it-up/SKILL.md").read_text(encoding="utf-8")


def test_the_skill_sends_the_agent_to_the_guide():
    assert f"\n{COMMAND} guide\n" in SKILL
    assert f"allowed-tools: Bash({COMMAND} *)" in SKILL
    guide = GUIDE.read_text(encoding="utf-8")
    for command in ("start", "add", "wait", "answer"):
        assert f"{COMMAND} {command}" in guide
    # Agents cut off long output
    assert len(guide) < 20_000


def test_the_plugin_has_the_version_of_the_program():
    plugin = json.loads((ROOT / ".claude-plugin/plugin.json").read_text(encoding="utf-8"))
    project = tomllib.loads((ROOT / "pyproject.toml").read_text(encoding="utf-8"))["project"]
    assert plugin["version"] == project["version"]


def test_the_example_in_the_guide_can_be_taught():
    example = re.search(
        r"## A whole lesson\n\n```\n(.*?)\n```", GUIDE.read_text(encoding="utf-8"), re.DOTALL
    )[1]
    question, steps, advice = read_steps(example, StepParser())
    assert (question, steps) == (
        lessons.example("url-shortener")[0],
        lessons.check(lessons.example("url-shortener")[1]),
    )
    assert advice == []


@pytest.mark.parametrize("name", EXAMPLES)
def test_examples_follow_the_rules(name):
    _, script = lessons.example(name)
    steps = lessons.check(script)
    assert len(steps) == len(script)
    assert 6 <= len(steps) <= 12
    assert [a.op for a in steps[0].draw] == ["diagram"] and len(steps[0].say.split()) <= 10
    actions = [action for step in steps for action in step.draw]
    diagrams = " ".join(action.op for action in actions).split("diagram")[1:]
    assert 1 <= len(diagrams) <= 5
    assert all(3 <= diagram.split().count("box") <= 7 for diagram in diagrams)
    notes = [a for a in actions if isinstance(a, Note)]
    assert 3 <= len(notes) <= 6
    assert all(len(note.text.split()) <= 5 for note in notes)
    for step in steps:
        assert len(step.draw) <= 5
        assert sum(isinstance(a, Box) for a in step.draw) <= 2
        assert not any(isinstance(a, Diagram) for a in step.draw[1:])
        for action in step.draw:
            assert action.cue is None or cue_is_spoken(action.cue, step.say), action
