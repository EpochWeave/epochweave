# @ew/shared/contracts

Zod schemas for every boundary: metadata documents, change sets, commands, events, AI output.

- **Owner:** platform team
- **Tags:** scope:shared, type:lib

## Layout

- `src/domain/metadata`: one file per kind of thing a workspace is made of (objects, views, layouts, workflows,
  reports, documents…); `components.ts` joins them
- `src/domain`: everything else that crosses a boundary
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
