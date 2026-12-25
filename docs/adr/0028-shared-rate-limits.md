# 0028. Rate limits shared through Postgres, on every command

Date: 2026-12-25. Status: accepted (owner's standing direction to finish WP-08). Isolation: a
noisy workspace or agent must not slow others; needs human review before merge.

## Context

Limits lived in the API process's memory, so two API instances allowed twice the limit, and only
sign-in, sign-up, account and webhook calls were limited. Commands (REST, GraphQL, MCP) had none, so
one agent in a loop could load the database for every workspace. An earlier note said Valkey would
back the limiter when scaled out; we run no Valkey today.

## Decision

- One limiter store in Postgres, which every instance already uses: an UNLOGGED table of counters
  updated by one atomic upsert per hit (`ew.rate_hit`). Losing it in a crash only resets counts.
- A sliding window estimate (this window's count plus the previous one's, weighted by how much of
  it still overlaps), so a burst at a window edge cannot double the limit.
- Commands are limited per person or agent in each workspace (reads and writes separately) and per
  workspace in total; system and module actors (the platform's own work) are not limited.
- Answers carry `RateLimit-Limit`, `RateLimit-Remaining` and `RateLimit-Reset`; a refusal is 429
  `RATE_LIMITED` with `Retry-After`.
- An in-memory store remains for one-process use (`RATE_LIMIT_STORE=memory`).

## Consequences

- One small write per command. At the default limits that is far below what Postgres handles; if
  it ever shows up, a Valkey store can implement the same interface.
- Limits are operator settings (environment), not per-workspace plans; plans come with billing.
