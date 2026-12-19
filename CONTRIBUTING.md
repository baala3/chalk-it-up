# Contributing

For anything bigger than a small fix, open an issue first, so that we can agree on it before you spend time.

1. Fork the repo and make your change on a branch.
2. Run the checks below.
3. Open a pull request against `main`.
   The title becomes the commit message, so say in it what changes for the user.

The checks must pass before a pull request can be merged.
For a change to the page, add a screenshot or a short recording.

## Develop

You need Node 22 or later.
This uses your copy of the code in place of the published program and skill:

```sh
(cd web && npm ci && npm run build)
uv tool install --editable .
ln -s "$PWD/skills/chalk-it-up" ~/.claude/skills/chalk-it-up
```

Run `npm run build` in `web/` again after changing the page.
The teaching rules are in `src/chalk_it_up/guide.md`.

These are the checks:

```sh
uv run pytest
uv run ruff check .
cd web && npm run lint && npm test && npm run e2e
```

## Release

Set the new version in `pyproject.toml` and `.claude-plugin/plugin.json`, run `uv lock`, and merge that into `main`.
Then push a tag on `main` with the same number, such as `v0.1.1`.
GitHub runs all the checks and publishes to PyPI.
