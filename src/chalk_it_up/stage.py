"""The one lesson being taught: the agent writes its steps, and the browser draws them."""

import asyncio
import base64
import json
import logging
import time
import uuid
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from typing import TYPE_CHECKING, Annotated, Protocol

import numpy as np
from fastapi import WebSocket
from pydantic import BaseModel, Field, StringConstraints

from chalk_it_up.board_script import (
    LONGEST_WITH_LATEX,
    InvalidStep,
    Step,
    StepParser,
    cue_is_spoken,
)
from chalk_it_up.library import Library

if TYPE_CHECKING:
    # Slow to import, so it is left to the thread that loads the voice
    from chalk_it_up.tts import Speech

MAX_QUESTION = 500
# An agent that said there was more to come, and then went quiet
MORE_WITHIN = 180
# Reloading the page also closes it for a moment
CLOSED_AFTER = 60
NEVER_OPENED_AFTER = 600

log = logging.getLogger("uvicorn.error")


class Speaker(Protocol):
    def speak(self, text: str) -> "Speech": ...


# Loads the voice, and reports how that is going in words for the learner
MakeVoice = Callable[[Callable[[str], None]], Speaker]


class Refused(ValueError):
    """A request from the agent that cannot be done, with what it should do instead."""


class FollowUp(BaseModel):
    """A question about something on the board."""

    # What the learner pointed at, and the title of the diagram it is in
    about: Annotated[str, Field(min_length=1, max_length=LONGEST_WITH_LATEX)]
    diagram: Annotated[str, Field(max_length=LONGEST_WITH_LATEX)] = ""
    question: Annotated[str, StringConstraints(strip_whitespace=True, max_length=MAX_QUESTION)] = ""
    # Everything taught so far
    steps: Annotated[list[Step], Field(min_length=1, max_length=300)]
    # The numbers of those steps whose voice the page does not have
    unheard: Annotated[list[int], Field(max_length=300)] = []

    @property
    def name(self) -> str:
        return f"{self.about}: {self.question}" if self.question else f"More about {self.about}"


class Lesson:
    def __init__(
        self,
        question: str,
        steps: Sequence[Step] = (),
        start: int = 0,
        follows: bool = False,
        earlier: Sequence[int] = (),
    ) -> None:
        self.run = uuid.uuid4().hex
        self.question = question
        self.steps = list(steps)
        # The step to teach first. Those before it are what it builds on
        self.start = start
        # Whether the page already has the steps before the start on its board
        self.follows = follows
        # Steps before the start that need a voice too, in case the learner goes back to them
        self.earlier = [number for number in earlier if 0 <= number < start]
        # In the order they are needed: from the start to the end, and then the earlier ones
        self.speeches: list[tuple[int, Speech]] = []
        self.ended = False
        self.problem = ""
        self.parser = StepParser()
        self._changed = asyncio.Event()

    def notify(self) -> None:
        self._changed.set()
        self._changed = asyncio.Event()

    async def change(self) -> None:
        await self._changed.wait()

    def whole(self) -> "Lesson":
        """The same lesson for a page that has none of it on its board."""
        lesson = Lesson(self.question, self.steps, self.start, earlier=range(self.start))
        lesson.ended = self.ended
        lesson.parser = self.parser
        return lesson

    @property
    def unspoken(self) -> int | None:
        """The number of the next step to speak, if there is one yet."""
        spoken = len(self.speeches)
        left = len(self.steps) - self.start
        if spoken < left:
            return self.start + spoken
        if self.ended and spoken - left < len(self.earlier):
            return self.earlier[spoken - left]
        return None


def last_answer(steps: Sequence[Step]) -> int:
    """Where the answer to the last follow-up question starts, or 0 if there was none."""
    return max((number for number, step in enumerate(steps) if step.asked), default=0)


