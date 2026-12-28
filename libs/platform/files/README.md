# @ew/platform/files

Files and photos of records: checked uploads to S3-compatible storage, one prefix per workspace, signed links, images without location data.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/application`: use cases and ports
- `src/infrastructure`: adapters
- `src/index.ts`: the only public API

## Public API

See `src/index.ts`.
