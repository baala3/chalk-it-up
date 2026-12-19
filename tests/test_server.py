import json
import threading
import time

import numpy as np
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from chalk_it_up.library import Library
from chalk_it_up.server import create_app
from chalk_it_up.tts import Speech, WordTiming

PAGE = {"origin": "http://localhost:8766", "host": "localhost:8766"}
BOX = {"op": "box", "id": "a", "label": "Cache", "cue": "cache"}


class FakeVoice:
    def speak(self, text: str) -> Speech:
        words = [WordTiming(word, i * 0.1, i * 0.1 + 0.1) for i, word in enumerate(text.split())]
        return Speech(np.array([0, 0.5, -2], dtype=np.float32), 24000, words)


@pytest.fixture
def library(tmp_path):
    return Library(tmp_path / "lessons")


@pytest.fixture
def agent(library):
    app = create_app(lambda report: FakeVoice(), library)
    with TestClient(app, "http://localhost", headers={"x-chalk-it-up": "1"}) as client:
        yield client


def batch(*steps, question=None, more=False):
    lines = [{"question": question}] if question else []
    return {"text": "\n".join(json.dumps(line) for line in [*lines, *steps]), "more": more}


def say(text, *draw):
    return {"say": text, "draw": list(draw)}


LESSON = batch(say("This is a cache.", BOX), question="What is a cache?")
EXPLAIN = {
    "type": "explain",
    "about": "Cache",
    "diagram": "One server",
    "question": "What if it is full?",
    "steps": [say("This is a cache.", BOX)],
}


class Page:
    """A browser page with the board open."""

    def __init__(self, socket, run=None):
        self.socket = socket
        socket.send_json({"type": "ready", "run": run})
        assert self.until("hello")

    def until(self, kind):
        """The next message of this kind, without the voice's loading notices."""
        self.passed = []
        while (message := self.socket.receive_json())["type"] != kind:
            self.passed.append(message["type"])
        return message


def test_teaches_what_the_agent_writes_and_keeps_it(agent, library):
    with agent.websocket_connect("/ws", headers=PAGE) as socket:
        page = Page(socket)
        assert agent.post("/api/start", json=LESSON).json() == {"advice": [], "open": True}
        lesson = page.until("lesson")
        assert (lesson["question"], lesson["follows"]) == ("What is a cache?", False)
        assert page.until("step")["step"]["say"] == "This is a cache."
        speech = page.until("speech")
        assert speech["step"] == 0
        assert [w["word"] for w in speech["words"]] == ["This", "is", "a", "cache."]
        assert page.until("end")["run"] == lesson["run"]
    assert library.menu()[0]["question"] == "What is a cache?"


def test_a_page_opened_later_gets_the_lesson(agent):
    assert agent.post("/api/start", json=LESSON).json()["open"] is False
    with agent.websocket_connect("/ws", headers=PAGE) as socket:
        page = Page(socket)
        run = page.until("lesson")["run"]
        page.until("end")
    # Back after a lost connection, with the lesson still on its board
    with agent.websocket_connect("/ws", headers=PAGE) as socket:
        page = Page(socket, run)
        agent.post("/api/start", json=LESSON)
        assert page.until("lesson")["run"] != run


def test_a_lesson_can_come_in_parts(agent):
    with agent.websocket_connect("/ws", headers=PAGE) as socket:
        page = Page(socket)
        first = batch(say("This is a cache.", BOX), question="Caches", more=True)
        agent.post("/api/start", json=first)
        page.until("speech")
        agent.post("/api/add", json=batch(say("Look.", {"op": "highlight", "target": "a"})))
        assert page.until("step")["step"]["say"] == "Look."
        page.until("end")
        assert "speech" in page.passed
    late = agent.post("/api/add", json=batch(say("More.")))
    assert late.status_code == 422
    assert "No lesson is waiting" in late.json()["detail"]


def test_a_batch_with_mistakes_changes_nothing_and_says_what_to_fix(agent, library):
    bad = batch(
        say("One.", BOX), say("Two.", {"op": "highlight", "target": "ghost"}), question="Caches"
    )
    refused = agent.post("/api/start", json=bad)
    assert refused.status_code == 422
    assert "line 3: highlight: unknown id 'ghost'" in refused.json()["detail"]
    assert not library.menu()[0]["saved"]

    agent.post("/api/start", json=batch(say("One.", BOX), question="Caches", more=True))
    other = {"op": "box", "id": "b", "label": "B"}
    wrong = batch(say("Two.", other), say("Three.", {"op": "underline", "target": "ghost"}))
    assert agent.post("/api/add", json=wrong).status_code == 422
    assert agent.post("/api/add", json=batch(say("Two.", other))).status_code == 200


def test_advises_on_a_cue_that_is_never_said(agent):
    steps = batch(say("Hello there.", BOX), question="Caches")
    [note] = agent.post("/api/start", json=steps).json()["advice"]
    assert "line 2: the cue 'cache'" in note


def test_a_lesson_needs_its_question(agent):
    assert "first line" in agent.post("/api/start", json=batch(say("Hi."))).json()["detail"]


def test_passes_a_question_on_and_adds_the_answer_to_the_board(agent, library):
    heard = {}

    def wait():
        heard.update(agent.get("/api/wait").json())

    with agent.websocket_connect("/ws", headers=PAGE) as socket:
        page = Page(socket)
        agent.post("/api/start", json=LESSON)
        page.until("end")
        waiting = threading.Thread(target=wait)
        waiting.start()
        time.sleep(0.3)
        socket.send_json(EXPLAIN)
        assert page.until("asked")["listening"] is True
        waiting.join(5)
        assert heard == {
            "type": "question",
            "about": "Cache",
            "diagram": "One server",
            "question": "What if it is full?",
            "last": "This is a cache.",
        }
        # Its ids can be the same as above the line
        agent.post("/api/answer", json=batch(say("Then it evicts.", BOX)))
        assert page.until("lesson")["follows"] is True
        assert page.until("step")["step"]["asked"] == "Cache: What if it is full?"
        page.until("end")
    saved = library.menu()[0]
    assert saved["question"] == "Cache: What if it is full?"
    assert len(library.load(saved["id"])) == 2


