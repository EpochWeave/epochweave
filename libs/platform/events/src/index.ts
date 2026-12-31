/**
 * Public API of @ew/platform/events: versioned event contracts, the outbox relay and exactly-once
 * handling through the inbox, with retries and dead letters.
 */
export { EventRegistry } from './domain/contracts';
export { moduleEventContract } from './domain/module-events';
export { PLATFORM_EVENTS } from './domain/platform-events';
export { EventBus } from './infrastructure/event-bus';
export type { EventHandler, RelayResult } from './infrastructure/event-bus';
export { EVENTS_MIGRATIONS } from './infrastructure/events-migrations';
