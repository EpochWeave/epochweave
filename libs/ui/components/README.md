# @ew/ui/components

The one component library of EpochWeave. Screens use it and nothing else.

- **Owner:** platform team
- **Tags:** scope:ui, type:lib

## Layout

- `src/shadcn/`: [shadcn/ui](https://ui.shadcn.com) components (MIT, see `src/shadcn/LICENSE.md`),
  installed with the shadcn CLI and **never edited** (excluded from Prettier so a reinstall shows
  any upstream change cleanly). Their look comes from `@ew/ui/tokens`, which points shadcn's theme
  names (`--primary`, `--border`, ...) at our tokens.
- `src/components/`: compositions of those parts used across the app (`FormField`, `OptionSelect`,
  `SimpleDialog`, `ActionMenu`, `StatusBadge`, `EmptyState`, notifications) and EpochWeave
  components (`LedgerTable`, `CommandMenu`, `StatusThread`).
- `src/domain/format.ts`: number, money and date formatting that keeps exact decimals exact.

## Adding a component

From the repository root (where `components.json` and the lockfile are):

```sh
npx shadcn@latest add <name>          # e.g. calendar, sidebar
```

Then export it from `src/index.ts`. `components.json` uses the `radix-mira` style and maps the CLI's
aliases to this library (`@ew/ui/components/shadcn`). If a shadcn component needs a change, compose
around it in `src/components/` instead of editing it. Class names are merged with shadcn's `cn`
package.

The CLI needs network access to `ui.shadcn.com`. The styles also need `shadcn/tailwind.css` (imported by
`@ew/ui/tokens`), which maps their `data-open`, `data-checked`, ... variants onto Radix's `data-state`.

## Rules

- Buttons inside a `<form>` that do not submit it say `type="button"` (shadcn buttons submit by
  default, like the HTML element).
- Tests run in jsdom with the shared setup in `tools/vitest.jsdom-setup.ts`.
