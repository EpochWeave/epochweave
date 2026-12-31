import { assignedTo, flowPropsSchema, type Actor, type EventEnvelope, type FieldProps, withArticle } from '@ew/shared/contracts';
import type { EventHandler } from '@ew/platform/events';
import type { ObjectModel, RecordContext, RecordJson, RecordRepository } from '@ew/platform/data';
import type { ResolvedComponent } from '@ew/platform/layering';
import type { TenantDatabase } from '@ew/platform/tenancy';
import { stableUuid } from '@ew/runtime/workflows';
import { addDays, instantInZone, isDomainError, isoDateInZone, type Clock, eachApart } from '@ew/shared/utils';
import type { GroupedInput } from './notifications';

/** The hour of the workspace's day from which reminders go out. */
const REMIND_FROM_HOUR = 7;
/** Someone with more reminders than this on a day gets one line for them all. */
const EACH = 3;
/** At most this many records per date field are looked at in a day. */
const MOST = 1000;
const PAGE = 200;

interface RecordChange {
  readonly object: string;
  readonly id: string;
  readonly before: Record<string, unknown> | null;
  readonly after: Record<string, unknown> | null;
  readonly transition?: { readonly field: string; readonly to: string };
}

interface Due {
  readonly record: RecordJson;
  readonly field: FieldProps;
  readonly m: ObjectModel;
}

export interface RecordNoticesDeps {
  readonly db: TenantDatabase;
  readonly clock: Clock;
  readonly records: Pick<RecordRepository, 'list'>;
  readonly workspace: (tenantId: string) => Promise<{
    readonly models: ReadonlyMap<string, ObjectModel>;
    readonly components: ReadonlyMap<string, ResolvedComponent>;
  }>;
  readonly timeZone: (tenantId: string) => Promise<string>;
  /** The record as this person may read it; undefined when they may not. */
  readonly seenBy: (tenantId: string, userId: string, object: string, id: string) => Promise<RecordJson | undefined>;
  readonly nameOf: (tenantId: string, userId: string) => Promise<string | undefined>;
  readonly tell: (tenantId: string, userIds: readonly string[], n: GroupedInput) => Promise<void>;
}

/** The person behind an actor: themselves, or whoever the agent works for. */
const personOf = (a: Actor): string | undefined => (a.type === 'user' ? a.id : a.type === 'agent' ? a.onBehalfOf : undefined);

const without = (people: readonly (string | undefined)[], who: string | undefined): string[] => [
  ...new Set(people.filter((p): p is string => p !== undefined && p !== who)),
];

const upper = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

/** What a record is called, from what its reader may see. */
function called(m: ObjectModel, r: RecordJson): string {
  const key = m.object.titleField ?? m.fields.find((f) => f.type === 'text')?.key;
  const v = key === undefined ? undefined : r.values[key];
  return typeof v === 'string' && v !== '' ? v : typeof v === 'number' ? String(v) : upper(withArticle(lower(m.object.labelSingular)));
}

/**
 * Tells people about records that concern them (ADR 0054): one given to them, one of theirs that moved to another
 * stage, one shared with them, and a date that is near. Nobody is told what they did themselves, nor about a
 * record they may not read.
 */
export class RecordNotices {
  constructor(private readonly deps: RecordNoticesDeps) {}

  handlers(): EventHandler[] {
    return (['created', 'updated', 'transitioned'] as const).map((event) => ({
      name: `notices.record.${event}`,
      type: `record.${event}`,
      version: 1,
      handle: (e) => this.changed(e),
    }));
  }

  private async changed(e: EventEnvelope): Promise<void> {
    const change = e.payload as unknown as RecordChange;
    const { models, components } = await this.deps.workspace(e.tenantId);
    const m = models.get(change.object);
    if (!m || !change.after) return;
    const by = personOf(e.actor);
    const now = assignedTo(m.fields, change.after);
    const before = change.before ? assignedTo(m.fields, change.before) : [];
    const given = without(
      now.filter((id) => !before.includes(id)),
      by,
    );
    for (const person of given) await this.given(e, m, change.id, person, by);
    if (!change.transition) return;
    const record = await this.maker(e.tenantId, m, change.id);
    const theirs = without([...now, record], by).filter((id) => !given.includes(id));
    for (const person of theirs) await this.moved(e, m, change, person, by, components);
  }

