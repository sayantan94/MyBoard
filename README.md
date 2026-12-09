# MyBoard

A lean software factory. You write what you want; Claude Code agents plan it, spec it, build it test-first and open
draft PRs on GitHub. You approve specs, answer questions and merge. One Rust binary, one SQLite file, a small React UI.

```
You add an intake → Planner splits it into stories (or keeps it as one)
                  → Refiner reads the code, writes a spec with behavior cases → you approve (or auto-ok)
                  → Worker builds it in its own git worktree, tests first → draft PR
                  → you review and merge on GitHub → Reconciler marks it done
```

## Pages

| Page | For |
|---|---|
| Today | Your day: a brief the Assistant writes from the board, GitHub and whatever connectors your Claude Code has |
| Board | Items in stage columns, and New intake |
| Actions | Everything that waits for you: specs to approve, questions, PRs |
| Agents | Turn roles on, set how often and how many slots, run now, read run logs, stop a run |
| Sessions | Claude Code or a shell in the browser, kept alive while the server runs |

## Run it

Needs Rust, Node, git, the [GitHub CLI](https://cli.github.com) (`gh auth login`) and [Claude Code](https://claude.com/claude-code).

```sh
(cd ui && npm install && npm run build)
cargo install --path .        # puts `myboard` on your PATH
myboard serve                   # http://127.0.0.1:7788
```

The first run writes `~/.myboard/myboard.toml`. On the Settings page, add the folders your code lives in. MyBoard
finds every git repo under them (and looks again every ten minutes); each one is a project, with the base branch and
test command its files suggest, which you can edit there. When you add a request you pick its project, and every
agent run works in that repo.

```toml
roots = ["~/code", "~/work"]  # folders scanned for git repos
claude_args = ["--permission-mode", "bypassPermissions"]
timeout_min = 60
assistant_notes = "Read my Gmail, Calendar and Slack through your connectors, and gh. Only read."
port = 7788
```

Then turn on the roles on the Agents page. They start off, except the Reconciler.

`bypassPermissions` lets agents run any command without asking, which the Worker needs for tests and git. Agents only
ever work in the item's repo (Planner, Refiner) or their own worktree under `~/.myboard/worktrees` (Worker). Change
`claude_args` to tighten it, e.g. `["--allowedTools", "Bash(git:*),Bash(gh:*),Read,Edit,Write"]`.

## How it works

- **Server** (`src/main.rs`): the HTTP API, the UI files and the scheduler, bound to 127.0.0.1 only.
- **Board** (`src/db.rs`): items with a stage, a parent, blockers, a spec, a PR link and a question; an event
  timeline per item; a lease per item so two agents never take the same one, stale after 2 hours.
- **Agents** (`src/runner.rs`): every 15 s each due role claims one item per free slot and runs
  `claude -p <prompt>` with the role prompt from `prompts/`, the item, its events, parent and siblings. Agents change
  the board only through the `myboard` CLI. A run that leaves its item where it was, or fails, parks it on a
  question for you, so nothing loops.
- **Reconciler**: plain code, no LLM. It asks `gh` about each PR: merged → done, closed → dropped,
  changes requested → back to the Worker. An epic closes when all its stories do.
- **Sessions** (`src/sessions.rs`): a pseudo-terminal per session, streamed over a websocket to xterm.js.

Stages: `intake → planned` for an epic; `spec → spec_review → ready → building → pr ⇄ changes → done` for a story.
An item with a question waits for you in any stage.

## The CLI

```sh
myboard list                         # open items
myboard show MB-3                    # one item with events and children
myboard new --title "..." --body-file spec.md --parent MB-1 --blocked-by MB-2
myboard set MB-3 --stage ready --spec-file spec.md --pr https://github.com/...
myboard note MB-3 "text"
myboard ask MB-3 "question for the owner"
myboard today [--set day.json]
```

## Develop

```sh
cargo test
MYBOARD_HOME=/tmp/fl cargo run -- serve   # a separate board
(cd ui && npm run dev)                  # UI with hot reload on :5173, proxying /api
```
