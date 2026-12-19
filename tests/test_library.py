import pytest

from chalk_it_up.board_script import Step
from chalk_it_up.library import MAX_LESSONS, Library

STEPS = [Step.model_validate({"say": "One.", "draw": [{"op": "box", "id": "a", "label": "A"}]})]


@pytest.fixture
def library(tmp_path):
    return Library(tmp_path / "saved")


def questions(library):
    return [lesson["question"] for lesson in library.menu() if lesson["saved"]]


def test_starts_with_two_examples(library):
    assert [lesson["id"] for lesson in library.menu()] == ["url-shortener", "chat-app"]
    for lesson in library.menu():
        assert library.load(lesson["id"])


def test_gives_back_what_was_saved(library):
    assert library.load(library.save("What is a queue?", STEPS)) == STEPS


def test_keeps_the_newest_lessons_up_to_the_limit(library, tmp_path):
    for n in range(MAX_LESSONS + 3):
        library.save(f"Question {n}", STEPS)
    assert len(library.menu()) == MAX_LESSONS
    assert questions(library) == [f"Question {n}" for n in range(12, 4, -1)]
    assert len(list((tmp_path / "saved").iterdir())) == 8


def test_a_new_answer_replaces_the_old_one(library):
    old = library.save("What is a queue?", STEPS)
    library.save("What is a cache?", STEPS)
    library.save("what is a QUEUE?", STEPS)
    assert questions(library) == ["what is a QUEUE?", "What is a cache?"]
    with pytest.raises(KeyError):
        library.load(old)


def test_a_damaged_file_does_not_hide_the_others(library, tmp_path):
    library.save("What is a queue?", STEPS)
    (tmp_path / "saved" / "1.json").write_text("{oops")
    assert questions(library) == ["What is a queue?"]


def test_only_opens_lessons_in_the_menu(library):
    with pytest.raises(KeyError):
        library.load("../../config")