def read_steps(text: str, parser: StepParser) -> tuple[str, list[Step], list[str]]:
    """The question, if the first line has one, the steps, and advice. All steps must be valid."""
    question, steps, advice, wrong = "", [], [], []
    for number, line in enumerate(text.splitlines(), 1):
        if not line.strip() or line.startswith("```"):
            continue
        if not steps and not question and not wrong:
            try:
                head = json.loads(line)
            except json.JSONDecodeError:
                head = None
            if isinstance(head, dict) and head.keys() == {"question"}:
                question = str(head["question"]).strip()[:MAX_QUESTION]
                continue
        try:
            # Only the board says where an answer starts
            step = parser.parse(line).model_copy(update={"asked": None})
        except InvalidStep as error:
            wrong.append(f"line {number}: {error}")
            continue
        steps.append(step)
        advice += [
            f"line {number}: the cue {action.cue!r} is not in what is said, so it was ignored"
            for action in step.draw
            if action.cue and not cue_is_spoken(action.cue, step.say)
        ]
    if wrong:
        raise Refused("\n".join(["Nothing was added. Fix these lines and send all again:", *wrong]))
    if not steps:
        raise Refused("There were no steps. Send one JSON step per line on standard input.")
    return question, steps, advice


def speech_message(run: str, number: int, speech: "Speech") -> dict:
    pcm = (np.clip(speech.audio, -1, 1) * 32767).astype("<i2")
    return {
        "type": "speech",
        "run": run,
        "step": number,
        "words": [{"word": w.word, "start": round(w.start, 3)} for w in speech.words],
        "sampleRate": speech.sample_rate,
        "audio": base64.b64encode(pcm.tobytes()).decode("ascii"),
    }


