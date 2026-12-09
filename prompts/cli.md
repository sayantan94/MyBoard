# The board CLI

You change the board only with the `myboard` command (it is on your PATH; your name is $MYBOARD_ACTOR).
Item ids look like `MB-12`; a bare `12` works too.

| Command | Does |
|---|---|
| `myboard list [--all]` | Open items as JSON |
| `myboard show MB-12` | One item with its events and children |
| `myboard new --title T --body-file F [--parent MB-1] [--blocked-by MB-3,MB-4] [--kind story] [--stage spec]` | Create an item; prints its id |
| `myboard set MB-12 [--stage S] [--spec-file F] [--body-file F] [--pr URL] [--blocked-by ids] [--title T] [--kind K]` | Change an item. `-` as a file reads stdin |
| `myboard note MB-12 "text"` | Add a note to the timeline |
| `myboard ask MB-12 "question"` | Ask the owner. The item waits until they answer, so ask only when a wrong guess is costly |
| `myboard today --set F` | Write today's page (JSON) |

Stages: intake, planned, spec, spec_review, ready, building, pr, changes, done, dropped.
Your run must leave the item in a new stage, or with a question. If it does not, the board parks it for the owner.
Answers and comments from the owner appear as `answer` and `note` events in the context above: read them first.
