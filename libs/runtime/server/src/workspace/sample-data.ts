import type { CommandContext, SampleAction, SampleDataPort, SampleDataPreview, SampleDataStatus } from '@ew/platform/commands';
import { SampleRecords, type ObjectModel, type RecordJson, type RecordRepository } from '@ew/platform/data';
import type { FileService } from '@ew/platform/files';
import type { ResolvedComponent } from '@ew/platform/layering';
import { jsonb, type TenantDatabase } from '@ew/platform/tenancy';
import type { RecordRules } from '@ew/runtime/flows';
import {
  sampleDaySchema,
  sampleFileSchema,
  samplePropsSchema,
  sampleRefSchema,
  sampleSteps,
  startingValue,
  type Actor,
  type SampleElement,
  type SampleProps,
} from '@ew/shared/contracts';
import { addDays, DomainError, instantInZone, isDomainError, isoDateInZone, toError, type Clock } from '@ew/shared/utils';

/** Conflicts named in a preview; the rest are only counted. */
const NAMED_CONFLICTS = 50;
/** An unexpected failure (a lost connection) is tried this many times before it is reported. */
const MAX_ATTEMPTS = 3;
/** Totals can depend on totals (an invoice, then its customer's balance); this deep is enough. */
const RECALCULATION_PASSES = 3;

export interface SampleDataDeps {
  readonly db: TenantDatabase;
  readonly clock: Clock;
  readonly records: Pick<RecordRepository, 'deleteMany'>;
  readonly workspace: (tenantId: string) => Promise<{
    readonly components: ReadonlyMap<string, ResolvedComponent>;
    readonly models: ReadonlyMap<string, ObjectModel>;
    readonly rules: RecordRules;
    readonly modules: ReadonlyMap<string, string>;
  }>;
  readonly files: Pick<FileService, 'add' | 'release'>;
  /** A file of an installed module's package. */
  readonly moduleFile: (module: string, version: string, path: string) => Promise<Uint8Array>;
  readonly timeZone: (tenantId: string) => Promise<string>;
  readonly access: (tenantId: string, actor: Actor) => CommandContext['access'];
  readonly execute: (ctx: CommandContext, command: string, input: unknown) => Promise<unknown>;
}

interface LoadedRecord {
  readonly object: string;
  readonly id: string;
  version: number;
}

/**
 * Sample data (ADR 0045): the records a workspace's setup defines for demos, loaded through the
 * normal commands and taken away again. The commands only leave a request; a worker carries it out,
 * each in one transaction that writes no events.
 */
export class SampleData implements SampleDataPort {
  private readonly samples: SampleRecords;

  constructor(private readonly deps: SampleDataDeps) {
    this.samples = new SampleRecords(deps.db);
  }

  async status(tenantId: string): Promise<SampleDataStatus> {
    const { components, models } = await this.deps.workspace(tenantId);
    const [counts, request] = await Promise.all([
      this.samples.counts(tenantId),
      this.deps.db.tx(tenantId, (q) => q.selectFrom('ew.sample_requests').select(['action', 'error']).executeTakeFirst()),
    ]);
    return {
      defined: samplesOf(components).map(({ id, props }) => ({
        id,
        name: props.name,
        ...(props.description !== undefined ? { description: props.description } : {}),
        records: props.elements.filter((e) => e.object !== undefined).length,
      })),
      loaded: [...counts].flatMap(([object, records]) => {
        const label = models.get(object)?.object.labelPlural;
        return label === undefined ? [] : [{ object, label, records }];
      }),
      running: (request?.action ?? null) as SampleAction | null,
      error: request?.error ?? null,
    };
  }

  async preview(tenantId: string): Promise<SampleDataPreview> {
    const plan = await this.samples.plan(tenantId, (await this.deps.workspace(tenantId)).models);
    return {
      records: total(plan.records),
      changed: plan.changed,
      used: plan.used.slice(0, NAMED_CONFLICTS),
      usedTotal: plan.used.length,
      kept: total(plan.keep),
    };
  }

  async request(ctx: CommandContext, action: SampleAction, keepUsed: boolean): Promise<void> {
    const asked = {
      action,
      keep_used: keepUsed,
      requested_by: jsonb(ctx.actor),
      requested_at: this.deps.clock.now(),
      attempts: 0,
      error: null,
    };
    const taken = await this.deps.db.tx(ctx.tenantId, (q) =>
      q
        .insertInto('ew.sample_requests')
        .values({ tenant_id: ctx.tenantId, ...asked })
        .onConflict((c) => c.column('tenant_id').doUpdateSet(asked).where('ew.sample_requests.action', 'is', null))
        .returning('tenant_id')
        .executeTakeFirst(),
    );
    if (!taken) throw new DomainError('CONFLICT', 'Sample data is being changed already; wait until that is done');
  }