class Stage:
    def __init__(self, make_voice: MakeVoice, library: Library) -> None:
        self.library = library
        self.lesson: Lesson | None = None
        self.socket: WebSocket | None = None
        # A question for the agent, and the page it came from
        self._asked: tuple[FollowUp, WebSocket] | None = None
        self._waiter: object | None = None
        self._news = asyncio.Event()
        self._opened = False
        self._closed_at = time.monotonic()
        self._more: asyncio.TimerHandle | None = None
        self._speaking_task: asyncio.Task | None = None
        self._playing: asyncio.Task | None = None
        self._small: set[asyncio.Future] = set()

        # The voice is not thread-safe, so a single thread loads it and does all the speaking
        self._thread = ThreadPoolExecutor(max_workers=1, thread_name_prefix="voice")
        self.voice_status = "Getting the voice ready"
        loop = asyncio.get_running_loop()

        def report(status: str) -> None:
            loop.call_soon_threadsafe(self._voice_is, status)

        self._voice = loop.run_in_executor(self._thread, make_voice, report)
        self._voice.add_done_callback(self._voice_loaded)

    @property
    def in_use(self) -> bool:
        return self.socket is not None or self._waiter is not None

    def close(self) -> None:
        for task in (self._speaking_task, self._playing):
            if task:
                task.cancel()
        self._thread.shutdown(wait=False, cancel_futures=True)

    # What the agent asks for

    def start(self, text: str, more: bool) -> list[str]:
        question, steps, advice = read_steps(text, parser := StepParser())
        if not question:
            raise Refused('The first line must be {"question": "what the learner asked"}')
        self._asked = None
        lesson = Lesson(question)
        lesson.parser = parser
        self._put_on(lesson, steps, more)
        return advice

    def add(self, text: str, more: bool) -> list[str]:
        lesson = self.lesson
        if lesson is None or lesson.ended:
            raise Refused("No lesson is waiting for more steps. Use start, or answer.")
        # Tried on a copy, so that a refused batch leaves the ids as they were
        _, steps, advice = read_steps(text, parser := StepParser(lesson.parser.ids))
        lesson.parser = parser
        self._extend(lesson, steps, more)
        return advice

    def answer(self, text: str, more: bool) -> list[str]:
        if not self._asked:
            raise Refused("The learner has no open question. Run wait to hear the next one.")
        follow_up, asker = self._asked
        _, steps, advice = read_steps(text, parser := StepParser())
        steps[0] = steps[0].model_copy(update={"asked": follow_up.name})
        lesson = Lesson(
            follow_up.name,
            follow_up.steps,
            start=len(follow_up.steps),
            follows=True,
            earlier=follow_up.unheard,
        )
        lesson.parser = parser
        self._asked = None
        self._put_on(lesson, steps, more, whole=asker is not self.socket)
        return advice

    async def wait(self, gone: Callable, seconds: float) -> dict:
        """Until the learner asks something, or there is no point in waiting."""
        me = self._waiter = object()
        self._tell()
        deadline = time.monotonic() + seconds
        try:
            while True:
                if self._waiter is not me:
                    return {"type": "replaced"}
                if self._asked:
                    follow_up, asker = self._asked
                    # The agent may not have been listening when it was asked
                    await self._send(asker, {"type": "asked", "listening": True})
                    return {
                        "type": "question",
                        "about": follow_up.about,
                        "diagram": follow_up.diagram,
                        "question": follow_up.question,
                        "last": follow_up.steps[-1].say,
                    }
                away = time.monotonic() - self._closed_at
                if not self.socket and away > (
                    CLOSED_AFTER if self._opened else NEVER_OPENED_AFTER
                ):
                    return {"type": "closed"}
                if time.monotonic() >= deadline or await gone():
                    return {"type": "nothing"}
                news = self._news
                try:
                    await asyncio.wait_for(news.wait(), 1)
                except TimeoutError:
                    continue
        finally:
            if self._waiter is me:
                self._waiter = None

    # What the learner does

    async def connect(self, socket: WebSocket, run: str | None) -> None:
        """Show the lesson on this page, unless it has it from before a lost connection."""
        before, self.socket = self.socket, socket
        self._opened = True
        if before:
            await self._send(before, {"type": "moved"})
        await self._send(socket, {"type": "hello", "lessons": self.library.menu()})
        if self.voice_status:
            await self._send(socket, {"type": "notice", "text": self.voice_status})
        if self.lesson and not (self.lesson.run == run and self.lesson.ended):
            # Kept as it is, if the page that had the start of it is back
            self._play(self.lesson.whole() if self.lesson.follows else self.lesson)

    def disconnect(self, socket: WebSocket) -> None:
        if socket is not self.socket:
            return
        self.socket = None
        self._closed_at = time.monotonic()
        if self._playing:
            self._playing.cancel()

    def teach(self, name: str) -> None:
        """Teach a lesson from the menu. One that ends in an answer starts there."""
        self._finish()
        self._asked = None
        question = next((m["question"] for m in self.library.menu() if m["id"] == name), "")
        try:
            steps = self.library.load(name)
            start = last_answer(steps)
            lesson = Lesson(question, steps, start, earlier=range(start))
        except KeyError:
            lesson = Lesson(question)
            lesson.problem = "That lesson is no longer saved."
        lesson.ended = True
        self._play(lesson)

    async def ask(self, socket: WebSocket, follow_up: FollowUp) -> None:
        """Pass the learner's question on to the agent."""
        self._finish()
        self._halt()
        self._asked = (follow_up, socket)
        listening = self._waiter is not None
        self._tell()
        await self._send(socket, {"type": "asked", "listening": listening})

    def clear(self) -> None:
        self._finish()
        self._halt()
        self._asked = None
        self.lesson = None

    # Teaching

    def _put_on(self, lesson: Lesson, steps: list[Step], more: bool, whole: bool = False) -> None:
        self._finish()
        self._opened = self.socket is not None
        self._closed_at = time.monotonic()
        self._extend(lesson, steps, more)
        self._play(lesson.whole() if whole else lesson)

    def _extend(self, lesson: Lesson, steps: list[Step], more: bool) -> None:
        lesson.steps += steps
        if self._more:
            self._more.cancel()
        if more:
            loop = asyncio.get_running_loop()
            self._more = loop.call_later(MORE_WITHIN, self._finish)
        else:
            self._end(lesson)
        lesson.notify()

    def _finish(self) -> None:
        """No more steps will come for the lesson on the board."""
        if self._more:
            self._more.cancel()
            self._more = None
        if self.lesson and not self.lesson.ended:
            self._end(self.lesson)
            self.lesson.notify()

    def _end(self, lesson: Lesson) -> None:
        lesson.ended = True
        if not any(step.draw for step in lesson.steps):
            return
        try:
            saved = self.library.save(lesson.question, lesson.steps)
        except OSError as error:
            log.warning("The lesson could not be saved: %s", error)
            return
        if self.socket:
            message = {"type": "saved", "lesson": saved, "lessons": self.library.menu()}
            self._soon(self._send(self.socket, message))

    def _play(self, lesson: Lesson) -> None:
        self._halt()
        self.lesson = lesson
        self._speaking_task = asyncio.create_task(self._speak(lesson))
        if self.socket:
            self._playing = asyncio.create_task(self._show(self.socket, lesson))

    def _halt(self) -> None:
        for task in (self._speaking_task, self._playing):
            if task:
                task.cancel()
        self._speaking_task = self._playing = None

    async def _speak(self, lesson: Lesson) -> None:
        try:
            voice = await asyncio.shield(self._voice)
            loop = asyncio.get_running_loop()
            while True:
                number = lesson.unspoken
                if number is None:
                    if lesson.ended:
                        return
                    await lesson.change()
                    continue
                say = lesson.steps[number].say
                speech = await loop.run_in_executor(self._thread, voice.speak, say)
                lesson.speeches.append((number, speech))
                lesson.notify()
        except Exception as error:
            log.exception("The voice stopped")
            lesson.problem = f"The voice does not work: {error}"
            lesson.notify()

    async def _show(self, socket: WebSocket, lesson: Lesson) -> None:
        """Steps go ahead of their speech, so the board can leave room for what is coming."""
        run = lesson.run
        await self._send(
            socket,
            {
                "type": "lesson",
                "run": run,
                "question": lesson.question,
                "start": lesson.start,
                "follows": lesson.follows,
            },
        )
        steps = lesson.start if lesson.follows else 0
        speeches = 0
        written = False
        while True:
            if steps < len(lesson.steps):
                step = lesson.steps[steps].model_dump(by_alias=True, exclude_none=True)
                await self._send(socket, {"type": "step", "run": run, "step": step})
                steps += 1
            elif speeches < len(lesson.speeches):
                await self._send(socket, speech_message(run, *lesson.speeches[speeches]))
                speeches += 1
            elif lesson.ended and not written:
                await self._send(socket, {"type": "written", "run": run})
                written = True
            elif lesson.problem:
                await self._send(socket, {"type": "error", "run": run, "message": lesson.problem})
                return
            elif lesson.ended and lesson.unspoken is None:
                await self._send(socket, {"type": "end", "run": run})
                return
            else:
                await lesson.change()

    # Small things

    def _voice_is(self, status: str) -> None:
        self.voice_status = status
        if self.socket:
            self._soon(self._send(self.socket, {"type": "notice", "text": status}))

    def _voice_loaded(self, voice: asyncio.Future) -> None:
        if voice.cancelled():
            return
        error = voice.exception()
        self._voice_is(f"The voice could not be loaded: {error}" if error else "")

    def _tell(self) -> None:
        self._news.set()
        self._news = asyncio.Event()

    def _soon(self, work) -> None:
        task = asyncio.ensure_future(work)
        # Python forgets a task that nothing refers to
        self._small.add(task)
        task.add_done_callback(self._small.discard)

    @staticmethod
    async def _send(socket: WebSocket, message: dict) -> None:
        try:
            await socket.send_json(message)
        except Exception as error:
            # The page has gone, and its own connection will say so
            log.debug("Not sent: %s", error)
