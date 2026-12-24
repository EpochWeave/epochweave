# @ew/platform/events

Versioned event contracts, the outbox relay, and exactly-once handling.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib

- Writers append events to `ew.outbox` in the same transaction as their change (the record
  repository does this for every record write).
- `EventBus.relay()` claims unpublished events (`FOR UPDATE SKIP LOCKED`, safe in several
  processes), validates each payload against its contract (`defineEvent(type, version, zod)`),
  and runs every subscribed handler inside that event's tenant transaction.
- The inbox row (`handler`, `event_id`) is written in the handler's transaction, so a delivered
  twice event is handled once. Failures are retried with exponential backoff
  (`retryFailed()`); after 8 attempts the delivery is marked dead.
- Migrations: `EVENTS_MIGRATIONS` (after `PLATFORM_MIGRATIONS`).
