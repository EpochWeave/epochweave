# @ew/ui/tokens

Design tokens for EpochWeave ("ledger and loom"): colour, type, spacing, radius, shadow and motion, in light and dark.

- **Owner:** platform team
- **Tags:** scope:ui, type:lib

## Use

Import `@ew/ui/tokens/src/tokens.css` once in an app's stylesheet. It loads Tailwind and maps the tokens to
theme names (`bg-paper`, `text-ink`, `border-rule`, `bg-thread`, `text-settled`, `rounded-control`, `shadow-overlay`).
Dark mode follows the system, or `data-theme="dark"` on `<html>`.

## Rules

- Paper, ink and rules carry the page; the indigo **thread** is the only accent. Settled, attention and refused are
  reserved for outcomes.
- System UI font with tabular figures, so amounts line up in columns.
- One small radius for controls; shadows only on overlays; motion only when something opens, closes or changes status.
- `tests/tokens.test.ts` keeps the CSS and the TypeScript values in step and checks WCAG AA contrast.