def test_a_question_waits_for_the_agent(agent):
    with agent.websocket_connect("/ws", headers=PAGE) as socket:
        page = Page(socket)
        socket.send_json(EXPLAIN)
        assert page.until("asked")["listening"] is False
        assert agent.get("/api/wait").json()["about"] == "Cache"
        assert page.until("asked")["listening"] is True
        # An agent that lost its place can hear it again
        assert agent.get("/api/wait").json()["about"] == "Cache"


def test_a_page_reloaded_before_the_answer_gets_the_whole_board(agent):
    with agent.websocket_connect("/ws", headers=PAGE) as socket:
        page = Page(socket)
        socket.send_json(EXPLAIN)
        page.until("asked")
    with agent.websocket_connect("/ws", headers=PAGE) as socket:
        page = Page(socket)
        agent.post("/api/answer", json=batch(say("Then it evicts.", BOX)))
        assert page.until("lesson")["follows"] is False
        assert page.until("step")["step"]["say"] == "This is a cache."
        assert page.until("step")["step"]["asked"]


def test_clearing_the_board_withdraws_the_question(agent):
    with agent.websocket_connect("/ws", headers=PAGE) as socket:
        page = Page(socket)
        socket.send_json(EXPLAIN)
        page.until("asked")
        socket.send_json({"type": "stop"})
        assert agent.get("/api/wait", params={"seconds": 0.2}).json() == {"type": "nothing"}
        late = agent.post("/api/answer", json=batch(say("Late.")))
        assert "no open question" in late.json()["detail"]


def test_teaches_a_lesson_from_the_menu(agent):
    with agent.websocket_connect("/ws", headers=PAGE) as socket:
        page = Page(socket)
        socket.send_text("nonsense")
        socket.send_json({"type": "teach", "lesson": "url-shortener"})
        assert "URL shortener" in page.until("lesson")["question"]
        page.until("end")
        socket.send_json({"type": "teach", "lesson": "../secrets"})
        assert page.until("error")["message"] == "That lesson is no longer saved."


def test_only_the_newest_page_is_used(agent):
    with agent.websocket_connect("/ws", headers=PAGE) as first:
        old = Page(first)
        with agent.websocket_connect("/ws", headers=PAGE) as second:
            new = Page(second)
            old.until("moved")
            agent.post("/api/start", json=LESSON)
            new.until("end")


def test_says_when_the_voice_cannot_be_loaded(library):
    def broken(report):
        raise OSError("no network")

    app = create_app(broken, library)
    with (
        TestClient(app, "http://localhost", headers={"x-chalk-it-up": "1"}) as agent,
        agent.websocket_connect("/ws", headers=PAGE) as socket,
    ):
        page = Page(socket)
        agent.post("/api/start", json=LESSON)
        assert "no network" in page.until("error")["message"]


@pytest.mark.parametrize("headers", [{"origin": "https://example.com"}, {"origin": ""}])
def test_other_websites_cannot_open_the_board(agent, headers):
    with (
        pytest.raises(WebSocketDisconnect),
        agent.websocket_connect("/ws", headers=headers) as socket,
    ):
        socket.receive_json()


def test_other_websites_cannot_act_as_the_agent(library):
    app = create_app(lambda report: FakeVoice(), library)
    with TestClient(app, "http://localhost") as website:
        assert website.post("/api/start", json=LESSON).status_code == 403
    with TestClient(app, "http://evil.example", headers={"x-chalk-it-up": "1"}) as website:
        assert website.post("/api/start", json=LESSON).status_code == 403


def heard(page):
    """The numbers of the steps that are spoken until the lesson ends, in order."""
    numbers = []
    while (message := page.socket.receive_json())["type"] != "end":
        if message["type"] == "speech":
            numbers.append(message["step"])
    return numbers


def test_a_saved_answer_starts_at_the_answer(agent, library):
    with agent.websocket_connect("/ws", headers=PAGE) as socket:
        page = Page(socket)
        page.socket.send_json(EXPLAIN | {"steps": [say("One."), say("This is a cache.", BOX)]})
        page.until("asked")
        agent.post("/api/answer", json=batch(say("It drops one."), say("The oldest.")))
        assert page.until("lesson")["start"] == 2
        assert heard(page) == [2, 3]

        socket.send_json({"type": "teach", "lesson": library.menu()[0]["id"]})
        lesson = page.until("lesson")
        assert (lesson["start"], lesson["follows"]) == (2, False)
        assert page.until("step")["step"]["say"] == "One."
        # What it builds on is spoken last, so it does not hold up the answer
        assert heard(page) == [2, 3, 0, 1]

        socket.send_json({"type": "teach", "lesson": "chat-app"})
        assert page.until("lesson")["start"] == 0


def test_steps_the_page_has_no_voice_for_are_spoken_after_an_answer(agent):
    with agent.websocket_connect("/ws", headers=PAGE) as socket:
        page = Page(socket)
        steps = [say("One."), say("Two."), say("This is a cache.", BOX)]
        socket.send_json(EXPLAIN | {"steps": steps, "unheard": [1, 99]})
        page.until("asked")
        agent.post("/api/answer", json=batch(say("It drops one.")))
        assert heard(page) == [3, 1]
