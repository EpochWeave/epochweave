import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { EventEnvelope } from '@ew/shared/contracts';
import { createTestDatabase, PLATFORM_MIGRATIONS, type TestDatabase } from '@ew/platform/tenancy';
import { FixedClock, uuidv7 } from '@ew/shared/utils';
import { EVENTS_MIGRATIONS, EventBus, EventRegistry, PLATFORM_EVENTS } from '../../src';

const A = '00000000-0000-7000-8000-0000000000a3';
const B = '00000000-0000-7000-8000-0000000000b3';
let t: TestDatabase;
const clock = new FixedClock(new Date('2026-12-20T09:00:00Z'));
const registry = new EventRegistry().register(...PLATFORM_EVENTS);

async function emit(tenantId: string, payload: Record<string, unknown>, type = 'record.created'): Promise<string> {
  const id = uuidv7();
  await t.db.withTenant(tenantId, (c) =>
    c.query('INSERT INTO ew.outbox (id, tenant_id, type, version, occurred_at, actor, payload) VALUES ($1, $2, $3, 1, now(), $4, $5)', [
      id,
      tenantId,
      type,
      JSON.stringify({ type: 'system', id: 'test' }),
      JSON.stringify(payload),
    ]),
  );
  return id;
}

const change = (name: string): Record<string, unknown> => ({ object: 'crm.customer', id: uuidv7(), before: null, after: { name } });

beforeAll(async () => {
  t = await createTestDatabase();
  await t.db.migrate([...PLATFORM_MIGRATIONS, ...EVENTS_MIGRATIONS]);
  await t.db.provisionTenant(A, 'A');
  await t.db.provisionTenant(B, 'B');
});
afterAll(async () => {
  await t.drop();
});

describe('outbox relay and inbox', () => {
  it('delivers each event to each handler exactly once, in its own tenant', async () => {
    const seen: { tenant: string; name: unknown; settingTenant: string }[] = [];
    const bus = new EventBus(t.db, registry, clock).subscribe({
      name: 'test.collector',
      type: 'record.created',
      version: 1,
      async handle(e: EventEnvelope, _q, tx) {
        const setting = (await tx.query<{ t: string }>("SELECT current_setting('app.tenant_id') AS t")).rows[0]?.t ?? '';
        seen.push({ tenant: e.tenantId, name: (e.payload['after'] as Record<string, unknown>)['name'], settingTenant: setting });
      },
    });
    await emit(A, change('a1'));
    await emit(B, change('b1'));
    expect(await bus.relay()).toEqual({ published: 2, handled: 2, failed: 0 });
    expect(seen).toEqual([
      { tenant: A, name: 'a1', settingTenant: A },
      { tenant: B, name: 'b1', settingTenant: B },
    ]);
    // Delivered again (e.g. a crash before marking published): the inbox stops a second run.
    await t.db.owner.query('UPDATE ew.outbox SET published_at = NULL');
    expect(await bus.relay()).toEqual({ published: 2, handled: 0, failed: 0 });
    expect(seen).toHaveLength(2);
  });

  it('retries a failing handler with backoff and records dead letters', async () => {
    let calls = 0;
    const bus = new EventBus(t.db, registry, clock).subscribe({
      name: 'test.flaky',
      type: 'record.updated',
      version: 1,
      handle() {
        calls++;
        return calls < 3 ? Promise.reject(new Error(`boom ${calls}`)) : Promise.resolve();
      },
    });
    const id = await emit(A, change('x'), 'record.updated');
    expect((await bus.relay()).failed).toBe(1);
    expect((await bus.retryFailed()).handled).toBe(0); // backoff not passed yet
    clock.advance(3_000);
    expect((await bus.retryFailed()).failed).toBe(1);
    clock.advance(10_000);
    expect((await bus.retryFailed()).handled).toBe(1);
    expect((await t.db.owner.query('SELECT * FROM ew.event_failures WHERE event_id = $1', [id])).rowCount).toBe(0);
  });

  it('refuses events whose payload breaks their contract', async () => {
    const bus = new EventBus(t.db, registry, clock).subscribe({
      name: 'test.strict',
      type: 'record.deleted',
      version: 1,
      handle: () => Promise.resolve(),
    });
    const id = await emit(A, { object: 'x' }, 'record.deleted');
    expect((await bus.relay()).failed).toBe(1);
    const f = (await t.db.owner.query<{ last_error: string }>('SELECT last_error FROM ew.event_failures WHERE event_id = $1', [id]))
      .rows[0];
    expect(f?.last_error).toMatch(/invalid payload/);
  });

  it('will not subscribe to an unknown event', () => {
    expect(() =>
      new EventBus(t.db, registry).subscribe({ name: 'x', type: 'nope.never', version: 1, handle: () => Promise.resolve() }),
    ).toThrow(/unknown event/);
  });
});
