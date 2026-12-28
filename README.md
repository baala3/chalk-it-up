# Chalk it up

A skill that lets your coding agent explain things out loud while drawing them on a whiteboard in your browser.

[![Watch the 90-second video: a lesson about Kafka, stopped to ask what happens when a broker crashes](https://raw.githubusercontent.com/baala3/chalk-it-up/main/docs/video.png)](https://youtu.be/2PsOVzCRlbw)

[Watch the video](https://youtu.be/2PsOVzCRlbw) (90 seconds, with sound)

Ask it about any technical idea, or about your own code:

```
/chalk-it-up How does Kafka work?
/chalk-it-up How does login work in this project?
```

Click any part of the drawing to ask about it, and the answer is drawn below.
It can write mathematics too: fractions, sums, matrices and Greek letters are drawn by hand from LaTeX.
You can jump around the lesson, replay it, and download the board as a PDF.

Your agent writes the lesson, so there is no API key to set up.
The voice and the board run on your computer.

## Install

You need [uv](https://docs.astral.sh/uv/), and Node for the installer.

```sh
npx skills add baala3/chalk-it-up
```

Then start a new session with your agent and ask it something with `/chalk-it-up`.

The first lesson takes longer to start: the program is downloaded, and then the voice, about 140 MB.
The voice is kept in `~/.chalk-it-up`, next to your latest lessons.

Claude Code can also install it as a plugin, without Node:

```sh
claude plugin marketplace add baala3/chalk-it-up
claude plugin install chalk-it-up@chalk-it-up
```

The command is then `/chalk-it-up:chalk-it-up`.

It is made for Claude Code, and has been run on Linux under WSL.
Other agents that can run commands should work too, but none has been tested yet.

### Update

```sh
uvx --python 3.12 chalk-it-up@latest --version
```

This also updates the teaching rules, so the skill does not have to be installed again.

## How it works

Your agent runs these commands for you:

| Command | What it does |
| --- | --- |
| `uvx --python 3.12 chalk-it-up guide` | Prints how to write and teach a lesson |
| `uvx --python 3.12 chalk-it-up start` | Teaches a lesson, read as JSON Lines from standard input |
| `uvx --python 3.12 chalk-it-up add` | Adds steps to a lesson that was started with `--more` |
| `uvx --python 3.12 chalk-it-up wait` | Waits until you ask something on the board, and prints it for the agent |
| `uvx --python 3.12 chalk-it-up answer` | Draws the answer below |
| `uvx --python 3.12 chalk-it-up stop` | Stops the local server, which also stops by itself after 15 minutes without use |

| Setting | Meaning |
| --- | --- |
| `CHALK_IT_UP_PORT` | The port of the local server, 8766 unless set |
| `CHALK_IT_UP_HOME` | Where the voice and the lessons are kept |
| `CHALK_IT_UP_NO_BROWSER` | Set it to stop the browser from being opened |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

GPL-3.0-or-later, see [LICENSE](LICENSE).
The handwriting is EMS Tech, under the [SIL Open Font License](web/src/board/EMSTech-OFL.txt).
The voice is [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M), run by [kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx).
