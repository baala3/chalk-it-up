# Whiteboard

A skill that lets your coding agent explain things out loud while drawing them on a whiteboard in your browser.

Ask it about any technical idea, or about your own code:

```
/whiteboard How does Kafka work?
/whiteboard How does login work in this project?
```

Click any part of the drawing to ask about it, and the answer is drawn below.
You can jump around the lesson, replay it, and download the board as a PDF.

Your agent writes the lesson, so there is no API key to set up.
The voice and the board run on your computer.

## Install

You need [uv](https://docs.astral.sh/uv/), and Node for the installer.

```sh
npx skills add baala3/whiteboard-skill
```

Then start a new session with your agent and ask it something with `/whiteboard`.

The first lesson takes longer to start: the program is downloaded, and then the voice, about 140 MB.
The voice is kept in `~/.whiteboard`, next to your latest lessons.

Claude Code can also install it as a plugin, without Node:

```sh
claude plugin marketplace add baala3/whiteboard-skill
claude plugin install whiteboard@whiteboard
```

The command is then `/whiteboard:whiteboard`.

It is made for Claude Code, and has been run on Linux under WSL.
Other agents that can run commands should work too, but none has been tested yet.

### Update

```sh
uvx --python 3.12 whiteboard-skill@latest --version
```

This also updates the teaching rules, so the skill does not have to be installed again.

## How it works

Your agent runs these commands for you:

| Command | What it does |
| --- | --- |
| `uvx --python 3.12 whiteboard-skill guide` | Prints how to write and teach a lesson |
| `uvx --python 3.12 whiteboard-skill start` | Teaches a lesson, read as JSON Lines from standard input |
| `uvx --python 3.12 whiteboard-skill add` | Adds steps to a lesson that was started with `--more` |
| `uvx --python 3.12 whiteboard-skill wait` | Waits until you ask something on the board, and prints it for the agent |
| `uvx --python 3.12 whiteboard-skill answer` | Draws the answer below |
| `uvx --python 3.12 whiteboard-skill stop` | Stops the local server, which also stops by itself after 15 minutes without use |

| Setting | Meaning |
| --- | --- |
| `WHITEBOARD_PORT` | The port of the local server, 8766 unless set |
| `WHITEBOARD_HOME` | Where the voice and the lessons are kept |
| `WHITEBOARD_NO_BROWSER` | Set it to stop the browser from being opened |

## Develop

You need Node 22 or later.
This uses your copy of the code in place of the published program and skill:

```sh
(cd web && npm ci && npm run build)
uv tool install --editable .
ln -s "$PWD/skills/whiteboard" ~/.claude/skills/whiteboard
```

Run `npm run build` in `web/` again after changing the page.
The teaching rules are in `src/whiteboard/guide.md`.

```sh
uv run pytest
uv run ruff check .
cd web && npm test && npm run e2e
```
