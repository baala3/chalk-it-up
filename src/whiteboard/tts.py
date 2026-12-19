"""Kokoro speech with word-level timestamps.

Kokoro reports when each phoneme is spoken. The pen needs to know when each
written word is spoken, so phonemes are mapped back to words here.
"""

from dataclasses import dataclass
from difflib import SequenceMatcher
from pathlib import Path

import numpy as np
import phonemizer
from kokoro_onnx import Kokoro
from numpy.typing import NDArray

LANG = "en-us"


@dataclass(frozen=True)
class WordTiming:
    word: str
    start: float
    end: float


@dataclass(frozen=True)
class Speech:
    audio: NDArray[np.float32]
    sample_rate: int
    words: list[WordTiming]

    @property
    def duration(self) -> float:
        return len(self.audio) / self.sample_rate


def align_words(
    words: list[str],
    word_phonemes: list[str],
    spoken: list[tuple[str, float, float]],
) -> list[WordTiming]:
    """Place each word in time.

    `word_phonemes` is each word phonemized alone, `spoken` the phonemes of the
    whole sentence with their times. The two differ slightly, because espeak
    merges and reduces words in context ("of the" becomes one token), so they
    are matched as sequences instead of by counting spaces.
    """
    alone = [(p, i) for i, phonemes in enumerate(word_phonemes) for p in phonemes if p != " "]
    sounds = [s for s in spoken if s[0] != " "]
    matcher = SequenceMatcher(
        None, [p for p, _ in alone], [p for p, _, _ in sounds], autojunk=False
    )

    spans: list[tuple[float, float] | None] = [None] * len(words)
    for block in matcher.get_matching_blocks():
        for offset in range(block.size):
            word = alone[block.a + offset][1]
            _, start, end = sounds[block.b + offset]
            known = spans[word]
            spans[word] = (known[0], end) if known else (start, end)

    # A word with no match of its own (bare punctuation, a swallowed "a") sits
    # where the previous word ended
    timed, cursor = [], sounds[0][1] if sounds else 0.0
    for word, span in zip(words, spans, strict=True):
        start, end = span or (cursor, cursor)
        timed.append(WordTiming(word, start, end))
        cursor = end
    return timed


class Voice:
    """Not thread-safe: espeak-ng keeps global state, so use one at a time."""

    def __init__(self, model: Path, voices: Path, name: str = "af_heart") -> None:
        self._kokoro = Kokoro(str(model), str(voices))
        if not self._kokoro.has_timings:
            raise ValueError(f"{model} does not report phoneme durations")
        self.name = name

    def speak(self, text: str, voice: str | None = None) -> Speech:
        words = text.split()
        audio, sample_rate, timings = self._kokoro.create_timed(text, voice or self.name, lang=LANG)
        alone = phonemizer.phonemize(
            words, LANG, preserve_punctuation=True, with_stress=True, strip=True
        )
        spoken = [(t.phoneme, t.start, t.end) for t in timings]
        return Speech(audio, sample_rate, align_words(words, alone, spoken))
