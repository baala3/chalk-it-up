"""The local server between the agent, which writes lessons, and the browser, which shows them."""

import asyncio
import logging
import time
from collections.abc import AsyncIterator, Callable
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit

import uvicorn
from fastapi import FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, TypeAdapter, ValidationError

from chalk_it_up import PORT, VERSION, home
from chalk_it_up.library import Library
from chalk_it_up.models import kokoro_file
from chalk_it_up.stage import FollowUp, MakeVoice, Refused, Speaker, Stage

WEB = Path(__file__).parent / "web"
VOICE_FILES = {"kokoro-v1.0.int8.onnx": 114_119_327, "voices-v1.0.bin": 28_214_398}
# With no page open and no agent waiting
QUIT_AFTER = 15 * 60

log = logging.getLogger("uvicorn.error")


class Batch(BaseModel):
    text: str
    more: bool = False


class Ready(BaseModel):
    """A page has opened, or is back after a lost connection with a lesson still on its board."""

    type: Literal["ready"]
    run: str | None = None


class Teach(BaseModel):
    type: Literal["teach"]
    lesson: str


class Explain(FollowUp):
    type: Literal["explain"]


class Stop(BaseModel):
    type: Literal["stop"]


_request = TypeAdapter(Annotated[Ready | Teach | Explain | Stop, Field(discriminator="type")])


def load_voice(report: Callable[[str], None]) -> Speaker:
    folder = home() / "voice"
    total, done, shown = sum(VOICE_FILES.values()), 0, -1

    def on_bytes(count: int) -> None:
        nonlocal done, shown
        done += count
        if (percent := min(100, 100 * done // total)) > shown:
            shown = percent
            report(f"Downloading the voice. This happens only once: {percent}%")

    files = []
    for name, size in VOICE_FILES.items():
        done_before = done
        files.append(kokoro_file(name, folder, on_bytes=on_bytes))
        done = done_before + size
    report("Getting the voice ready")
    # Slow to import, and only needed here
    from chalk_it_up.tts import Voice

    return Voice(*files)


def local(url: str | None) -> bool:
    """Any website can send requests to localhost, so only this computer's own are let in."""
    return url is not None and urlsplit(url).hostname in ("localhost", "127.0.0.1")


def create_app(
    make_voice: MakeVoice = load_voice,
    library: Library | None = None,
    quit_server: Callable[[], None] = lambda: None,
) -> FastAPI:
    stage: Stage

    async def quit_when_unused() -> None:
        used = time.monotonic()
        while time.monotonic() - used < QUIT_AFTER:
            await asyncio.sleep(5)
            if stage.in_use:
                used = time.monotonic()
        quit_server()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        nonlocal stage
        stage = Stage(make_voice, library or Library())
        watching = asyncio.create_task(quit_when_unused())
        yield
        watching.cancel()
        stage.close()

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def guard(request: Request, proceed):
        # A website cannot set this header without asking first, which is refused
        ours = not request.url.path.startswith("/api/") or "x-chalk-it-up" in request.headers
        if not ours or not local(f"http://{request.headers.get('host', '')}"):
            return JSONResponse({"detail": "Only for this computer."}, status_code=403)
        return await proceed(request)

    @app.exception_handler(Refused)
    async def refused(request: Request, error: Refused) -> JSONResponse:
        return JSONResponse({"detail": str(error)}, status_code=422)

    @app.get("/api/health")
    async def health() -> dict:
        return {"app": "chalk-it-up", "version": VERSION, "open": stage.socket is not None}

    def taken(advice: list[str]) -> dict:
        return {"advice": advice, "open": stage.socket is not None}

    @app.post("/api/start")
    async def start(batch: Batch) -> dict:
        return taken(stage.start(batch.text, batch.more))

    @app.post("/api/add")
    async def add(batch: Batch) -> dict:
        return taken(stage.add(batch.text, batch.more))

    @app.post("/api/answer")
    async def answer(batch: Batch) -> dict:
        return taken(stage.answer(batch.text, batch.more))

    @app.get("/api/wait")
    async def wait(request: Request, seconds: float = 86_400) -> dict:
        return await stage.wait(request.is_disconnected, seconds)

    @app.post("/api/quit")
    async def leave() -> dict:
        quit_server()
        return {}

    @app.websocket("/ws")
    async def talk(socket: WebSocket) -> None:
        if not local(socket.headers.get("origin")):
            await socket.close(code=1008)
            return
        await socket.accept()
        try:
            while True:
                try:
                    request = _request.validate_json(await socket.receive_text())
                except ValidationError as error:
                    log.warning("Ignored a message: %s", error)
                    continue
                if isinstance(request, Ready):
                    await stage.connect(socket, request.run)
                elif socket is not stage.socket:
                    continue
                elif isinstance(request, Teach):
                    stage.teach(request.lesson)
                elif isinstance(request, Explain):
                    await stage.ask(socket, request)
                else:
                    stage.clear()
        except WebSocketDisconnect:
            pass
        finally:
            stage.disconnect(socket)

    if WEB.is_dir():
        app.mount("/", StaticFiles(directory=WEB, html=True))
    return app


def main() -> None:
    server: uvicorn.Server

    def quit_server() -> None:
        server.should_exit = True

    server = uvicorn.Server(
        uvicorn.Config(
            create_app(quit_server=quit_server),
            host="127.0.0.1",
            port=PORT,
            timeout_graceful_shutdown=2,
            log_level="warning",
        )
    )
    server.run()


if __name__ == "__main__":
    main()
