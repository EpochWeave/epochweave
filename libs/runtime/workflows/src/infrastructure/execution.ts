import { addDuration, resolveValue, stableUuid } from '../domain/values';
import type { CommandContext } from '@ew/platform/commands';
import type { ResolvedComponent } from '@ew/platform/layering';
import { jsonb } from '@ew/platform/tenancy';
import {
  aiOutputType,
  APPROVAL_OUTPUT_TYPE,
  FORM_FIELD_ENGINE_TYPE,
  groupsOutputType,
  type GroupsStepShape,
  recordEngineType,
  SHARE_OUTPUT_TYPE,
  type Actor,
  type EngineType,
  type WorkflowStep,
  type WorkflowValue,
  parseModuleEventRef,
  type AiQuestion,
} from '@ew/shared/contracts';
import { DomainError, isDomainError, isUuid, type Clock } from '@ew/shared/utils';
import { conform } from '../domain/answers';
import { Scope, fieldsOf, asVariable, groupVariable, type Links } from '../domain/variables';
import { linksAs } from './links';
import type { WorkflowEngineDeps } from './engine-deps';
import type { Formulas } from './formulas';
import type { Journal } from './journal';
import { subjectOf, type RunRow, type JournalEntry, type TaskRow } from './rows';
import type { WorkflowTasks } from './tasks';

const MAX_ITEMS = 100;
/** Tries to change a record that others are saving too. */
const WRITE_ATTEMPTS = 5;

/** What a run's steps act through. */
export interface ExecutionParts {
  readonly deps: WorkflowEngineDeps;
  readonly clock: Clock;
  readonly formulas: Formulas;
  readonly journal: Pick<Journal, 'record' | 'takeTurn'>;
  readonly tasks: Pick<WorkflowTasks, 'at' | 'create' | 'expire'>;
}

/** Not a failure: a run stops here and continues when woken (at `until`, or when a task is answered). */
export class Wait extends Error {
  constructor(readonly until: Date | undefined) {
    super('waiting');
  }
}

/** A document to attach: which layout, and of which record. */
interface EmailAttachment {
  readonly document: string;
  readonly record: WorkflowValue;
}

interface Condition {
  readonly field: string;
  readonly op: string;
  readonly value?: WorkflowValue;
}
/** Holds when it, or any of `or`, does. */
interface Filter extends Condition {
  readonly or?: readonly Condition[];
}

/** What is counted to see who has the fewest. */
interface Load {
  readonly object: string;
  readonly field: string;
  readonly filter?: readonly Filter[];
}

/** One replay of one run. */
export class Execution {
  current: string | undefined;
  /** What each step was given this time, recorded with how it ended (ADR 0041). */
  readonly inputs = new Map<string, unknown>();

  constructor(
    private readonly w: ExecutionParts,
    private readonly run: RunRow,
    private readonly journal: Map<string, JournalEntry>,
    private readonly components: ReadonlyMap<string, ResolvedComponent>,
  ) {}

  private ctx(): CommandContext {
    const a = this.run.actor;
    const via = { workflow: this.run.workflow, run: this.run.id, depth: this.run.depth };
    const actor: Actor = a.type === 'user' ? { ...a, via } : a.type === 'agent' ? { ...a, via } : a;
    return { tenantId: this.run.tenant_id, actor, access: this.w.deps.access(this.run.tenant_id, actor) };
  }

  /** What the run's formulas read through links, as the person it acts for. */
  links(): Links {
    return linksAs(this.w.deps, this.ctx(), this.components);
  }

  private exec(command: string, input: unknown): Promise<unknown> {
    return this.w.deps.execute(this.ctx(), command, input);
  }

  private async done(path: string, output: unknown): Promise<void> {
    const input = this.inputs.get(path);
    await this.w.journal.record(this.run, path, 'done', output, undefined, input !== undefined ? { input } : {});
    this.journal.set(path, { status: 'done', output, wake_at: null });
  }

  /** Note what a step is given, before it acts; the value is what its formulas worked out to. */
  private given<T>(path: string, input: T): T {
    this.inputs.set(path, input);
    return input;
  }

  /** The step that was running when the run failed: its input and the error (ADR 0041). */
  async failed(error: { code: string; message: string; details?: unknown }): Promise<void> {
    if (this.current === undefined) return;
    const input = this.inputs.get(this.current);
    await this.w.journal.record(this.run, this.current, 'failed', null, undefined, { ...(input !== undefined ? { input } : {}), error });
  }

  private resolve(v: WorkflowValue | undefined, scope: Scope): Promise<unknown> {
    return resolveValue(v, (f) => this.w.formulas.evaluate(f, scope));
  }

