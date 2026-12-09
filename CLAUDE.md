# fleet-line

A lean software factory: a Rust server (`src/`), role prompts (`prompts/`) and a React UI (`ui/`). README.md says how
it works. Keep it lean: no new dependency or module without a clear need.

## UI work

Every change under `ui/` follows:

- `DESIGN.md`: the design language (tokens, type, layout, elevation, buttons). The tokens live in `ui/src/index.css`.
- The skills in `.claude/skills/` (from ibelick/skills, MIT): `baseline-ui`, `fixing-accessibility`, and
  `fixing-motion-performance` for any animation. Read them before UI work.
- Shared pieces in `ui/src/ui.tsx`: `Button`, `Panel`, `Tag`, `Input`, `Textarea`, `Switch`, `Checkbox`,
  `ConfirmButton` (alert dialog for destructive actions), `Sheet`, `Empty`, `PageHeader`, `Markdown`, `cn`.
  Use them before writing new markup; new primitives with keyboard or focus behavior come from Base UI.

## Checks

```sh
cargo test
(cd ui && npm run build)   # typecheck and build
```
