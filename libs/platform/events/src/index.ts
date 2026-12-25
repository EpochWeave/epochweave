/**
 * Public API of @ew/platform/events: versioned event contracts, the outbox relay and exactly-once
 * handling through the inbox, with retries and dead letters.
 */
export { defineEvent, EventRegistry } from './domain/contracts';
export type { EventContract } from './domain/contracts';
export { moduleEventContract } from './domain/module-events';
export {
  RECORD_CREATED,
  RECORD_UPDATED,
  RECORD_DELETED,
  RECORD_RESTORED,
  RECORD_TRANSITIONED,
  PLATFORM_EVENTS,
} from './domain/platform-events';
export { EventBus } from './infrastructure/event-bus';
export type { EventHandler, RelayResult } from './infrastructure/event-bus';
export { EVENTS_MIGRATIONS } from './infrastructure/events-migrations';
