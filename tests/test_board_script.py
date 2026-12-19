import json

import pytest

from chalk_it_up.board_script import InvalidStep, StepParser, cue_is_spoken


def step(*draw, say="The client talks to the API."):
    return json.dumps({"say": say, "draw": list(draw)})


CLIENT = {"op": "box", "id": "client", "label": "Client", "cue": "client"}
API = {"op": "box", "id": "api", "label": "API server", "cue": "API"}


def test_accepts_boxes_and_an_arrow_between_them():
    parser = StepParser()
    parsed = parser.parse(step(CLIENT, API, {"op": "arrow", "from": "client", "to": "api"}))
    assert [a.op for a in parsed.draw] == ["box", "box", "arrow"]
    assert parser.ids == {"client", "api"}


def test_ids_persist_across_steps():
    parser = StepParser()
    parser.parse(step(CLIENT))
    parser.parse(step({"op": "highlight", "target": "client"}))


@pytest.mark.parametrize(
    ("line", "reason"),
    [
        ("{oops", "not JSON"),
        (json.dumps({"draw": []}), "say"),
        (step({"op": "box", "id": "db"}), "label"),
        (step({"op": "spiral", "target": "client"}), "draw"),
        (step({"op": "arrow", "from": "client", "to": "ghost"}), "ghost"),
        (step(CLIENT), "already on the board"),
        (step({"op": "box", "id": "db", "label": "DB", "x": 10}), "x"),
    ],
)
def test_rejects_bad_steps(line, reason):
    with pytest.raises(InvalidStep, match=reason):
        StepParser(on_board=["client"]).parse(line)


def test_rejected_step_adds_no_ids():
    parser = StepParser()
    with pytest.raises(InvalidStep):
        parser.parse(step(CLIENT, {"op": "highlight", "target": "ghost"}))
    assert parser.ids == set()


def test_erased_ids_can_be_reused_but_not_referenced():
    parser = StepParser(on_board=["client"])
    parser.parse(step({"op": "erase", "target": "client"}))
    with pytest.raises(InvalidStep):
        parser.parse(step({"op": "underline", "target": "client"}))
    parser.parse(step(CLIENT))


def test_cue_must_be_whole_spoken_words():
    assert cue_is_spoken("API", "our API, obviously")
    assert cue_is_spoken("load balancer", "Add a load balancer.")
    assert not cue_is_spoken("cache", "caching helps")
    assert not cue_is_spoken("", "anything")


def test_arrow_with_an_id_can_be_erased():
    parser = StepParser(on_board=["client", "api"])
    parser.parse(step({"op": "arrow", "id": "call", "from": "client", "to": "api"}))
    parser.parse(step({"op": "erase", "target": "call"}))
    assert parser.ids == {"client", "api"}


def test_a_new_diagram_frees_the_ids_of_the_last_one():
    parser = StepParser(on_board=["client", "api"])
    parser.parse(step({"op": "diagram", "title": "Many servers"}, CLIENT))
    assert parser.ids == {"client"}
    with pytest.raises(InvalidStep, match="api"):
        parser.parse(step({"op": "highlight", "target": "api"}))
