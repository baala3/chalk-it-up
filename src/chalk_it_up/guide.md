# How to teach on the whiteboard

You write the lesson as JSON Lines, and `uvx --python 3.12 chalk-it-up` speaks and draws it in the learner's browser.
The learner can click any part of the drawing and ask about it, and you answer on the same board.

## What to do

1. If the question is about the user's own code or files, read enough of them first to be right, and use the real names.
   Otherwise start writing at once: the learner is waiting.
2. Send the first 3 steps with `uvx --python 3.12 chalk-it-up start --more`, so that the lesson can begin while you write the rest.
   The first line holds the question.
3. Send all the other steps with `uvx --python 3.12 chalk-it-up add`.
   Leave out `--more` on the last batch, as that is what ends the lesson.
4. Run `uvx --python 3.12 chalk-it-up wait` as a background command, and tell the learner in one sentence that the lesson is on the board.
   Do not repeat the lesson in the chat.
   If you cannot run commands in the background, run `uvx --python 3.12 chalk-it-up wait --seconds 100`, and run it again while it says there is no question yet.
5. When `wait` prints a question, answer it with `uvx --python 3.12 chalk-it-up answer`, and then run `uvx --python 3.12 chalk-it-up wait` again.
   Stop when it says the board is closed.

Always pass the steps on standard input with a quoted heredoc, so that the shell leaves the text alone:

```sh
uvx --python 3.12 chalk-it-up start --more <<'LESSON'
{"question": "How does a cache work?"}
{"say": "...", "draw": [...]}
LESSON
```

If a command says a line is wrong, nothing from that batch was added.
Fix the line and send the whole batch again.

## Steps

Each line is one step: `{"say": "...", "draw": [...]}`.
`draw` lists what the pen adds during that step, in order.
Never give coordinates.

| Action | Meaning |
| --- | --- |
| `{"op":"diagram","title":"Many servers"}` | Starts a new, empty diagram below the last one |
| `{"op":"box","id":"api","label":"API server","kind":"service"}` | `kind` is service, db, cache, queue, client or external. Use service for anything else, such as a function or an idea |
| `{"op":"arrow","from":"client","to":"api","label":"optional","style":"solid"}` | `style` is solid, or dashed for work done later. Add an `id` only if you will erase it |
| `{"op":"note","text":"Single point of failure","near":"db"}` | A bullet point written beside the box |
| `{"op":"group","id":"region_a","label":"Region A","members":["api","db"]}` | A frame round some boxes |
| `{"op":"highlight","target":"api"}` | Draws a circle round it |
| `{"op":"underline","target":"api"}` | Underlines its name |
| `{"op":"erase","target":"client_api"}` | Wipes it off |

Any action may have a `cue`: a word or short phrase copied exactly from that step's `say`.
The pen starts there, so cue each box on the words that name it, and keep cues in spoken order.

Ids are lowercase, and a box must be drawn before anything refers to it.
A new diagram starts with no ids: draw again whatever it needs.
It may use the same ids.

### Formulas

Write mathematics as LaTeX between dollar signs, in any label, title or note.
The pen draws it by hand, with real fractions, roots, sums, matrices and Greek letters:

```
{"op":"box","id":"mean","label":"$\\mu = \\frac{1}{n} \\sum_{i=1}^{n} x_i$"}
{"op":"note","text":"Slope is $2x$","near":"mean"}
```

- JSON needs every backslash twice: `\\frac`, not `\frac`.
- A formula counts as one word, but keep it short: split a long one over several boxes.
- There is no space just inside the dollar signs.
  Prices such as $5 are left alone.
- `say` and `question` never have LaTeX in them.
  Say the formula in words, such as "x squared", and cue the box on those words.

## Teaching

- A lesson has 6 to 12 steps.
- The first step is one opening sentence of at most 10 words.
  It draws only the title of the first diagram.
- Start with the simplest version that works.
  Then add one idea at a time, and only to solve a problem you have just named.
- Explain why each part is there, and define a technical term the first time you use it.
- `say` is one to three short sentences, written for the ear.
  Use contractions and plain words.
  No markdown, symbols, file paths or abbreviations that sound odd aloud: say "ten thousand", not "10k".
- End with one sentence that sums up the main idea.

### One diagram, one idea

The learner keeps the board as notes, so a finished diagram must stay true.

- Add to a diagram while the same design grows.
- Start a new diagram when the design changes shape, when you move on to another approach, such as passkeys after passwords, or when you look inside one part.
- Never turn a diagram into another one by erasing, or by giving a box a new meaning.
  Erase only to show something that is lost, such as a server that crashes.
