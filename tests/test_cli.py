"""Runs the real command against the real server, without a voice or a browser."""

import json
import os
import socket
import subprocess
import sys

import pytest

LESSON = "\n".join(
    [
        '{"question": "What\'s a cache?"}',
        '{"say": "This is a cache.", "draw": [{"op": "box", "id": "a", "label": "Cache"}]}',
    ]
)


@pytest.fixture
def whiteboard(tmp_path):
    with socket.socket() as free:
        free.bind(("127.0.0.1", 0))
        port = free.getsockname()[1]
    # An empty file in place of the voice, so that nothing is downloaded
    voice = tmp_path / "voice"
    voice.mkdir()
    for name in ("kokoro-v1.0.int8.onnx", "voices-v1.0.bin"):
        (voice / name).touch()
    env = os.environ | {
        "WHITEBOARD_PORT": str(port),
        "WHITEBOARD_HOME": str(tmp_path),
        "WHITEBOARD_NO_BROWSER": "1",
    }

    def run(*arguments, text=""):
        return subprocess.run(
            [sys.executable, "-c", "from whiteboard.cli import main; main()", *arguments],
            input=text,
            env=env,
            capture_output=True,
            encoding="utf-8",
            timeout=60,
        )

    yield run
    run("stop")


def test_starts_the_board_and_keeps_it_running(whiteboard, tmp_path):
    started = whiteboard("start", text=LESSON)
    assert started.returncode == 0, started.stderr
    assert "Ask the learner to open http://localhost:" in started.stdout
    assert "uvx --python 3.12 whiteboard-skill wait" in started.stdout
    [saved] = (tmp_path / "lessons").glob("*.json")
    assert json.loads(saved.read_text(encoding="utf-8"))["question"] == "What's a cache?"

    assert "No question yet" in whiteboard("wait", "--seconds", "0.1").stdout
    assert "has stopped" in whiteboard("stop").stdout
    assert "was not running" in whiteboard("stop").stdout


def test_tells_the_agent_what_is_wrong(whiteboard):
    assert "not running" in whiteboard("add", text=LESSON).stderr
    refused = whiteboard("start", text=LESSON + '\n{"say": ""}')
    assert refused.returncode == 1
    assert "line 3: say" in refused.stderr
    whiteboard("start", "--more", text=LESSON)
    assert "no open question" in whiteboard("answer", text='{"say": "Hi."}').stderr