  private async given(e: EventEnvelope, m: ObjectModel, id: string, person: string, by: string | undefined): Promise<void> {
    const r = await this.deps.seenBy(e.tenantId, person, m.object.key, id);
    if (!r) return;
    const from = by === undefined ? undefined : await this.deps.nameOf(e.tenantId, by);
    const body = from === undefined ? m.object.labelSingular : `${m.object.labelSingular}, from ${from}`;
    await this.deps.tell(e.tenantId, [person], {
      kind: 'assigned',
      title: `${called(m, r)} is assigned to you`,
      body,
      link: { object: m.object.key, record: id },
      group: `assigned:${m.object.key}`,
      several: (n) => ({ title: `${String(n)} ${lower(m.object.labelPlural)} are assigned to you`, body, link: { object: m.object.key } }),
      idFor: (u) => stableUuid(e.id, u, 'assigned'),
    });
  }

  private async moved(
    e: EventEnvelope,
    m: ObjectModel,
    change: RecordChange,
    person: string,
    by: string | undefined,
    components: ReadonlyMap<string, ResolvedComponent>,
  ): Promise<void> {
    const r = await this.deps.seenBy(e.tenantId, person, m.object.key, change.id);
    const field = change.transition?.field;
    // A stage they may not see is not told either.
    if (!r || field === undefined || r.values[field] === undefined) return;
    const name = by === undefined ? undefined : await this.deps.nameOf(e.tenantId, by);
    const stage = stageName(m, components, field, change.transition?.to ?? '');
    await this.deps.tell(e.tenantId, [person], {
      kind: 'moved',
      title: `${called(m, r)} is now ${stage}`,
      body: name === undefined ? m.object.labelSingular : `${m.object.labelSingular}, moved by ${name}`,
      link: { object: m.object.key, record: change.id },
      // Several moves of one record are one line, saying where it is now.
      group: `moved:${change.id}`,
      idFor: (u) => stableUuid(e.id, u, 'moved'),
    });
  }

  private async maker(tenantId: string, m: ObjectModel, id: string): Promise<string | undefined> {
    const found = await this.deps.records.list(system(tenantId), m, { filter: [{ field: 'id', op: 'eq', value: id }], limit: 1 });
    const made = found.records[0]?.createdBy;
    return made && personOf(made);
  }

  async shared(tenantId: string, by: Actor, m: ObjectModel, r: RecordJson, people: readonly string[]): Promise<void> {
    const sharer = personOf(by);
    const name = sharer === undefined ? undefined : await this.deps.nameOf(tenantId, sharer);
    for (const person of without(people, sharer)) {
      const seen = await this.deps.seenBy(tenantId, person, m.object.key, r.id);
      if (!seen) continue;
      await this.deps.tell(tenantId, [person], {
        kind: 'shared',
        title: `${called(m, seen)} was shared with you`,
        body: name === undefined ? m.object.labelSingular : `${m.object.labelSingular}, by ${name}`,
        link: { object: m.object.key, record: r.id },
        group: `shared:${r.id}`,
      });
    }
  }

  /** Send the day's reminders of every workspace whose morning has come. Returns how many workspaces had their turn. */
  async remind(): Promise<number> {
    const { db, clock } = this.deps;
    const tenants = await db.systemDb
      .selectFrom('ew.tenants as t')
      .select('t.id')
      .where('t.suspended_at', 'is', null)
      .where('t.deletion_due_at', 'is', null)
      // A copy to try things in must not remind anyone of the real dates again.
      .where('t.id', 'not in', db.systemDb.selectFrom('ew.sandboxes').select('tenant_id'))
      .execute();
    let done = 0;
    await eachApart(tenants, async ({ id }) => {
      const zone = await this.deps.timeZone(id);
      const today = isoDateInZone(clock.now(), zone);
      const from = instantInZone(today, `${String(REMIND_FROM_HOUR).padStart(2, '0')}:00`, zone);
      if (clock.now() < from || (await this.hadTurn(id, today))) return;
      await this.remindOne(id, today, zone);
      await db.tx(id, async (q) => {
        await q.deleteFrom('ew.reminder_days').where('day', '<', today).execute();
        await q
          .insertInto('ew.reminder_days')
          .values({ tenant_id: id, day: today })
          .onConflict((c) => c.doNothing())
          .execute();
      });
      done++;
    });
    return done;
  }

  private async hadTurn(tenantId: string, day: string): Promise<boolean> {
    const row = await this.deps.db.tx(tenantId, (q) =>
      q.selectFrom('ew.reminder_days').select('day').where('day', '=', day).executeTakeFirst(),
    );
    return row !== undefined;
  }