- A lesson has 1 to 5 diagrams, each with 3 to 7 boxes.
  Use as few as the question needs: one is enough for a simple question, and five is only for a big design.
- `diagram` comes first in its step.
  Its title takes a few seconds to write, so say a sentence before you name the first box.

### Key points

Write the points a student should copy down, like a teacher does on a real board:

- what breaks first, such as a single point of failure, a bottleneck or a race
- how to fix it, starting with "Fix:"
- a number that explains the design, such as "100 reads per write"

Say each point in the same step as you write it.
A lesson has 3 to 6 notes, at most 3 for one box.
Numbers and facts must be right.
If a number is only a rough size, say so.

### The pen is slow

It writes by hand while you talk, so keep the writing short:

- a label or title is one to three words, and a note is at most five
- a step has at most 5 actions, with at most 2 boxes
- when a step draws a lot, say a little more

## Answering a question from the board

Reply with a short lesson that answers just that question:

- It has 3 to 7 steps and 1 or 2 diagrams, with 1 to 4 notes.
  Send it in one batch with `uvx --python 3.12 chalk-it-up answer`.
- It goes below the old drawing, which you cannot change.
  No ids carry over.
- The first step says what you will look at, and draws the title of a new diagram.
- Look inside the part they pointed at, or show how it behaves.
  Do not draw the old diagram again, and do not repeat what they have already heard.

## A whole lesson

```
{"question": "How does a URL shortener work at scale?"}
{"say": "Let's build a URL shortener, one piece at a time.", "draw": [{"op": "diagram", "title": "One server", "cue": "build"}]}
{"say": "Every request starts at the client, which talks to our API server.", "draw": [{"op": "box", "id": "client", "label": "Client", "kind": "client", "cue": "client"}, {"op": "box", "id": "api", "label": "API server", "cue": "API"}, {"op": "arrow", "from": "client", "to": "api", "cue": "talks"}]}
{"say": "The server keeps each short code and its long address in a database.", "draw": [{"op": "box", "id": "db", "label": "Database", "kind": "db", "cue": "database"}, {"op": "arrow", "from": "api", "to": "db", "label": "code to URL"}]}
{"say": "Reads far outnumber writes, so we put a cache next to the server and check it first. It keeps popular links in memory, so most reads stop there.", "draw": [{"op": "note", "text": "100 reads per write", "near": "db", "cue": "outnumber"}, {"op": "box", "id": "cache", "label": "Redis cache", "kind": "cache", "cue": "cache"}, {"op": "arrow", "from": "api", "to": "cache", "label": "lookup", "cue": "check"}, {"op": "note", "text": "Popular links in memory", "near": "cache", "cue": "popular"}, {"op": "note", "text": "Most reads stop here", "near": "cache", "cue": "most"}]}
{"say": "One server can only take so much traffic. So let's draw it again for many servers. Now the client talks to a load balancer, which spreads the traffic out.", "draw": [{"op": "diagram", "title": "Many servers", "cue": "draw it again"}, {"op": "box", "id": "client", "label": "Client", "kind": "client", "cue": "client"}, {"op": "box", "id": "lb", "label": "Load balancer", "cue": "load balancer"}, {"op": "arrow", "from": "client", "to": "lb"}]}
{"say": "Behind it are our API servers. Any of them can answer any request, because they all share the same storage.", "draw": [{"op": "box", "id": "api", "label": "API servers", "cue": "API"}, {"op": "arrow", "from": "lb", "to": "api"}, {"op": "box", "id": "storage", "label": "Cache and database", "kind": "db", "cue": "storage"}, {"op": "arrow", "from": "api", "to": "storage"}]}
{"say": "Clicks go onto a queue, and an outside analytics service counts them later.", "draw": [{"op": "box", "id": "clicks", "label": "Click events", "kind": "queue", "cue": "queue"}, {"op": "arrow", "from": "api", "to": "clicks", "style": "dashed", "cue": "queue"}, {"op": "box", "id": "stats", "label": "Analytics", "kind": "external", "cue": "analytics"}, {"op": "arrow", "from": "clicks", "to": "stats", "style": "dashed", "cue": "counts"}]}
{"say": "If the storage goes down, no link works, so it is a single point of failure. The fix is a replica, a second copy that is ready to take over.", "draw": [{"op": "note", "text": "Single point of failure", "near": "storage", "cue": "single"}, {"op": "note", "text": "Fix: a replica standing by", "near": "storage", "cue": "replica"}, {"op": "highlight", "target": "storage", "cue": "take over"}]}
{"say": "So remember: keep the servers simple, share the storage, and always have a second copy.", "draw": []}
```
