from chalk_it_up.tts import align_words


def spoken(phonemes):
    """One phoneme every 0.1 s."""
    return [(p, i / 10, (i + 1) / 10) for i, p in enumerate(phonemes)]


def test_one_to_one():
    words = align_words(["a", "bc"], ["x", "yz"], spoken("x yz"))
    assert [(w.start, w.end) for w in words] == [(0.0, 0.1), (0.2, 0.4)]


def test_words_merged_in_context_still_get_their_own_time():
    words = align_words(["of", "the", "db"], ["ʌv", "ðə", "diːbiː"], spoken("ʌvðə diːbiː"))
    assert [w.start for w in words] == [0.0, 0.2, 0.5]


def test_silent_token_sits_after_the_previous_word():
    words = align_words(["go", "-", "on"], ["ɡoʊ", "", "ɑn"], spoken("ɡoʊ ɑn"))
    assert words[1].start == words[1].end == words[0].end
    assert words[2].start == 0.4
