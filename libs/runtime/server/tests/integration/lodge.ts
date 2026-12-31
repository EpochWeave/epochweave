/** A small lodge to try the platform on: its guests, rooms, bookings and jobs, an owner, and staff with a role each. */
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { RecordJson } from '@ew/platform/data';
import { createTestDatabase, type TestDatabase } from '@ew/platform/tenancy';
import { FixedClock } from '@ew/shared/utils';
import { createPlatform, type Platform, type PlatformParams } from '../../src';

const PASS = 'a long and memorable passphrase';
export const GUEST = 'custom.guest';
export const ROOM = 'custom.room';
export const BOOKING = 'custom.booking';

export interface Person {
  readonly id: string;
  readonly email: string;
}
export interface Lodge {
  readonly t: TestDatabase;
  readonly p: Platform;
  readonly clock: FixedClock;
  readonly ws: string;
  readonly owner: Person;
  run<T>(name: string, input?: unknown, who?: Person): Promise<T>;
  /** The error code a command ends in, or "OK". */
  refusal(name: string, input: unknown, who?: Person): Promise<string>;
  apply(...ops: unknown[]): Promise<void>;
  add(object: string, values: Record<string, unknown>, who?: Person): Promise<RecordJson>;
  /** Someone who joined by invitation, with a role of these grants (or a starter role by its key). */
  staff(name: string, role: string | Record<string, unknown>): Promise<Person>;
  close(): Promise<void>;
}

export const define = (id: string, type: string, props: Record<string, unknown>) => ({
  op: 'upsertEntry',
  entry: { op: 'define', id, type, props },
});
export const object = (key: string, one: string, many: string, titleField: string) =>
  define(`object:${key}`, 'object', { key, labelSingular: one, labelPlural: many, titleField });
export const field = (of: string, key: string, type: string, label: string, more: Record<string, unknown> = {}) =>
  define(`field:${of}.${key}`, 'field', { object: of, key, type, label, ...more });
export const options = (...labels: string[]) => ({
  options: labels.map((label) => ({ id: label.toLowerCase().replace(/ /g, '_'), label })),
});

export async function openLodge(params: Partial<PlatformParams> = {}): Promise<Lodge> {
  const t = await createTestDatabase();
  const clock = new FixedClock(new Date('2026-12-29T06:00:00Z'));
  const p = await createPlatform({
    schema: { ownerUrl: t.urls.ownerUrl },
    systemUrl: t.urls.systemUrl,
    appUrl: t.urls.appUrl,
    registryDir: fileURLToPath(new URL('../../../../../modules/', import.meta.url)),
    openFga: {
      apiUrl: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-lodge-test-${randomBytes(6).toString('hex')}`,
    },
    clock,
    ...params,
  });
  const s = await p.identity.signUp({ email: 'owner@lodge.test', password: PASS, displayName: 'Naliaka', workspaceName: 'Lodge' });
  const ws = s.tenantId;
  const owner: Person = { id: s.session.user.id, email: 'owner@lodge.test' };
  await p.access.settle();
  const run = <T>(name: string, input: unknown = {}, who: Person = owner): Promise<T> => {
    const actor = { type: 'user' as const, id: who.id };
    return p.bus.execute({ tenantId: ws, actor, access: p.access.for(ws, actor) }, name, input) as Promise<T>;
  };
  const lodge: Lodge = {
    t,
    p,
    clock,
    ws,
    owner,
    run,
    refusal: (name, input, who) =>
      run(name, input, who).then(
        () => 'OK',
        (e: unknown) => (e instanceof Error && 'code' in e ? String(e.code) : String(e)),
      ),
    async apply(...ops) {
      const { version } = await run<{ version: number }>('metadata.resolved');
      await run('metadata.apply', { expectedVersion: version, changeSet: { title: 'Change', source: 'user', ops } });
    },
    add: (of, values, who) => run<RecordJson>('records.create', { object: of, values }, who),
    async staff(name, role) {
      const email = `${name.toLowerCase()}@lodge.test`;
      let key = role;
      if (typeof key !== 'string') {
        key = `role_${name.toLowerCase()}`;
        await run('roles.define', { role: { key, label: name, grants: role } });
      }
      const { token } = await run<{ token: string }>('members.invite', { email, role: key });
      const joined = await p.identity.joinByInvitation({ token, displayName: name, password: PASS });
      await p.access.settle();
      return { id: joined.session.user.id, email };
    },
    async close() {
      await p.close();
      await t.drop();
    },
  };
  await lodge.apply(
    object(GUEST, 'Guest', 'Guests', 'name'),
    field(GUEST, 'name', 'text', 'Name'),
    field(GUEST, 'phone', 'phone', 'Phone'),
    field(GUEST, 'notes', 'longText', 'Notes'),
    object(ROOM, 'Room', 'Rooms', 'name'),
    field(ROOM, 'name', 'text', 'Room'),
    field(ROOM, 'code', 'text', 'Code', { unique: true }),
    field(ROOM, 'kind', 'select', 'Kind', options('Tent', 'Cottage')),
    field(ROOM, 'rate', 'money', 'Rate', { currency: 'KES' }),
    field(ROOM, 'cost', 'money', 'Cost', { currency: 'KES' }),
    object(BOOKING, 'Booking', 'Bookings', 'reference'),
    field(BOOKING, 'reference', 'text', 'Reference'),
    field(BOOKING, 'guest', 'relation', 'Guest', { target: GUEST }),
    field(BOOKING, 'room', 'relation', 'Room', { target: ROOM }),
    field(BOOKING, 'arrives', 'date', 'Arrives'),
    field(BOOKING, 'stage', 'status', 'Stage', options('Enquiry', 'Confirmed', 'Left')),
    define(`flow:${BOOKING}`, 'flow', {
      object: BOOKING,
      field: 'stage',
      name: 'Booking',
      initial: 'enquiry',
      states: {
        enquiry: { on: { confirm: { target: 'confirmed' } } },
        confirmed: { on: { leave: { target: 'left' } } },
        left: { type: 'final' },
      },
    }),
  );
  return lodge;
}