  private recordType(object: string): EngineType {
    return recordEngineType(fieldsOf(this.components, object));
  }

  async steps(steps: readonly WorkflowStep[], prefix: string, scope: Scope): Promise<Scope> {
    let s = scope;
    for (const step of steps) {
      const path = `${prefix}${step.id}`;
      if (step.type === 'onlyIf') {
        if (!(await this.goesOn(step, path, s))) break;
      } else s = await this.step(step, path, s);
    }
    return scope; // outputs inside a block are not visible after it
  }

  /** Whether the steps after this one run. What was found once holds for the rest of the run. */
  private async goesOn(step: WorkflowStep, path: string, scope: Scope): Promise<boolean> {
    this.current = path;
    const entry = this.journal.get(path);
    if (entry?.status === 'done') return (entry.output as { goesOn: boolean }).goesOn;
    const when = step['when'] as string;
    this.given(path, { when });
    const goesOn = (await this.w.formulas.evaluate(when, scope)) === true;
    await this.done(path, { goesOn });
    return goesOn;
  }

  /** Change a record as it now is. Someone may save it between reading and writing; then nothing was written, and it is read again. */
  private async onNewest<T>(read: () => Promise<{ version: number }>, write: (version: number) => Promise<T>): Promise<T> {
    for (let attempt = 1; ; attempt += 1) {
      const { version } = await read();
      try {
        return await write(version);
      } catch (e) {
        if (!(isDomainError(e) && e.code === 'VERSION_CONFLICT') || attempt === WRITE_ATTEMPTS) throw e;
      }
    }
  }

  /** The object of the records that are shared out among; none when it is among people. */
  private sharedObject(st: Record<string, unknown>, scope: Scope): string | undefined {
    const { list } = st['among'] as { list?: { $formula: string } };
    return list && scope.objects[list.$formula.trim()];
  }

  private shareType(st: Record<string, unknown>, scope: Scope): EngineType {
    const object = this.sharedObject(st, scope);
    return object !== undefined ? this.recordType(object) : SHARE_OUTPUT_TYPE;
  }

  /** What a step's filters ask, with their values worked out. */
  private filters(asked: readonly Filter[] | undefined, scope: Scope): Promise<Record<string, unknown>[]> {
    const one = async (f: Condition): Promise<Record<string, unknown>> => ({
      field: f.field,
      op: f.op,
      value: await this.resolve(f.value, scope),
    });
    return Promise.all((asked ?? []).map(async (f) => ({ ...(await one(f)), ...(f.or ? { or: await Promise.all(f.or.map(one)) } : {}) })));
  }

  /** Who has the fewest records, those who have none first of all; of several, the first. */
  private async fewest(ids: readonly string[], load: Load, scope: Scope): Promise<string> {
    const filter = await this.filters(load.filter, scope);
    const { groups } = (await this.exec('records.count', { object: load.object, filter, groupBy: load.field })) as {
      groups?: { value: string | null; count: number }[];
    };
    const has = new Map((groups ?? []).map((g) => [g.value, g.count]));
    const [least = ''] = [...ids].sort((a, b) => (has.get(a) ?? 0) - (has.get(b) ?? 0) || (a < b ? -1 : 1));
    return least;
  }

  private async idFrom(st: Record<string, unknown>, path: string, scope: Scope): Promise<string> {
    const id = await this.w.formulas.evaluate((st['record'] as { $formula: string }).$formula, scope);
    if (typeof id !== 'string') throw new DomainError('VALIDATION_FAILED', `${path}: the record formula gave no id`);
    return id;
  }

  /** Make a record with an id of the run's own, so that a step done twice makes it once. */
  private async create(object: string | undefined, values: unknown, path: string): Promise<unknown> {
    const id = stableUuid(this.run.id, path);
    try {
      return await this.exec('records.create', { object, values, id });
    } catch (e) {
      // Created before a restart: the id is ours.
      if (!(isDomainError(e) && e.code === 'CONFLICT' && e.details['reason'] === 'id')) throw e;
      return this.exec('records.get', { object, id });
    }
  }