  /**
   * Carry out the oldest waiting request, if there is one, and say whether there was. The request's
   * row stays locked meanwhile, so one worker runs it; if that worker stops, everything rolls back
   * and another starts it again.
   */
  async runNext(): Promise<boolean> {
    let unexpected: unknown;
    const found = await this.deps.db.systemTx(async (q) => {
      const request = await q
        .selectFrom('ew.sample_requests')
        .selectAll()
        .where('action', 'is not', null)
        .where('tenant_id', 'not in', q.selectFrom('ew.tenants').select('id').where('suspended_at', 'is not', null))
        // One that keeps failing does not hold up the others.
        .orderBy('attempts')
        .orderBy('requested_at')
        .limit(1)
        .forUpdate()
        .skipLocked()
        .executeTakeFirst();
      if (!request) return false;
      const mine = q.updateTable('ew.sample_requests').where('tenant_id', '=', request.tenant_id);
      try {
        await this.run(request.tenant_id, request.requested_by as Actor, request.action as SampleAction, request.keep_used);
        await mine.set({ action: null, error: null }).execute();
      } catch (e) {
        if (isDomainError(e)) await mine.set({ action: null, error: e.message }).execute();
        else {
          unexpected = e;
          const attempts = request.attempts + 1;
          await mine
            .set(
              attempts < MAX_ATTEMPTS
                ? { attempts }
                : { action: null, error: 'Something went wrong on our side and nothing was changed. Try again.' },
            )
            .execute();
        }
      }
      return true;
    });
    if (unexpected !== undefined) throw toError(unexpected);
    return found;
  }

  private async run(tenantId: string, actor: Actor, action: SampleAction, keepUsed: boolean): Promise<void> {
    await this.deps.db.joined(tenantId, { holdEvents: true }, async () => {
      if (action !== 'load') await this.remove(tenantId, actor, keepUsed);
      if (action !== 'remove') await this.load(tenantId, actor);
    });
  }

  private async remove(tenantId: string, actor: Actor, keepUsed: boolean): Promise<void> {
    const { models } = await this.deps.workspace(tenantId);
    const plan = await this.samples.plan(tenantId, models);
    if (plan.used.length > 0 && !keepUsed)
      throw new DomainError('CONFLICT', 'Someone linked a record to a sample record meanwhile; look at what is in use and decide again');
    const kept = new Set([...plan.keep.values()].flat());
    await this.samples.release(tenantId, [...kept]);
    for (const [object, ids] of plan.records) {
      const m = models.get(object);
      const gone = ids.filter((id) => !kept.has(id));
      if (!m || gone.length === 0) continue;
      await this.deps.records.deleteMany({ tenantId, actor }, m, gone);
      // Nobody can restore these records, so their files go too.
      await this.deps.files.release(tenantId, gone);
    }
    await this.samples.removed(tenantId, models, [...models.keys()]);
  }

  private async load(tenantId: string, actor: Actor): Promise<void> {
    const view = await this.deps.workspace(tenantId);
    const { models, rules } = view;
    // A request that was carried out just before its worker stopped starts again, and finds its records.
    const there = await this.samples.counts(tenantId);
    if ([...there.keys()].some((object) => models.has(object))) return;
    const timeZone = await this.deps.timeZone(tenantId);
    const day = (n: number, time?: string): string => {
      const date = addDays(isoDateInZone(this.deps.clock.now(), timeZone), n);
      return time === undefined ? date : instantInZone(date, time, timeZone).toISOString();
    };
    const ctx: CommandContext = { tenantId, actor, access: everyRole(this.deps.access(tenantId, actor)) };
    const all: LoadedRecord[] = [];
    for (const { props, module } of samplesOf(view.components)) {
      const photo = async (path: string): Promise<{ name: string; bytes: Uint8Array }> => {
        const version = view.modules.get(module ?? '');
        if (module === undefined || version === undefined)
          throw new DomainError('VALIDATION_FAILED', 'Only a sample of a module can name files');
        const bytes = await this.deps.moduleFile(module, version, path).catch(() => {
          throw new DomainError('NOT_FOUND', `The module has no file ${path}`);
        });
        return { name: path.split('/').at(-1) ?? path, bytes };
      };
      const made = new Map<string, LoadedRecord>();
      for (const el of sampleSteps(props.elements)) {
        try {
          const record = await this.step(ctx, el, made, models, rules, day, photo);
          if (el.object !== undefined) all.push(record);
          made.set(el.id, record);
        } catch (e) {
          if (isDomainError(e)) throw new DomainError(e.code, `${props.name}, "${el.id}": ${e.message}`, e.details);
          throw e;
        }
      }
    }
    await this.recalculate(ctx, all, models, rules);
    await this.samples.mark(tenantId, models, idsByObject(all));
  }