  private async remindOne(tenantId: string, today: string, zone: string): Promise<void> {
    const { models, components } = await this.deps.workspace(tenantId);
    const due = new Map<string, Due[]>();
    for (const m of models.values())
      for (const field of m.fields) {
        if (field.remind === undefined || (field.type !== 'date' && field.type !== 'datetime')) continue;
        for (const record of await this.on(tenantId, m, field, addDays(today, field.remind), zone)) {
          if (isOver(m, components, record)) continue;
          const assigned = assignedTo(m.fields, record.values);
          for (const person of without(assigned.length > 0 ? assigned : [personOf(record.createdBy)], undefined))
            due.set(person, [...(due.get(person) ?? []), { record, field, m }]);
        }
      }
    for (const [person, all] of due) await this.remindPerson(tenantId, today, person, all);
  }

  private async remindPerson(tenantId: string, today: string, person: string, all: readonly Due[]): Promise<void> {
    const seen: { d: Due; r: RecordJson }[] = [];
    for (const d of all) {
      const r = await this.deps.seenBy(tenantId, person, d.m.object.key, d.record.id);
      if (r?.values[d.field.key] !== undefined) seen.push({ d, r });
    }
    const line = ({ d, r }: { d: Due; r: RecordJson }): string => `${called(d.m, r)}: ${lower(d.field.label)} ${when(d.field.remind ?? 0)}`;
    if (seen.length > EACH) {
      const objects = new Set(seen.map(({ d }) => d.m.object.key));
      const [only] = objects;
      await this.deps.tell(tenantId, [person], {
        kind: 'reminder',
        title: `${String(seen.length)} dates are coming up`,
        body: `${seen.slice(0, EACH).map(line).join('; ')}; and ${String(seen.length - EACH)} more`,
        ...(objects.size === 1 && only !== undefined ? { link: { object: only } } : {}),
        idFor: (u) => stableUuid(tenantId, today, u, 'reminders'),
      });
      return;
    }
    for (const one of seen)
      await this.deps.tell(tenantId, [person], {
        kind: 'reminder',
        title: line(one),
        body: one.d.m.object.labelSingular,
        link: { object: one.d.m.object.key, record: one.r.id },
        idFor: (u) => stableUuid(tenantId, today, u, one.r.id, one.d.field.key),
      });
  }

  /** Records whose date falls on this day of the workspace. */
  private async on(tenantId: string, m: ObjectModel, field: FieldProps, day: string, zone: string): Promise<RecordJson[]> {
    const filter =
      field.type === 'date'
        ? [{ field: field.key, op: 'eq' as const, value: day }]
        : [
            { field: field.key, op: 'gte' as const, value: instantInZone(day, '00:00', zone).toISOString() },
            { field: field.key, op: 'lt' as const, value: instantInZone(addDays(day, 1), '00:00', zone).toISOString() },
          ];
    const out: RecordJson[] = [];
    let after: string | undefined;
    do {
      const page = await this.deps.records.list(system(tenantId), m, { filter, limit: PAGE, ...(after !== undefined ? { after } : {}) });
      out.push(...page.records);
      after = page.next;
    } while (after !== undefined && out.length < MOST);
    return out;
  }
}

const system = (tenantId: string): RecordContext => ({ tenantId, actor: { type: 'system', id: 'notices' } });

const when = (days: number): string => (days === 0 ? 'is today' : days === 1 ? 'is tomorrow' : `is in ${String(days)} days`);

function flowsOf(m: ObjectModel, components: ReadonlyMap<string, ResolvedComponent>) {
  return [...components.values()].flatMap((c) => {
    if (c.type !== 'flow') return [];
    const p = flowPropsSchema.safeParse(c.props);
    return p.success && p.data.object === m.object.key ? [p.data] : [];
  });
}

/** A record that reached the end of its stages needs no reminder. */
function isOver(m: ObjectModel, components: ReadonlyMap<string, ResolvedComponent>, r: RecordJson): boolean {
  return flowsOf(m, components).some((f) => {
    const at = r.values[f.field];
    return typeof at === 'string' && f.states[at]?.type === 'final';
  });
}

function stageName(m: ObjectModel, components: ReadonlyMap<string, ResolvedComponent>, field: string, to: string): string {
  const option = m.fields.find((f) => f.key === field)?.options?.find((o) => o.id === to)?.label;
  return option ?? flowsOf(m, components).find((f) => f.field === field)?.states[to]?.label ?? to;
}

/** Whether an error means the person may not read it (or it is gone). */
export const isUnseen = (e: unknown): boolean => isDomainError(e) && (e.code === 'NOT_FOUND' || e.code === 'FORBIDDEN');
