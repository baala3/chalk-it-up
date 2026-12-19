"""Teaches on a whiteboard in the browser. Agents should start with the guide command."""

import argparse
import json
import os
import platform
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

from whiteboard import PORT, VERSION, home

# How an agent runs this program, without installing it first. uv would otherwise pick the
# newest Python on the computer, which the voice may not support yet.
COMMAND = "uvx --python 3.12 whiteboard-skill"
URL = f"http://localhost:{PORT}"
STARTS_WITHIN = 40
GUIDE = Path(__file__).with_name("guide.md")

WAIT = (
    f"Now run `{COMMAND} wait`, in the background if you can. "
    "It ends when the learner asks about the drawing."
)
MORE = f"Send the next steps with `{COMMAND} add`."


class Problem(Exception):
    """Something to tell the agent."""


def call(path: str, body: dict | None = None, timeout: float | None = 30) -> dict:
    request = urllib.request.Request(
        f"http://127.0.0.1:{PORT}/api/{path}",
        data=None if body is None else json.dumps(body).encode(),
        headers={"X-Whiteboard": "1", "Content-Type": "application/json"},
    )
    # A proxy could not reach this computer's own server
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    try:
        with opener.open(request, timeout=timeout) as reply:
            return json.load(reply)
    except urllib.error.HTTPError as error:
        try:
            raise Problem(json.load(error)["detail"]) from error
        except (ValueError, KeyError, TypeError):
            raise Problem(f"The board answered with an error: {error}") from error


def running() -> dict | None:
    """What the server says about itself, if it is running."""
    try:
        health = call("health", timeout=5)
    except OSError:
        return None
    except (Problem, ValueError):
        health = {}
    if health.get("app") != "whiteboard":
        raise Problem(
            f"Another program is using port {PORT}. Set WHITEBOARD_PORT to a free port number."
        )
    return health


def stop_server() -> bool:
    if not running():
        return False
    call("quit", {})
    for _ in range(50):
        if not running():
            return True
        time.sleep(0.1)
    raise Problem("The board did not stop.")


def start_server() -> None:
    """Start the server if needed, and leave it running after this command ends."""
    if health := running():
        if health["version"] == VERSION:
            return
        stop_server()
    home().mkdir(parents=True, exist_ok=True)
    log = home() / "server.log"
    detached = (
        {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.DETACHED_PROCESS}
        if sys.platform == "win32"
        else {"start_new_session": True}
    )
    with log.open("w") as output:
        server = subprocess.Popen(
            [sys.executable, "-m", "whiteboard.server"],
            stdin=subprocess.DEVNULL,
            stdout=output,
            stderr=output,
            **detached,
        )
    deadline = time.monotonic() + STARTS_WITHIN
    while time.monotonic() < deadline:
        if running():
            return
        if server.poll() is not None:
            break
        time.sleep(0.1)
    lines = log.read_text(errors="replace").strip().splitlines()
    raise Problem("\n".join(["The board did not start.", *lines[-5:]]))


def open_browser() -> bool:
    """Open the board, unless a page that was already there comes back by itself."""
    for _ in range(25):
        if (health := running()) and health["open"]:
            return True
        time.sleep(0.1)
    if os.environ.get("WHITEBOARD_NO_BROWSER"):
        return False
    if "microsoft" in platform.release().lower():
        try:
            # Linux inside Windows: the browser is on the Windows side
            subprocess.Popen(
                ["explorer.exe", URL], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
            )
            return True
        except OSError:
            pass
    return webbrowser.open(URL)


def send(command: str, more: bool) -> None:
    text = sys.stdin.buffer.read().decode("utf-8", errors="replace")
    if command == "start":
        start_server()
    elif not running():
        raise Problem(f"The board is not running. Use `{COMMAND} start`.")
    result = call(command, {"text": text, "more": more})
    for line in result["advice"]:
        print(f"Note: {line}")
    if command != "start":
        print("Added to the board.")
    elif result["open"]:
        print("The lesson is on the board, in the page that is already open.")
    elif open_browser():
        print(f"The board is opening at {URL}. The learner presses Start there.")
    else:
        print(f"Ask the learner to open {URL} and press Start.")
    print(MORE if more else WAIT)


def wait(seconds: float | None) -> None:
    if not running():
        raise Problem(f"The board is not running. Use `{COMMAND} start`.")
    query = "" if seconds is None else f"?seconds={seconds}"
    try:
        heard = call(f"wait{query}", timeout=None)
    except OSError:
        heard = {"type": "closed"}
    if heard["type"] == "question":
        place = f' in the diagram "{heard["diagram"]}"' if heard["diagram"] else ""
        question = heard["question"] or "Explain this part in more detail."
        print(f'The learner stopped the lesson and pointed at "{heard["about"]}"{place}.')
        print(f"They ask: {question}")
        print(f'The last thing they heard: "{heard["last"]}"')
        print(f"Answer on the board now, with `{COMMAND} answer`.")
    elif heard["type"] == "closed":
        print("The learner closed the board. There is nothing more to do.")
    elif heard["type"] == "replaced":
        print(f"Another `{COMMAND} wait` has taken over from this one.")
    else:
        print(f"No question yet. Run `{COMMAND} wait` again to go on listening.")


def main() -> None:
    parser = argparse.ArgumentParser(prog="whiteboard-skill", description=__doc__)
    parser.add_argument("--version", action="version", version=VERSION)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("guide", help="how to write and teach a lesson")
    for name, about in {
        "start": "teach a new lesson, read from standard input",
        "add": "add steps to the lesson",
        "answer": "answer the learner's question, below the drawing",
    }.items():
        command = commands.add_parser(name, help=about)
        command.add_argument("--more", action="store_true", help="more steps will follow")
    waiting = commands.add_parser("wait", help="wait for the learner to ask something")
    waiting.add_argument("--seconds", type=float, help="give up after this long")
    commands.add_parser("stop", help="stop the board's server")
    options = parser.parse_args()
    # Windows would otherwise use an older encoding
    sys.stdout.reconfigure(encoding="utf-8")
    try:
        if options.command == "guide":
            print(GUIDE.read_text(encoding="utf-8"), end="")
        elif options.command == "wait":
            wait(options.seconds)
        elif options.command == "stop":
            print("The board has stopped." if stop_server() else "The board was not running.")
        else:
            send(options.command, options.more)
    except Problem as problem:
        sys.exit(str(problem))
