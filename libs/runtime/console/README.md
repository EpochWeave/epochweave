# @ew/runtime/console

What staff do in the operator console (ADR 0031, 0034): clients, customer accounts, connectors, switches, announcements and the platform's health. Used by apps/admin-api; the platform also reads switches and announcements.

- **Owner:** platform team
- **Tags:** scope:runtime, type:lib

## Layout

- `src/infrastructure`: the services and their tables
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
