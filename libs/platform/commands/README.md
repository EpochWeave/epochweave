# @ew/platform/commands

The typed command layer shared by UI, AI, API and MCP, with permission parity.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib

## Layout

- `src/domain`: entities, value objects, rules (no framework, no I/O)
- `src/application`: use cases and ports
- `src/infrastructure`: adapters
- `src/index.ts`: the only public API

## How it works

Every capability is a command: a name, a zod input schema, a required permission, a UI path and AI
exposure, and a handler. `CommandBus.execute` validates the input, checks the caller's effective
permissions (role; for agents, the intersection with the agent's scope) and audits the call. The
same commands serve the UI, REST, GraphQL, MCP and agents. Record and metadata commands are built in.