  private async step(step: WorkflowStep, path: string, scope: Scope): Promise<Scope> {
    this.current = path;
    const st = step as WorkflowStep & Record<string, unknown>;
    const entry = this.journal.get(path);
    const object = st['object'] as string | undefined;
    if (entry?.status === 'done' && step.type !== 'branch' && step.type !== 'iterator')
      return step.type === 'share'
        ? scope.with(step.id, this.shareType(st, scope), entry.output, this.sharedObject(st, scope))
        : scope.with(step.id, this.outputType(st), entry.output, step.type === 'recordGroups' ? undefined : object);
    switch (step.type) {
      case 'recordCreate': {
        const values = (await this.resolve(st['values'] as WorkflowValue, scope)) as Record<string, unknown>;
        this.given(path, { object, values });
        const out = asVariable(await this.create(object, values, path));
        await this.done(path, out);
        return scope.with(step.id, this.recordType(object ?? ''), out, object);
      }
      case 'recordUpsert': {
        const match = st['match'] as string;
        const values = (await this.resolve(st['values'] as WorkflowValue, scope)) as Record<string, unknown>;
        this.given(path, { object, match, values });
        const value = values[match];
        const field = fieldsOf(this.components, object ?? '').find((f) => f.key === match)?.label ?? match;
        if (value === null || value === undefined || value === '')
          throw new DomainError('VALIDATION_FAILED', `${field} is empty, so there is nothing to find the record by`);
        const { records } = (await this.exec('records.list', {
          object,
          filter: [{ field: match, op: 'eq', value }],
          limit: 2,
        })) as { records: { id: string }[] };
        if (records.length > 1)
          throw new DomainError('CONFLICT', `More than one record has this ${field}, so it is not clear which to change`);
        const found = records[0]?.id;
        const saved =
          found === undefined
            ? await this.create(object, values, path)
            : await this.onNewest(
                () => this.exec('records.get', { object, id: found }) as Promise<{ version: number }>,
                (version) => this.exec('records.update', { object, id: found, version, values }),
              );
        const out = asVariable(saved);
        await this.done(path, out);
        return scope.with(step.id, this.recordType(object ?? ''), out, object);
      }
      case 'recordDelete': {
        const id = await this.idFrom(st, path, scope);
        const input = this.given(path, { object, record: id });
        let out = entry?.status === 'started' ? (entry.output as Record<string, unknown>) : undefined;
        await this.onNewest(
          async () => {
            try {
              const current = (await this.exec('records.get', { object, id })) as { version: number };
              out = asVariable(current);
              await this.w.journal.record(this.run, path, 'started', out, undefined, { input });
              return current;
            } catch (e) {
              // Deleted before a restart: the step already happened.
              if (isDomainError(e) && e.code === 'NOT_FOUND' && entry?.status === 'started') return { version: 0 };
              throw e;
            }
          },
          (version) => (version === 0 ? Promise.resolve(null) : this.exec('records.delete', { object, id, version })),
        );
        await this.done(path, out ?? null);
        return scope.with(step.id, this.recordType(object ?? ''), out ?? null, object);
      }
      case 'recordUpdate':
      case 'recordTransition': {
        const id = await this.idFrom(st, path, scope);
        for (let attempt = 1; ; attempt += 1) {
          const current = (await this.exec('records.get', { object, id })) as { version: number };
          // Started before a restart and the record moved on since: the step already happened.
          if (attempt === 1 && entry?.status === 'started' && current.version !== (entry.output as { version: number }).version) {
            const out = asVariable(current);
            await this.done(path, out);
            return scope.with(step.id, this.recordType(object ?? ''), out, object);
          }
          const values = step.type === 'recordUpdate' ? await this.resolve(st['values'] as WorkflowValue, scope) : undefined;
          const input = this.given(
            path,
            step.type === 'recordUpdate' ? { object, record: id, values } : { object, record: id, event: st['event'] },
          );
          await this.w.journal.record(this.run, path, 'started', { version: current.version }, undefined, { input });
          try {
            const rec =
              step.type === 'recordUpdate'
                ? await this.exec('records.update', { object, id, version: current.version, values })
                : await this.exec('records.transition', { object, id, version: current.version, event: st['event'] });
            const out = asVariable(rec);
            await this.done(path, out);
            return scope.with(step.id, this.recordType(object ?? ''), out, object);
          } catch (e) {
            // Someone saved the record between reading and writing it, so nothing was written: look again.
            if (!(isDomainError(e) && e.code === 'VERSION_CONFLICT') || attempt === WRITE_ATTEMPTS) throw e;
          }
        }
      }
      case 'recordFind': {
        const filter = await this.filters(st['filter'] as readonly Filter[] | undefined, scope);
        const limit = st['limit'] as number | undefined;
        const sort = st['sort'] as readonly { field: string; direction: string }[] | undefined;
        const listInput = this.given(path, { object, filter, ...(sort ? { sort } : {}), limit: limit ?? MAX_ITEMS });
        const page = (await this.exec('records.list', listInput)) as { records: unknown[]; next?: string | null };
        if (limit === undefined && page.next != null)
          throw new DomainError(
            'VALIDATION_FAILED',
            `More than ${String(MAX_ITEMS)} records match; narrow the search, or say how many to take`,
          );
        const out = page.records.map(asVariable);
        await this.done(path, out);
        return scope.with(step.id, { list: this.recordType(object ?? '') }, out, object);
      }
      case 'recordGroups': {
        const shape = st as unknown as GroupsStepShape & {
          limit?: number;
          filter?: readonly Filter[];
        };
        const typed = groupsOutputType((o) => fieldsOf(this.components, o), shape);
        if (typed.type === undefined) throw new DomainError('VALIDATION_FAILED', `${path}: ${typed.problems.join('; ')}`);
        const filter = await this.filters(shape.filter, scope);
        const limit = shape.limit ?? MAX_ITEMS;
        this.given(path, { object, groupBy: shape.groupBy.map((g) => g.field), sums: [...shape.sums], filter, limit });
        // One more than the limit is asked for, so a list that does not fit fails instead of being cut.
        const page = (await this.exec('records.groups', {
          object,
          groupBy: shape.groupBy.map((g) => g.field),
          sums: [...shape.sums],
          filter,
          limit: limit + 1,
        })) as {
          rows: { keys: unknown[]; sums: Record<string, string | null>; currencies: Record<string, string | null>; count: number }[];
        };
        if (page.rows.length > limit)
          throw new DomainError('VALIDATION_FAILED', `${path}: more than ${limit} groups; narrow the filters or raise the limit`);
        const out = page.rows.map((r) => groupVariable(r, shape));
        await this.done(path, out);
        return scope.with(step.id, typed.type, out);
      }
      case 'share': {
        const among = st['among'] as { role?: string; list?: { $formula: string } };
        const how = st['how'] as 'turn' | 'fewest' | 'random';
        const listed = among.list ? await this.w.formulas.evaluate(among.list.$formula, scope) : undefined;
        const records = Array.isArray(listed) ? (listed as { id: string }[]) : [];
        const people = among.role !== undefined ? await this.w.deps.peopleWith?.(this.run.tenant_id, [among.role]) : undefined;
        if (among.role !== undefined && !people)
          throw new DomainError('NOT_CONFIGURED', 'Sharing out among people is not set up on this server');
        // In one order for good, whatever order they were found in, so that taking turns goes round.
        const ids = [...(people ?? records.map((r) => r.id))].sort();
        this.given(path, { among: ids, how });
        const [any] = ids;
        if (any === undefined)
          throw new DomainError(
            'VALIDATION_FAILED',
            people
              ? 'Nobody has this role, so there is no one to share out to'
              : 'The list is empty, so there is nothing to share out among',
          );
        // Chosen before a restart: it stays who it was.
        const before = this.journal.get(`${path}#turn`)?.output as { picked: string } | undefined;
        const picked =
          before?.picked ??
          (how === 'turn'
            ? await this.w.journal.takeTurn(this.run, path, step.id, (last) =>
                last === undefined ? any : (ids.find((id) => id > last) ?? any),
              )
            : how === 'random'
              ? (ids[Math.floor(Math.random() * ids.length)] ?? any)
              : await this.fewest(ids, st['load'] as Load, scope));
        const out = people ? { person: picked } : records.find((r) => r.id === picked);
        if (out === undefined) throw new DomainError('CONFLICT', 'The one whose turn it was is no longer in the list');
        await this.done(path, out);
        return scope.with(step.id, this.shareType(st, scope), out, this.sharedObject(st, scope));
      }
      case 'command': {
        const commandInput = await this.resolve(st['input'] as WorkflowValue, scope);
        this.given(path, { command: st['command'], input: commandInput });
        const out = await this.exec(st['command'] as string, commandInput);
        await this.done(path, out ?? null);
        return scope;
      }
      case 'branch': {
        let choice: number;
        const chosen = this.journal.get(`${path}#choice`);
        if (chosen) choice = chosen.output as number;
        else {
          const branches = st['branches'] as { when: string }[];
          choice = -1;
          for (const [i, b] of branches.entries()) {
            if ((await this.w.formulas.evaluate(b.when, scope)) === true) {
              choice = i;
              break;
            }
          }
          await this.w.journal.record(this.run, `${path}#choice`, 'done', choice);
        }
        this.given(path, { conditions: (st['branches'] as { when: string; label?: string }[]).map((b) => b.label ?? b.when) });
        const steps =
          choice >= 0 ? (st['branches'] as { steps: WorkflowStep[] }[])[choice]?.steps : (st['otherwise'] as WorkflowStep[] | undefined);
        await this.steps(steps ?? [], `${path}/${choice}/`, scope);
        if (entry?.status !== 'done') await this.done(path, { branch: choice });
        return scope;
      }
      case 'iterator': {
        let items: unknown[];
        const saved = this.journal.get(`${path}#items`);
        if (saved) items = saved.output as unknown[];
        else {
          const v = await this.w.formulas.evaluate((st['over'] as { $formula: string }).$formula, scope);
          if (!Array.isArray(v)) throw new DomainError('VALIDATION_FAILED', `${path}: "over" did not give a list`);
          if (v.length > MAX_ITEMS) throw new DomainError('VALIDATION_FAILED', `${path}: at most ${MAX_ITEMS} items per iterator`);
          items = v;
          await this.w.journal.record(this.run, `${path}#items`, 'done', items);
        }
        this.given(path, { items });
        const overType = this.w.formulas.typeOf((st['over'] as { $formula: string }).$formula, scope);
        const itemType = overType !== undefined && typeof overType === 'object' && 'list' in overType ? overType.list : undefined;
        // The items of a list of records are records of its object, so their links can be followed too.
        const itemObject = scope.objects[(st['over'] as { $formula: string }).$formula.trim()];
        for (const [i, item] of items.entries())
          await this.steps(st['steps'] as WorkflowStep[], `${path}[${i}]/`, scope.with('item', itemType, item, itemObject));
        if (entry?.status !== 'done') await this.done(path, { items: items.length });
        return scope;
      }
      case 'fail': {
        const message = this.given(path, await this.resolve(st['message'] as WorkflowValue, scope));
        throw new DomainError('VALIDATION_FAILED', typeof message === 'string' && message.trim() !== '' ? message : 'The workflow stopped');
      }
      case 'delay': {
        const now = this.w.clock.now();
        let wake = entry?.wake_at ? new Date(entry.wake_at) : undefined;
        if (!wake) {
          if (st['for'] !== undefined) wake = addDuration(now, st['for'] as string);
          else {
            const d = await this.w.formulas.evaluate((st['until'] as { $formula: string }).$formula, scope);
            if (typeof d !== 'string') throw new DomainError('VALIDATION_FAILED', `${path}: "until" gave no date`);
            wake = new Date(`${d}T00:00:00Z`);
          }
          await this.w.journal.record(this.run, path, 'waiting', null, wake, { input: this.given(path, { until: wake.toISOString() }) });
        }
        if (wake > now) throw new Wait(wake);
        await this.done(path, { waitedUntil: wake.toISOString() });
        return scope;
      }
      case 'approval':
      case 'form': {
        const task = await this.w.tasks.at(this.run, path);
        if (!task) {
          const users = await Promise.all(
            ((st['assignees'] as { users?: { $formula: string }[] }).users ?? []).map((u) => this.w.formulas.evaluate(u.$formula, scope)),
          );
          const due = st['timeout'] !== undefined ? addDuration(this.w.clock.now(), st['timeout'] as string) : null;
          const task = {
            kind: step.type,
            title: st['title'] as string,
            description: st['description'] !== undefined ? await this.resolve(st['description'] as WorkflowValue, scope) : undefined,
            roles: (st['assignees'] as { roles?: string[] }).roles ?? [],
            users: users.filter((u): u is string => typeof u === 'string' && /^[0-9a-f-]{36}$/.test(u)),
            fields: (st['fields'] as TaskRow['fields'] | undefined) ?? null,
            due_at: due,
          };
          await this.w.tasks.create(this.run, path, task);
          const input = this.given(path, {
            title: task.title,
            ...(task.description !== undefined ? { description: task.description } : {}),
            roles: task.roles,
            users: task.users,
            ...(due ? { due: due.toISOString() } : {}),
          });
          await this.w.journal.record(this.run, path, 'waiting', null, due ?? undefined, { input });
          throw new Wait(due ?? undefined);
        }
        let out: Record<string, unknown>;
        if (task.status === 'done' && task.result) out = task.result;
        else if (task.status === 'open' && task.due_at && new Date(task.due_at) <= this.w.clock.now()) {
          await this.w.tasks.expire(this.run, task.id);
          if (st['onTimeout'] === 'fail') throw new DomainError('CONFLICT', `${st['title'] as string}: nobody answered in time`);
          out =
            step.type === 'approval'
              ? { decision: 'expired', comment: '', decidedBy: '' }
              : {
                  ...Object.fromEntries(((st['fields'] as { key: string }[] | undefined) ?? []).map((f) => [f.key, null])),
                  submittedBy: '',
                };
        } else if (task.status === 'open') throw new Wait(task.due_at ? new Date(task.due_at) : undefined);
        else throw new DomainError('CONFLICT', `${st['title'] as string} was ${task.status}`);
        await this.done(path, out);
        return scope.with(step.id, this.outputType(st), out);
      }
      case 'code':
      case 'extension': {
        const input = this.given(path, await this.resolve(st['input'] as WorkflowValue | undefined, scope));
        let raw: unknown;
        if (step.type === 'code') {
          const runner = this.w.deps.code;
          if (!runner) throw new DomainError('NOT_CONFIGURED', 'Code steps are not set up on this server');
          raw = await runner.run(st['source'] as string, input, { timeoutMs: (st['timeoutMs'] as number | undefined) ?? 1000 });
        } else {
          const ext = this.w.deps.extension;
          if (!ext) throw new DomainError('NOT_CONFIGURED', 'Extension steps are not set up on this server');
          raw = await ext(this.ctx(), st['extension'] as string, input);
        }
        const outputs = st['outputs'] as Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE> | undefined;
        const out = outputs ? conform(raw, outputs, path) : raw;
        await this.done(path, out ?? null);
        return scope.with(step.id, this.outputType(st), out);
      }
      case 'httpRequest': {
        const http = this.w.deps.http;
        if (!http) throw new DomainError('NOT_CONFIGURED', 'Web API steps are not set up on this server');
        const text = (v: unknown, what: string): string => {
          if (typeof v === 'string') return v;
          if (typeof v === 'number' || typeof v === 'boolean') return String(v);
          throw new DomainError('VALIDATION_FAILED', `${path}: ${what} must be text`);
        };
        const strings = async (rec: unknown, what: string): Promise<Record<string, string> | undefined> => {
          if (rec === undefined) return undefined;
          const r = (await this.resolve(rec as WorkflowValue, scope)) as Record<string, unknown>;
          return Object.fromEntries(Object.entries(r).map(([k, v]) => [k, text(v, `${what}.${k}`)]));
        };
        const query = await strings(st['query'], 'query');
        const headers = await strings(st['headers'], 'headers');
        const request = {
          method: st['method'] as 'GET',
          path: text(await this.resolve(st['path'] as WorkflowValue, scope), 'path'),
          ...(query ? { query } : {}),
          ...(headers ? { headers } : {}),
          ...(st['body'] !== undefined ? { body: await this.resolve(st['body'] as WorkflowValue, scope) } : {}),
        };
        this.given(path, { connection: st['connection'], ...request });
        const res = await http(this.run.tenant_id, st['connection'] as string, {
          ...request,
          // A retried step sends the same key, so APIs that honour it do not act twice.
          idempotencyKey: stableUuid(this.run.id, path),
        });
        if (!res.ok && st['failOnError'] !== false)
          throw new DomainError('UPSTREAM_FAILED', `${st['connection'] as string} answered ${res.status}`, {
            status: res.status,
            body: typeof res.body === 'string' ? res.body.slice(0, 500) : res.body,
          });
        const outputs = st['outputs'] as Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE> | undefined;
        const fields =
          outputs && res.ok ? conform(res.body, outputs, path) : Object.fromEntries(Object.keys(outputs ?? {}).map((k) => [k, null]));
        const out = { status: String(res.status), ok: res.ok, ...fields, ...(outputs ? {} : { body: res.body }) };
        await this.done(path, out);
        return scope.with(step.id, this.outputType(st), out);
      }
      case 'connectorAction': {
        const run = this.w.deps.connector;
        if (!run) throw new DomainError('NOT_CONFIGURED', 'Connector steps are not set up on this server');
        const input: Record<string, unknown> = {};
        for (const [k, v] of Object.entries((st['input'] as Record<string, WorkflowValue> | undefined) ?? {})) {
          const value = await this.resolve(v, scope);
          if (value !== null && value !== undefined) input[k] = value;
        }
        const connection = st['connection'] as string;
        // A retried step sends the same key, so services that honour it do not act twice.
        const pin = {
          ...(typeof st['connector'] === 'string' ? { connector: st['connector'] } : {}),
          ...(typeof st['version'] === 'string' ? { version: st['version'] } : {}),
        };
        this.given(path, { connection, action: st['action'], ...(pin.version !== undefined ? { version: pin.version } : {}), input });
        const res = await run(this.run.tenant_id, connection, st['action'] as string, input, stableUuid(this.run.id, path), pin);
        if (!res.ok && st['failOnError'] !== false)
          throw new DomainError(
            'UPSTREAM_FAILED',
            `${connection} answered ${String(res.status)}${res.error !== undefined ? `: ${res.error}` : ''}`,
            {
              status: res.status,
            },
          );
        const outputs = st['outputs'] as Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE> | undefined;
        let fields: Record<string, unknown> = Object.fromEntries(Object.keys(outputs ?? {}).map((k) => [k, null]));
        if (outputs && res.ok && res.data !== null && typeof res.data === 'object' && !Array.isArray(res.data)) {
          // Services often send ids as numbers; a text output takes them as text.
          const data = Object.fromEntries(
            Object.entries(res.data as Record<string, unknown>).map(([k, v]) => [
              k,
              outputs[k] === 'text' && (typeof v === 'number' || typeof v === 'boolean') ? String(v) : v,
            ]),
          );
          fields = conform(data, outputs, path);
        }
        const out = { status: String(res.status), ok: res.ok, ...fields, ...(outputs ? {} : { data: res.data }) };
        await this.done(path, out);
        return scope.with(step.id, this.outputType(st), out);
      }
      case 'aiAgent': {
        const { write, answer } = this.w.deps;
        if (!write || !answer) throw new DomainError('NOT_CONFIGURED', 'AI steps are not set up on this server');
        const instructions = await this.resolve(st['instructions'] as WorkflowValue, scope);
        const input = st['input'] !== undefined ? await this.resolve(st['input'] as WorkflowValue, scope) : null;
        this.given(path, { instructions, input });
        const asked = { instructions: typeof instructions === 'string' ? instructions : JSON.stringify(instructions), input };
        const questions = st['questions'] as readonly AiQuestion[] | undefined;
        const out = questions
          ? await answer(this.run.tenant_id, this.ctx().actor, { ...asked, questions })
          : {
              text: await write(this.run.tenant_id, this.ctx().actor, {
                ...asked,
                maxWords: (st['maxWords'] as number | undefined) ?? 200,
              }),
            };
        await this.done(path, out);
        return scope.with(step.id, this.outputType(st), out);
      }
      case 'notify': {
        const { notify } = this.w.deps;
        if (!notify) throw new DomainError('NOT_CONFIGURED', 'Notifications are not set up on this server');
        const text = async (v: unknown): Promise<string> => {
          const r = await this.resolve(v as WorkflowValue, scope);
          return typeof r === 'string' ? r : r === null || r === undefined ? '' : JSON.stringify(r);
        };
        const to = st['to'] as { roles?: string[]; people?: WorkflowValue[] };
        const named = await Promise.all((to.people ?? []).map((p) => this.resolve(p, scope)));
        const asked = st['opens'] as { object: string; record: WorkflowValue } | undefined;
        const record = asked ? await text(asked.record) : '';
        const started = subjectOf(this.run.trigger);
        const opens = asked && isUuid(record) ? { object: asked.object, record } : started;
        const message = {
          roles: to.roles ?? [],
          // A person field that is empty names nobody.
          people: named.flat().filter((id): id is string => typeof id === 'string' && isUuid(id)),
          title: (await text(st['title'])).trim() || this.run.definition.name,
          text: st['text'] !== undefined ? await text(st['text']) : '',
          ...(opens ? { opens } : {}),
        };
        this.given(path, message);
        const told = await notify(this.run.tenant_id, { ...message, key: stableUuid(this.run.id, path) });
        const out = { told: String(told) };
        await this.done(path, out);
        return scope.with(step.id, this.outputType(st), out);
      }
      case 'sendEmail': {
        const email = this.w.deps.email;
        if (!email) throw new DomainError('NOT_CONFIGURED', 'Email steps are not set up on this server');
        const list = async (v: unknown): Promise<string[]> => {
          const r = await this.resolve(v as WorkflowValue, scope);
          const all = (Array.isArray(r) ? r : [r]).filter((x) => x !== null && x !== '');
          if (!all.every((x): x is string => typeof x === 'string'))
            throw new DomainError('VALIDATION_FAILED', `${path}: recipients must be email addresses`);
          return all;
        };
        const textOf = async (v: unknown): Promise<string> => {
          const r = await this.resolve(v as WorkflowValue, scope);
          return typeof r === 'string' ? r : r === null ? '' : JSON.stringify(r);
        };
        const cc = st['cc'] !== undefined ? await list(st['cc']) : [];
        const message = {
          to: await list(st['to']),
          ...(cc.length > 0 ? { cc } : {}),
          subject: await textOf(st['subject']),
          text: await textOf(st['text']),
          ...(st['html'] !== undefined ? { html: await textOf(st['html']) } : {}),
        };
        const attachments = await this.documents(st['attachments'] as EmailAttachment[] | undefined, scope, path);
        const names = attachments.map((a) => a.name);
        this.given(path, { connection: st['connection'], ...message, ...(names.length > 0 ? { attachments: names } : {}) });
        const sent = await email(this.run.tenant_id, st['connection'] as string, {
          ...message,
          messageId: stableUuid(this.run.id, path),
          ...(attachments.length > 0 ? { attachments } : {}),
        });
        const out = { messageId: sent.messageId };
        await this.done(path, out);
        return scope.with(step.id, this.outputType(st), out);
      }
      case 'publishEvent': {
        const ref = st['event'] as string;
        const parsed = parseModuleEventRef(ref);
        const contract = (this.w.deps.moduleEvents ?? []).find((c) => c.type === parsed?.type && c.version === parsed.version);
        const owner = this.components.get(this.run.workflow)?.definedBy;
        // The pipeline checks this too; a module's events are published only by its own workflows.
        if (!contract || owner !== `module:${contract.module}`)
          throw new DomainError('FORBIDDEN', `${path}: this workflow may not publish ${ref}`);
        const given = (await this.resolve(st['payload'] as WorkflowValue, scope)) as Record<string, unknown>;
        const payload = Object.fromEntries(Object.keys(contract.payload).map((k) => [k, given[k] ?? null]));
        this.given(path, { event: ref, payload });
        const id = stableUuid(this.run.id, path);
        const actor = this.ctx().actor;
        // Same transaction rules as record events: the outbox row is the event; replays write it once.
        await this.w.deps.db.tx(this.run.tenant_id, (q) =>
          q
            .insertInto('ew.outbox')
            .values({
              id,
              tenant_id: this.run.tenant_id,
              type: contract.type,
              version: contract.version,
              occurred_at: this.w.clock.now(),
              actor: jsonb(actor),
              payload: jsonb(payload),
            })
            .onConflict((oc) => oc.column('id').doNothing())
            .execute(),
        );
        const out = { eventId: id };
        await this.done(path, out);
        return scope.with(step.id, this.outputType(st), out);
      }
      default:
        throw new DomainError('VALIDATION_FAILED', `"${step.type}" steps are not available yet`);
    }
  }

