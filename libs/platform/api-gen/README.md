# @ew/platform/api-gen

GraphQL, REST and MCP surfaces generated from resolved metadata and the command registry.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/application`: use cases and ports
- `src/infrastructure`: adapters
- `src/index.ts`: the only public API

## How it works

`mcpTools` and `openApi` are generated from the command registry, so MCP and REST offer exactly the
same capabilities with the same schemas. `graphqlSdl` generates types and queries from the
workspace's resolved objects; writes go through `executeCommand`.
