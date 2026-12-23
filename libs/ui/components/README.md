# @ew/ui/components

The EpochWeave component library: accessible components on Radix Primitives, styled with `@ew/ui/tokens`.

- **Owner:** platform team
- **Tags:** scope:ui, type:lib

## Contents

- Controls: `Button`, `Input`, `Textarea`, `Checkbox`, `Select`, `Field` (links label, hint and error to the control).
- Overlays: `Dialog`, `Menu`, `Tooltip`, `CommandMenu` (⌘K / Ctrl+K with `useCommandShortcut`).
- Display: `Badge`, `Spinner`, `EmptyState`, `Kbd`, `Tabs`, `ToastProvider` / `useToast`.
- `LedgerTable`: records as a ruled ledger, sortable, rows open from the keyboard.
- `StatusThread`: a status flow drawn as a thread with knots; blocked moves say why in words.
- Formatting: `formatNumber` / `formatMoney` keep exact decimal text exact; `formatDate` never shifts a calendar date;
  `formatDateTime` uses the workspace time zone.

Components contain no business rules. What they show comes from metadata through the app.