  /** The documents an email carries, made now. One that cannot be made stops the email. */
  private async documents(
    wanted: EmailAttachment[] | undefined,
    scope: Scope,
    path: string,
  ): Promise<{ name: string; bytes: Uint8Array }[]> {
    const out: { name: string; bytes: Uint8Array }[] = [];
    for (const a of wanted ?? []) {
      const make = this.w.deps.document;
      if (!make) throw new DomainError('NOT_CONFIGURED', 'Documents are not set up on this server');
      const record = await this.resolve(a.record, scope);
      if (typeof record !== 'string') throw new DomainError('VALIDATION_FAILED', `${path}: choose the record to make a document of`);
      out.push(await make(this.run.tenant_id, this.ctx().actor, a.document, record));
    }
    return out;
  }

  private outputType(st: WorkflowStep & Record<string, unknown>): EngineType | undefined {
    const object = st['object'] as string | undefined;
    switch (st.type) {
      case 'recordCreate':
      case 'recordUpdate':
      case 'recordTransition':
      case 'recordUpsert':
      case 'recordDelete':
        return this.recordType(object ?? '');
      case 'recordFind':
        return { list: this.recordType(object ?? '') };
      case 'recordGroups':
        return groupsOutputType((o) => fieldsOf(this.components, o), st as unknown as GroupsStepShape).type;
      case 'approval':
        return APPROVAL_OUTPUT_TYPE;
      case 'form': {
        const record: Record<string, EngineType> = { submittedBy: 'text' };
        for (const f of st['fields'] as { key: string; type: keyof typeof FORM_FIELD_ENGINE_TYPE }[])
          record[f.key] = FORM_FIELD_ENGINE_TYPE[f.type];
        return { record };
      }
      case 'httpRequest': {
        const outputs = (st['outputs'] as Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE> | undefined) ?? {};
        return {
          record: {
            status: 'number',
            ok: 'bool',
            ...Object.fromEntries(Object.entries(outputs).map(([k, t]) => [k, FORM_FIELD_ENGINE_TYPE[t]])),
          },
        };
      }
      case 'connectorAction': {
        const outputs = (st['outputs'] as Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE> | undefined) ?? {};
        return {
          record: {
            status: 'number',
            ok: 'bool',
            ...Object.fromEntries(Object.entries(outputs).map(([k, t]) => [k, FORM_FIELD_ENGINE_TYPE[t]])),
          },
        };
      }
      case 'aiAgent':
        return aiOutputType(st['questions'] as readonly AiQuestion[] | undefined);
      case 'notify':
        return { record: { told: 'number' } };
      case 'sendEmail':
        return { record: { messageId: 'text' } };
      case 'publishEvent':
        return { record: { eventId: 'text' } };
      case 'code':
      case 'extension': {
        const outputs = st['outputs'] as Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE> | undefined;
        if (!outputs) return undefined;
        return { record: Object.fromEntries(Object.entries(outputs).map(([k, t]) => [k, FORM_FIELD_ENGINE_TYPE[t]])) };
      }
      default:
        return undefined;
    }
  }
}