  /** Run one element: make its record or change an earlier one, then make its status changes. */
  private async step(
    ctx: CommandContext,
    el: SampleElement,
    made: ReadonlyMap<string, LoadedRecord>,
    models: ReadonlyMap<string, ObjectModel>,
    rules: RecordRules,
    day: (n: number, time?: string) => string,
    moduleFile: (path: string) => Promise<{ name: string; bytes: Uint8Array }>,
  ): Promise<LoadedRecord> {
    const earlier = el.change !== undefined ? made.get(el.change) : undefined;
    const object = earlier?.object ?? el.object ?? '';
    const given: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(el.values)) {
      const paths = filePaths(value);
      const field = models.get(object)?.fields.find((f) => f.key === key);
      if (paths.length === 0 || !field) given[key] = sampleValue(value, made, day);
      else {
        const added: { id: string }[] = [];
        for (const path of paths) added.push(await this.deps.files.add(ctx, field, await moduleFile(path)));
        given[key] = added;
      }
    }
    const record = earlier ?? { object, id: '', version: 0 };
    let saved: RecordJson | undefined;
    if (!earlier) {
      const values = { ...defaultsOf(models.get(object), rules, day(0)), ...given };
      saved = (await this.deps.execute(ctx, 'records.create', { object, values })) as RecordJson;
    } else if (Object.keys(given).length > 0) {
      const { id, version } = await this.current(ctx, record);
      saved = (await this.deps.execute(ctx, 'records.update', { object, id, version, values: given })) as RecordJson;
    }
    let at = saved ?? (await this.current(ctx, record));
    for (const event of el.events)
      at = (await this.deps.execute(ctx, 'records.transition', { object, id: at.id, version: at.version, event })) as RecordJson;
    return { object, id: at.id, version: at.version };
  }

  /** A record as it is now: later elements may have changed its totals. */
  private async current(ctx: CommandContext, r: LoadedRecord): Promise<RecordJson> {
    return (await this.deps.execute(ctx, 'records.get', { object: r.object, id: r.id })) as RecordJson;
  }

  /**
   * Work out totals over other records once more. Normally a workflow refreshes some of them, and
   * none runs here.
   */
  private async recalculate(
    ctx: CommandContext,
    all: readonly LoadedRecord[],
    models: ReadonlyMap<string, ObjectModel>,
    rules: RecordRules,
  ): Promise<void> {
    const totalled = all.filter((r) => {
      const m = models.get(r.object);
      return m && rules.aggregatesFor(r.object).length > 0 && rules.calculatedFields(r.object, m.fields).length > 0;
    });
    for (let pass = 0, moved = true; moved && pass < RECALCULATION_PASSES; pass += 1) {
      moved = false;
      for (const r of totalled) {
        const { version } = (await this.deps.execute(ctx, 'records.recalculate', { object: r.object, id: r.id })) as RecordJson;
        if (version !== r.version) moved = true;
        r.version = version;
      }
    }
  }
}

function samplesOf(components: ReadonlyMap<string, ResolvedComponent>): { id: string; props: SampleProps; module: string | undefined }[] {
  return [...components.values()].flatMap((c) => {
    if (c.type !== 'sample') return [];
    const props = samplePropsSchema.safeParse(c.props);
    return props.success ? [{ id: c.id, props: props.data, module: /^module:(.+)$/.exec(c.definedBy)?.[1] }] : [];
  });
}

/** What the form would have filled in. */
function defaultsOf(m: ObjectModel | undefined, rules: RecordRules, today: string): Record<string, unknown> {
  if (!m) return {};
  const calculated = new Set(rules.calculatedFields(m.object.key, m.fields));
  return Object.fromEntries(
    m.fields.flatMap((f) =>
      f.defaultValue !== undefined && f.type !== 'status' && !calculated.has(f.key) ? [[f.key, startingValue(f, today)]] : [],
    ),
  );
}

/** The module files a value names: one, or a list. */
function filePaths(value: unknown): string[] {
  return (Array.isArray(value) ? value : [value]).flatMap((v) => {
    const file = sampleFileSchema.safeParse(v);
    return file.success ? [file.data.$file] : [];
  });
}

function sampleValue(value: unknown, made: ReadonlyMap<string, LoadedRecord>, day: (n: number, time?: string) => string): unknown {
  const ref = sampleRefSchema.safeParse(value);
  if (ref.success) return made.get(ref.data.$ref)?.id;
  const relative = sampleDaySchema.safeParse(value);
  if (relative.success) return day(relative.data.$day, relative.data.$time);
  return value;
}

/** Sample data may make a status change limited to some roles, so an owner can prepare a demo of it. */
function everyRole(access: CommandContext['access']): CommandContext['access'] {
  return Object.assign(Object.create(access) as CommandContext['access'], { holdsAnyRole: () => Promise.resolve(true) });
}

function idsByObject(records: readonly LoadedRecord[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of records) {
    const ids = out.get(r.object);
    if (ids) ids.push(r.id);
    else out.set(r.object, [r.id]);
  }
  return out;
}

const total = (byObject: ReadonlyMap<string, readonly string[]>): number => [...byObject.values()].reduce((n, ids) => n + ids.length, 0);
