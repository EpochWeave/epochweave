import { z } from 'zod';
import { roleKeySchema, type RecordRef } from '@ew/platform/authz';
import type { ListQuery, ObjectModel, RecordJson, RecordRepository, WriteGuards } from '@ew/platform/data';
import { isFileField, type FileChanges } from '@ew/platform/files';
import { DomainError, isRecord, isUuid } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';
import { canMatch, changesOf, matchKey, shownChanges } from '../import-matching';
import { importRow } from '../import-values';
import { refuseHidden, seenModel, seenRecord, seenValues } from '../seen';
import { objectKey, values, version, filter } from './schemas';

/** Changes shown of an import before it is saved: enough to see that the columns are right. */
const SHOWN_CHANGES = 20;
/** Changes that may have come between reading a record and changing it; with more, it is read again. */
const MOST_BETWEEN = 20;

/** Record commands work on any metadata-defined object of the workspace. */
export type RecordStore = Pick<
  RecordRepository,
  | 'create'
  | 'update'
  | 'delete'
  | 'restore'
  | 'deleted'
  | 'get'
  | 'list'
  | 'count'
  | 'countEach'
  | 'latest'
  | 'titles'
  | 'searchAll'
  | 'history'
  | 'transition'
  | 'createMany'
  | 'saveMany'
  | 'removeMany'
>;

export interface StatusMove {
  readonly field: string;
  readonly event: string;
  readonly from: string;
  readonly to: string;
}

/** A record that was just saved, with what it held before (nothing for a new one). */
export interface SavedRecord {
  readonly id: string;
  readonly before: Readonly<Record<string, unknown>> | null;
  readonly after: Readonly<Record<string, unknown>>;
}

/** A record that was saved, or deleted: then there is nothing after it. */
export interface ChangedRecord {
  readonly id: string;
  readonly before: Readonly<Record<string, unknown>> | null;
  readonly after: Readonly<Record<string, unknown>> | null;
}

/**
 * Record rules of the workspace: status flows and validation models (implemented by
 * @ew/runtime/flows and wired by the app). Without it, records have no rules beyond field types.
 */
export interface RecordRulesPort {
  prepareCreate(ctx: CommandContext, m: ObjectModel, values: Record<string, unknown>): Promise<Record<string, unknown>>;
  /** Checks an update and returns the changes to save (extensions may add values). */
  checkUpdate(ctx: CommandContext, m: ObjectModel, current: RecordJson, changes: Record<string, unknown>): Promise<Record<string, unknown>>;
  options(ctx: CommandContext, m: ObjectModel, record: RecordJson): Promise<unknown[]>;
  transition(ctx: CommandContext, m: ObjectModel, record: RecordJson, event: string, field?: string): Promise<StatusMove>;
  /**
   * What a write must check inside its own transaction (ADR 0021): the records it is part of must
   * not be locked, and numbers are due. Throws when the record itself is locked (delete).
   */
  guards?(
    ctx: CommandContext,
    m: ObjectModel,
    kind: 'create' | 'update' | 'delete',
    values: Readonly<Record<string, unknown>> | null,
    before?: Readonly<Record<string, unknown>>,
  ): Promise<WriteGuards | undefined>;
  /** Recompute the record's calculated fields from its rules now (even when it is locked). */
  recalculate?(ctx: CommandContext, m: ObjectModel, record: RecordJson): Promise<RecordJson>;
  /** Why the record cannot change now (its state, or its parent's), and the fields that still may. */
  lockOf?(ctx: CommandContext, m: ObjectModel, record: RecordJson): Promise<{ reason: string; editable: string[] } | undefined>;
  /** What a transition must check under its row lock: its guard again, and numbers for the state it enters. */
  transitionGuards?(ctx: CommandContext, m: ObjectModel, record: RecordJson, move: StatusMove): Promise<WriteGuards | undefined>;
  /** After a status move: work the record out again when one of its calculations uses that status. */
  afterMove?(ctx: CommandContext, m: ObjectModel, record: RecordJson, field: string): Promise<RecordJson>;
  /**
   * After records of an object were saved or deleted: recalculate the records they are part of or that sum them
   * (ADR 0048), and the parts of them that read them (ADR 0067).
   */
  afterChange?(ctx: CommandContext, m: ObjectModel, changed: readonly ChangedRecord[]): Promise<void>;
  /** After records were saved, in the same transaction: refuse when they take more of something than there is (ADR 0049). */
  withinCapacity?(ctx: CommandContext, m: ObjectModel, saved: readonly SavedRecord[]): Promise<void>;
  /** Save a change and all that follows from it, or nothing. It can run `save` again when others were in its way. */
  together?<T>(ctx: CommandContext, save: () => Promise<T>): Promise<T>;
  /** Run work on many records with the setup as it was at its start, instead of asking for it at every step. */
  steadily?<T>(work: () => Promise<T>): Promise<T>;
  /**
   * Whether what a rule says of one record of the object cannot change because another one was saved: false when
   * rules count or read records of the same kind, or records that sum them.
   */
  independent?(ctx: CommandContext, m: ObjectModel): Promise<boolean>;
  /** Run the checks of many records (never their save) with the records they link to read ahead together. */
  checkingMany?<T>(
    ctx: CommandContext,
    m: ObjectModel,
    records: readonly Readonly<Record<string, unknown>>[],
    check: () => Promise<T>,
  ): Promise<T>;
}

/** An entry of the history that says nothing: an edit of which every change is hidden from its reader. */
const isNothing = (h: { action: string; before: unknown; after: unknown }): boolean =>
  h.action === 'update' && JSON.stringify(h.before) === JSON.stringify(h.after);

export interface RecordCommandDeps {
  repo: RecordStore;
  models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
  rules?: RecordRulesPort;
  files?: RecordFilesPort;
  /** Told after a record was shared. */
  shared?: (
    ctx: CommandContext,
    m: ObjectModel,
    record: RecordJson,
    target: { type: 'user'; id: string } | { type: 'role'; key: string },
  ) => Promise<void>;
  /** The workspace's people, for files that name them. */
  people?: (tenantId: string) => Promise<readonly { readonly id: string; readonly name: string; readonly email: string }[]>;
}

/** What record writes need of the files service (ADR 0046). */
export interface RecordFilesPort {
  changes(
    ctx: { readonly tenantId: string; readonly actor: CommandContext['actor'] },
    fields: ObjectModel['fields'],
    values: Readonly<Record<string, unknown>>,
    before?: Readonly<Record<string, unknown>>,
  ): Promise<FileChanges>;
}

/** How a change is saved with all that follows from it. */
export function savingWith(rules: RecordRulesPort | undefined) {
  return {
    together: <T>(ctx: CommandContext, save: () => Promise<T>): Promise<T> => rules?.together?.(ctx, save) ?? save(),
    /** What follows from saved records, in their transaction: totals, and that nothing runs out. */
    follow: async (ctx: CommandContext, m: ObjectModel, saved: readonly SavedRecord[]): Promise<void> => {
      await rules?.afterChange?.(ctx, m, saved);
      await rules?.withinCapacity?.(ctx, m, saved);
    },
  };
}

export function recordCommands(deps: RecordCommandDeps): AnyCommand[] {
  const model = async (ctx: CommandContext, object: string): Promise<ObjectModel> => {
    const m = (await deps.models(ctx.tenantId)).get(object);
    if (!m) throw new DomainError('NOT_FOUND', `This workspace has no object "${object}"`);
    return m;
  };
  /** The object as the caller sees it, for whatever is read for them. */
  const seen = async (ctx: CommandContext, object: string): Promise<ObjectModel> => seenModel(ctx, await model(ctx, object));
  const shown = async (ctx: CommandContext, m: ObjectModel, r: RecordJson): Promise<RecordJson> => seenRecord(await seenModel(ctx, m), r);
  /** An order by a name that is kept from the reader would tell something about it: such a link is ordered by its id. */
  const namesSeen = async (ctx: CommandContext, m: ObjectModel, sort: readonly { readonly field: string }[]): Promise<ObjectModel> => {
    const links = m.fields.filter((f) => m.names?.has(f.key) === true && sort.some((s) => s.field === f.key));
    if (links.length === 0) return m;
    const models = await deps.models(ctx.tenantId);
    const names = new Map(m.names);
    for (const f of links) {
      const title = models.get(f.target ?? '')?.object.titleField ?? '';
      if ((await ctx.access.hiddenFields(f.target ?? '')).has(title)) names.delete(f.key);
    }
    return { ...m, names };
  };
  /** What the caller may read of an object's records, as a query is limited to it; undefined when that is nothing. */
  const readable = async (ctx: CommandContext, object: string): Promise<Pick<ListQuery, 'restrict'> | undefined> => {
    const scope = await ctx.access.readScope(object);
    if (scope.all) return {};
    if (scope.ownedBy === undefined && scope.ids.length === 0) return undefined;
    return { restrict: { ...(scope.ownedBy !== undefined ? { ownedBy: scope.ownedBy } : {}), ids: scope.ids } };
  };
  /** The links of an object whose records a search finds by name: only those the caller may read, and only when their name is theirs to see. */
  const linksToSearch = async (
    ctx: CommandContext,
    m: ObjectModel,
    searches: readonly (string | undefined)[],
  ): Promise<Pick<ListQuery, 'searchLinks'>> => {
    if (searches.every((s) => (s ?? '').trim() === '')) return {};
    const models = await deps.models(ctx.tenantId);
    const places = await Promise.all(
      m.fields.map(async (f) => {
        const whole = f.type === 'relation' ? models.get(f.target ?? '') : undefined;
        const may = whole && (await readable(ctx, whole.object.key));
        return whole && may ? { field: f.key, model: await seenModel(ctx, whole), ...may } : undefined;
      }),
    );
    return { searchLinks: places.filter((p) => p !== undefined) };
  };
  const ref = (r: RecordJson): RecordRef => ({ id: r.id, createdBy: r.createdBy });
  const { together, follow } = savingWith(deps.rules);
  const rc = (ctx: CommandContext): { tenantId: string; actor: CommandContext['actor'] } => ({ tenantId: ctx.tenantId, actor: ctx.actor });
  /**
   * Relation columns of imported rows may name their record instead of giving its id: by the
   * target's title or any unique text field ("4000" or "Sales" for an account). Only records the
   * person may read are found. Per relation field: each name and the ids it matches.
   */
  const namedRecords = async (
    ctx: CommandContext,
    m: ObjectModel,
    rows: readonly Record<string, unknown>[],
  ): Promise<Map<string, { label: string; noun: string; ids: Map<string, string[]> }>> => {
    const out = new Map<string, { label: string; noun: string; ids: Map<string, string[]> }>();
    if (m.fields.some((f) => f.type === 'person' && rows.some((r) => typeof r[f.key] === 'string'))) {
      const people = (await deps.people?.(ctx.tenantId)) ?? [];
      const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
      for (const f of m.fields) {
        if (f.type !== 'person') continue;
        const texts = rows
          .map((r) => r[f.key])
          .filter((v): v is string => typeof v === 'string' && v.trim() !== '' && !isUuid(v.trim().toLowerCase()));
        const ids = new Map(
          texts.map((t) => [t.trim(), people.filter((x) => same(x.email, t.trim()) || same(x.name, t.trim())).map((x) => x.id)]),
        );
        out.set(f.key, { label: f.label, noun: 'person', ids });
      }
    }
    for (const f of m.fields) {
      if (f.type !== 'relation' || f.target === undefined) continue;
      const texts = [
        ...new Set(
          rows
            .map((r) => r[f.key])
            .filter((v): v is string => typeof v === 'string')
            .map((v) => v.trim())
            .filter((v) => v !== '' && !isUuid(v.toLowerCase())),
        ),
      ];
      if (texts.length === 0) continue;
      const tm = await seen(ctx, f.target);
      const keys = [
        ...new Set([tm.object.titleField, ...tm.fields.filter((x) => x.unique === true && x.type === 'text').map((x) => x.key)]),
      ].filter((k): k is string => k !== undefined && tm.fields.some((x) => x.key === k));
      const scope = await ctx.access.readScope(f.target);
      const restrict = scope.all
        ? {}
        : { restrict: { ...(scope.ownedBy !== undefined ? { ownedBy: scope.ownedBy } : {}), ids: scope.ids } };
      const ids = new Map<string, string[]>(texts.map((t) => [t, []]));
      for (const k of keys)
        for (let at = 0; at < texts.length; at += 200) {
          const page = await deps.repo.list(rc(ctx), tm, {
            filter: [{ field: k, op: 'in', value: texts.slice(at, at + 200) }],
            limit: 500,
            ...restrict,
          });
          for (const r of page.records) {
            const v = r.values[k];
            const hit = typeof v === 'string' ? ids.get(v) : undefined;
            if (hit && !hit.includes(r.id)) hit.push(r.id);
          }
        }
      out.set(f.key, { label: f.label, noun: tm.object.labelSingular.toLowerCase(), ids });
    }
    return out;
  };
  /** The records a file's rows are about, by their value of one field. Only those the person may read are found. */
  const matchedRecords = async (
    ctx: CommandContext,
    m: ObjectModel,
    by: ObjectModel['fields'][number],
    rows: readonly Record<string, unknown>[],
  ): Promise<Map<string, RecordJson[]>> => {
    const wanted = new Set(rows.map((r) => matchKey(by, r[by.key])).filter((k) => k !== ''));
    const scope = await ctx.access.readScope(m.object.key);
    const restrict = scope.all ? {} : { restrict: { ...(scope.ownedBy !== undefined ? { ownedBy: scope.ownedBy } : {}), ids: scope.ids } };
    const out = new Map<string, RecordJson[]>();
    let after: string | undefined;
    // Every record is looked at once, since a file and a record may write the same name differently.
    do {
      const page = await deps.repo.list(rc(ctx), m, {
        filter: [{ field: by.key, op: 'isNull', value: false }],
        limit: 500,
        ...restrict,
        ...(after !== undefined ? { after } : {}),
      });
      for (const r of page.records) {
        const key = matchKey(by, r.values[by.key]);
        if (wanted.has(key)) out.set(key, [...(out.get(key) ?? []), r]);
      }
      after = page.next;
    } while (after !== undefined);
    return out;
  };
  /** Rows of a file whose value of a field without duplicates is in an earlier row or in a record already here. */
  const takenValues = async (
    ctx: CommandContext,
    m: ObjectModel,
    rows: readonly { readonly row: number; readonly record?: string; readonly values: Readonly<Record<string, unknown>> }[],
  ): Promise<{ row: number; message: string }[]> => {
    const scope = await ctx.access.readScope(m.object.key);
    const restrict = scope.all ? {} : { restrict: { ...(scope.ownedBy !== undefined ? { ownedBy: scope.ownedBy } : {}), ids: scope.ids } };
    const written = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '');
    const out: { row: number; message: string }[] = [];
    for (const f of m.fields) {
      if (f.unique !== true || !canMatch(f)) continue;
      const first = new Map<string, { row: number; record?: string }>();
      for (const r of rows) {
        const v = written(r.values[f.key]);
        if (v === '') continue;
        const earlier = first.get(v);
        if (earlier) out.push({ row: r.row, message: `${f.label}: "${v}" is in row ${String(earlier.row)} too` });
        else first.set(v, r);
      }
      const texts = [...first.keys()];
      for (let at = 0; at < texts.length; at += 200) {
        const part = texts.slice(at, at + 200);
        const page = await deps.repo.list(rc(ctx), m, { filter: [{ field: f.key, op: 'in', value: part }], limit: 200, ...restrict });
        for (const there of page.records) {
          const v = written(there.values[f.key]);
          const r = first.get(v);
          if (r && r.record !== there.id) out.push({ row: r.row, message: `${f.label}: "${v}" is already here` });
        }
      }
    }
    return out.sort((a, b) => a.row - b.row);
  };
  /** The values as they are to be saved, with file fields checked and written by the files service. */
  const withFiles = async (
    ctx: CommandContext,
    m: ObjectModel,
    values: Record<string, unknown>,
    before?: Readonly<Record<string, unknown>>,
  ): Promise<FileChanges> => {
    if (!m.fields.some((f) => isFileField(f) && f.key in values)) return { values };
    if (!deps.files) throw new DomainError('NOT_CONFIGURED', 'File storage is not set up on this server');
    return deps.files.changes(rc(ctx), m.fields, values, before);
  };
  const alsoSaving = (guards: WriteGuards | undefined, files: FileChanges): WriteGuards | undefined =>
    files.apply ? { ...guards, saved: files.apply } : guards;
  /** Load a record and check the action on it; unreadable records look missing. */
  const load = async (ctx: CommandContext, m: ObjectModel, id: string, action: 'read' | 'update' | 'delete'): Promise<RecordJson> => {
    const r = await deps.repo.get(rc(ctx), m, id);
    if (!r) throw new DomainError('NOT_FOUND', `No ${m.object.key} record ${id}`);
    await ctx.access.assertRecord(m.object.key, r, action);
    return r;
  };
  /**
   * The version a change goes on top of: the one it was made from, or the record's own when all that
   * happened since is workflows filling in other fields that were empty. Someone who just made a record
   * and presses its next step has not decided on anything those changed.
   */
  const asOf = async (
    ctx: CommandContext,
    m: ObjectModel,
    r: RecordJson,
    seenVersion: number,
    changing: readonly string[],
  ): Promise<number> => {
    const since = r.version - seenVersion;
    if (since < 1 || since > MOST_BETWEEN) return seenVersion;
    const changes = await deps.repo.latest(rc(ctx), m, r.id, since);
    const beside = changes.every(
      ({ actor, before, after }) =>
        'via' in actor &&
        actor.via !== undefined &&
        Object.entries(after ?? {}).every(([k, v]) => {
          const was = before?.[k] ?? null;
          return JSON.stringify(v ?? null) === JSON.stringify(was) || (was === null && !changing.includes(k));
        }),
    );
    return beside && changes.length === since ? r.version : seenVersion;
  };
  const target = z.discriminatedUnion('type', [
    z.object({ type: z.literal('user'), id: z.uuid() }),
    z.object({ type: z.literal('role'), key: roleKeySchema }),
  ]);
  return [
    defineCommand({
      name: 'records.create',
      title: 'Create a record',
      description: 'Create a record of an object with field values.',
      requires: 'member',
      readOnly: false,
      ai: true,
      acts: 'create',
      surfaces: { ui: 'Object list > New', ai: true },
      // An id chosen by the caller makes retries safe: the same id never creates twice.
      input: z.object({ object: objectKey, values, id: z.uuid().optional() }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        await ctx.access.assertCanCreate(i.object);
        refuseHidden(await seenModel(ctx, m), i.values);
        const files = await withFiles(ctx, m, i.values);
        const values = deps.rules ? await deps.rules.prepareCreate(ctx, m, files.values) : files.values;
        const guards = alsoSaving(await deps.rules?.guards?.(ctx, m, 'create', values), files);
        return together(ctx, async () => {
          const created = await deps.repo.create(rc(ctx), m, values, {
            ...(i.id !== undefined ? { id: i.id } : {}),
            ...(guards !== undefined ? { guards } : {}),
          });
          await follow(ctx, m, [{ id: created.id, before: null, after: created.values }]);
          return shown(ctx, m, created);
        });
      },
    }),
    defineCommand({
      name: 'records.update',
      title: 'Update a record',
      description: 'Change field values of a record; give the version you read.',
      requires: 'member',
      readOnly: false,
      ai: true,
      acts: 'update',
      surfaces: { ui: 'Record > Edit', ai: true },
      input: z.object({ object: objectKey, id: z.uuid(), version, values }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        const current = await load(ctx, m, i.id, 'update');
        refuseHidden(await seenModel(ctx, m), i.values);
        const on = await asOf(ctx, m, current, i.version, Object.keys(i.values));
        const files = await withFiles(ctx, m, i.values, current.values);
        const changes = deps.rules ? await deps.rules.checkUpdate(ctx, m, current, files.values) : files.values;
        const guards = alsoSaving(await deps.rules?.guards?.(ctx, m, 'update', { ...current.values, ...changes }, current.values), files);
        return together(ctx, async () => {
          const updated = await deps.repo.update(rc(ctx), m, i.id, on, changes, guards);
          await follow(ctx, m, [{ id: i.id, before: current.values, after: updated.values }]);
          return shown(ctx, m, updated);
        });
      },
    }),
    defineCommand({
      name: 'records.delete',
      title: 'Delete a record',
      description: 'Delete a record (kept in history); give the version you read.',
      requires: 'member',
      readOnly: false,
      ai: true,
      destructive: true,
      acts: 'delete',
      surfaces: { ui: 'Record > Delete', ai: true },
      input: z.object({ object: objectKey, id: z.uuid(), version }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        const gone = await load(ctx, m, i.id, 'delete');
        const guards = await deps.rules?.guards?.(ctx, m, 'delete', null, gone.values);
        return together(ctx, async () => {
          await deps.repo.delete(rc(ctx), m, i.id, i.version, guards);
          await deps.rules?.afterChange?.(ctx, m, [{ id: i.id, before: gone.values, after: null }]);
          return { deleted: true };
        });
      },
    }),
    defineCommand({
      name: 'records.import',
      title: 'Import records',
      description:
        'Create or update many records from rows of text (a spreadsheet or bank statement): each value is read as its field’s type and every row is checked by the object’s rules. With match, a row whose value of that field is a record’s changes that record; empty cells change nothing. With check, nothing is saved; otherwise all rows are saved or none.',
      requires: 'member',
      readOnly: false,
      ai: false,
      acts: 'create',
      surfaces: { ui: 'Object list > Import from CSV; lines > Import', ai: true },
      input: z.object({
        object: objectKey,
        rows: z
          .array(z.record(z.string().max(64), z.unknown()))
          .min(1)
          .max(5000),
        /** Values every row gets (the statement the lines belong to). */
        values: z.record(z.string().max(64), z.unknown()).optional(),
        dateFormat: z.enum(['YYYY-MM-DD', 'DD/MM/YYYY', 'MM/DD/YYYY']).optional(),
        currency: z
          .string()
          .regex(/^[A-Z]{3}$/)
          .optional(),
        /** Update records instead of only adding: the field that says which one a row is about, and what to do with rows of none. */
        match: z
          .object({ field: z.string().min(1).max(64), others: z.enum(['create', 'skip', 'refuse']) })
          .strict()
          .optional(),
        check: z.boolean().optional(),
      }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        const visible = await seenModel(ctx, m);
        refuseHidden(visible, i.values ?? {});
        for (const row of i.rows) refuseHidden(visible, row);
        const by = i.match ? visible.fields.find((f) => f.key === i.match?.field) : undefined;
        if (i.match && (!by || !canMatch(by)))
          throw new DomainError('VALIDATION_FAILED', 'Rows can be matched by a text, number, email or phone field', {
            field: i.match.field,
          });
        if (i.match === undefined || i.match.others === 'create') await ctx.access.assertCanCreate(i.object);
        const existing = by ? await matchedRecords(ctx, m, by, i.rows) : undefined;
        const shared = m.fields.find((f) => isFileField(f) && i.values?.[f.key] !== undefined);
        if (shared) throw new DomainError('VALIDATION_FAILED', `${shared.label}: files cannot be imported`, { field: shared.key });
        const errors: { row: number; message: string }[] = [];
        const prepared: Record<string, unknown>[] = [];
        const saving: { row: number; record?: string; values: Readonly<Record<string, unknown>> }[] = [];
        const updates: { row: number; record: RecordJson; changes: Record<string, unknown> }[] = [];
        const seen = new Map<string, number>();
        let unchanged = 0;
        let skipped = 0;
        const named = await namedRecords(ctx, m, i.rows);
        for (const [n, given] of i.rows.entries()) {
          const raw: Record<string, unknown> = { ...given };
          const missing: string[] = [];
          for (const [key, { label, noun, ids }] of named) {
            const text = typeof raw[key] === 'string' ? raw[key].trim() : '';
            const found = ids.get(text);
            if (found === undefined) continue;
            if (found.length === 1) raw[key] = found[0];
            else
              missing.push(
                found.length === 0 ? `${label}: no ${noun} called "${text}"` : `${label}: "${text}" names ${found.length} records`,
              );
          }
          if (missing.length > 0) {
            errors.push({ row: n + 1, message: missing.join('; ') });
            continue;
          }
          let record: RecordJson | undefined;
          if (by && existing) {
            const key = matchKey(by, raw[by.key]);
            const earlier = key === '' ? undefined : seen.get(key);
            const found = existing.get(key) ?? [];
            const wrong =
              key === ''
                ? `${by.label} is empty, so nothing says which ${m.object.labelSingular.toLowerCase()} this is`
                : earlier !== undefined
                  ? `the same ${by.label.toLowerCase()} as row ${String(earlier)}`
                  : found.length > 1
                    ? `${String(found.length)} ${m.object.labelPlural.toLowerCase()} have this ${by.label.toLowerCase()}`
                    : found.length === 0 && i.match?.others === 'refuse'
                      ? `no ${m.object.labelSingular.toLowerCase()} has this ${by.label.toLowerCase()}`
                      : undefined;
            if (wrong !== undefined) {
              errors.push({ row: n + 1, message: wrong });
              continue;
            }
            seen.set(key, n + 1);
            [record] = found;
            if (!record && i.match?.others === 'skip') {
              skipped += 1;
              continue;
            }
          }
          const read = importRow(m.fields, raw, {
            ...(i.dateFormat !== undefined ? { dateFormat: i.dateFormat } : {}),
            ...(i.currency !== undefined ? { currency: i.currency } : {}),
          });
          if (read.errors.length > 0) {
            errors.push({ row: n + 1, message: read.errors.join('; ') });
            continue;
          }
          try {
            const merged = { ...read.values, ...(i.values ?? {}) };
            if (record) {
              const changes = changesOf(m, record, { ...merged, ...(i.match ? { [i.match.field]: record.values[i.match.field] } : {}) });
              if (Object.keys(changes).length === 0) unchanged += 1;
              else {
                await ctx.access.assertRecord(i.object, ref(record), 'update');
                saving.push({ row: n + 1, record: record.id, values: changes });
                updates.push({
                  row: n + 1,
                  record,
                  changes: deps.rules ? await deps.rules.checkUpdate(ctx, m, record, changes) : changes,
                });
              }
              continue;
            }
            prepared.push(deps.rules ? await deps.rules.prepareCreate(ctx, m, merged) : merged);
            saving.push({ row: n + 1, values: merged });
          } catch (e) {
            errors.push({ row: n + 1, message: e instanceof Error ? e.message : String(e) });
          }
          if (errors.length >= 100) break;
        }
        if (errors.length === 0) errors.push(...(await takenValues(ctx, visible, saving)).slice(0, 100));
        const counted = i.match
          ? {
              created: prepared.length,
              updated: updates.length,
              unchanged,
              skipped,
              changes: updates
                .flatMap((u) => shownChanges(visible, u.row, u.record, seenValues(visible, u.changes)))
                .slice(0, SHOWN_CHANGES),
            }
          : {};
        if (errors.length > 0 || i.check === true)
          return { ok: errors.length === 0, rows: i.rows.length, errors, ...(errors.length === 0 ? counted : {}) };
        const rows: { values: Record<string, unknown>; guards?: WriteGuards }[] = [];
        for (const values of prepared) {
          const guards = await deps.rules?.guards?.(ctx, m, 'create', values);
          rows.push({ values, ...(guards !== undefined ? { guards } : {}) });
        }
        const created = await together(ctx, async () => {
          const saved = rows.length > 0 ? await deps.repo.createMany(rc(ctx), m, rows) : [];
          const changed: SavedRecord[] = [];
          for (const { record, changes } of updates) {
            const guards = await deps.rules?.guards?.(ctx, m, 'update', { ...record.values, ...changes }, record.values);
            const after = await deps.repo.update(rc(ctx), m, record.id, record.version, changes, guards);
            changed.push({ id: record.id, before: record.values, after: after.values });
          }
          await follow(ctx, m, [...saved.map((r) => ({ id: r.id, before: null, after: r.values })), ...changed]);
          return saved.length;
        });
        return { ok: true, rows: i.rows.length, ...counted, created, errors: [] };
      },
    }),
    defineCommand({
      name: 'records.recalculate',
      title: 'Recalculate a record',
      description:
        'Work out a record’s calculated fields again from its rules (totals from lines, amounts paid), also when it is locked: nothing but calculated values changes.',
      requires: 'member',
      readOnly: false,
      ai: true,
      acts: 'update',
      surfaces: { ui: 'Workflows (after a payment is posted)', ai: true },
      input: z.object({ object: objectKey, id: z.uuid() }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        const r = await load(ctx, m, i.id, 'update');
        if (!deps.rules?.recalculate) return shown(ctx, m, r);
        try {
          return await shown(ctx, m, await deps.rules.recalculate(ctx, m, r));
        } catch (e) {
          // Someone saved it meanwhile: once more on the fresh record.
          if (!(e instanceof DomainError && e.code === 'VERSION_CONFLICT')) throw e;
          return shown(ctx, m, await deps.rules.recalculate(ctx, m, await load(ctx, m, i.id, 'update')));
        }
      },
    }),
    defineCommand({
      name: 'records.deleted',
      title: 'Recently deleted records',
      description: 'Deleted records of an object, most recently deleted first, with who deleted them; only those you may read.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Object list > More actions > Recently deleted', ai: true },
      input: z.object({ object: objectKey, limit: z.number().int().min(1).max(500).optional(), after: z.string().max(2000).optional() }),
      handler: async (ctx, i) => {
        const m = await seen(ctx, i.object);
        const scope = await ctx.access.readScope(i.object);
        const page = await deps.repo.deleted(rc(ctx), m, {
          ...(i.limit !== undefined ? { limit: i.limit } : {}),
          ...(i.after !== undefined ? { after: i.after } : {}),
          ...(scope.all ? {} : { restrict: { ...(scope.ownedBy !== undefined ? { ownedBy: scope.ownedBy } : {}), ids: scope.ids } }),
        });
        return { ...page, records: page.records.map((d) => ({ ...d, record: seenRecord(m, d.record) })) };
      },
    }),
    defineCommand({
      name: 'records.restore',
      title: 'Restore a deleted record',
      description: 'Bring a deleted record back, where you could delete it; give the version shown in Recently deleted.',
      requires: 'member',
      readOnly: false,
      ai: true,
      acts: 'delete',
      surfaces: { ui: 'Recently deleted > Restore, and Undo after deleting', ai: true },
      input: z.object({ object: objectKey, id: z.uuid(), version }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        const found = (await deps.repo.deleted(rc(ctx), m, { restrict: { ids: [i.id] }, limit: 1 })).records[0];
        if (!found) throw new DomainError('NOT_FOUND', `No deleted ${m.object.key} record ${i.id}`);
        // Who could delete it may bring it back; the same check as deleting.
        await ctx.access.assertRecord(m.object.key, found.record, 'delete');
        // A line comes back only into a document that is still open.
        const guards = await deps.rules?.guards?.(ctx, m, 'create', found.record.values);
        return together(ctx, async () => {
          const back = await deps.repo.restore(rc(ctx), m, i.id, i.version, guards?.parents ? { parents: guards.parents } : undefined);
          // What it sums may have changed while it was gone.
          const settled = (await deps.rules?.recalculate?.(ctx, m, back)) ?? back;
          await follow(ctx, m, [{ id: i.id, before: null, after: settled.values }]);
          return shown(ctx, m, settled);
        });
      },
    }),
    defineCommand({
      name: 'records.get',
      title: 'Open a record',
      description: 'Read one record by id.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Record page', ai: true },
      input: z.object({ object: objectKey, id: z.uuid() }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        return shown(ctx, m, await load(ctx, m, i.id, 'read'));
      },
    }),
    defineCommand({
      name: 'records.list',
      title: 'List records',
      description:
        'List records of an object with filters, sorting and pages. `search` finds words in its text fields and in the names of the records it links to. Every filter must hold; one with `or` holds when it or any of those does. Sort by `createdAt`, descending, for the newest first.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Object list', ai: true },
      input: z.object({
        object: objectKey,
        filter: z.array(filter).max(20).optional(),
        search: z.string().max(200).optional(),
        sort: z
          .array(z.object({ field: z.string(), direction: z.enum(['asc', 'desc']) }))
          .max(5)
          .optional(),
        limit: z.number().int().min(1).max(500).optional(),
        after: z.string().max(2000).optional(),
      }),
      handler: async (ctx, i) => {
        const { object, ...asked } = i;
        const m = await namesSeen(ctx, await seen(ctx, object), asked.sort ?? []);
        const q = { ...asked, ...(await linksToSearch(ctx, m, [asked.search])) };
        const scope = await ctx.access.readScope(object);
        const page = await deps.repo.list(
          rc(ctx),
          m,
          scope.all ? q : { ...q, restrict: { ...(scope.ownedBy !== undefined ? { ownedBy: scope.ownedBy } : {}), ids: scope.ids } },
        );
        return { ...page, records: page.records.map((r) => seenRecord(m, r)) };
      },
    }),
    defineCommand({
      name: 'records.count',
      title: 'Count records',
      description: 'How many records of an object match filters and search, in total and per value of a field.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Object list > Kanban column counts', ai: true },
      input: z.object({
        object: objectKey,
        filter: z.array(filter).max(20).optional(),
        search: z.string().max(200).optional(),
        groupBy: z.string().max(64).optional(),
      }),
      handler: async (ctx, i) => {
        const { object, ...asked } = i;
        const m = await seen(ctx, object);
        const q = { ...asked, ...(await linksToSearch(ctx, m, [asked.search])) };
        const scope = await ctx.access.readScope(object);
        return deps.repo.count(
          rc(ctx),
          m,
          scope.all ? q : { ...q, restrict: { ...(scope.ownedBy !== undefined ? { ownedBy: scope.ownedBy } : {}), ids: scope.ids } },
        );
      },
    }),
    defineCommand({
      name: 'records.countEach',
      title: 'Count records for several views',
      description: 'How many records match each of several sets of filters, answered together in one query (a count per view tab).',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Object list > view tab counts', ai: true },
      input: z.object({
        object: objectKey,
        queries: z.array(z.object({ filter: z.array(filter).max(20).optional(), search: z.string().max(200).optional() })).max(20),
      }),
      handler: async (ctx, i) => {
        const m = await seen(ctx, i.object);
        const scope = await ctx.access.readScope(i.object);
        const queries = i.queries.map((q) => ({
          ...(q.filter !== undefined ? { filter: q.filter } : {}),
          ...(q.search !== undefined ? { search: q.search } : {}),
        }));
        const counts = await deps.repo.countEach(
          rc(ctx),
          m,
          queries,
          scope.all ? undefined : { ...(scope.ownedBy !== undefined ? { ownedBy: scope.ownedBy } : {}), ids: scope.ids },
          (
            await linksToSearch(
              ctx,
              m,
              queries.map((q) => q.search),
            )
          ).searchLinks,
        );
        return { counts };
      },
    }),
    defineCommand({
      name: 'records.search',
      title: 'Search all records',
      description:
        'Records of every object whose text fields have all the words, by name first. Only what the person may read. Use it when you do not know which object something is in.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Search (Ctrl K)', ai: true },
      input: z.object({
        query: z.string().trim().min(1).max(200),
        /** At most this many of each object. */
        each: z.number().int().min(1).max(20).optional(),
      }),
      handler: async (ctx, i) => {
        const places = await Promise.all(
          [...(await deps.models(ctx.tenantId)).values()]
            .filter((m) => m.object.hidden !== true)
            .map(async (whole) => {
              const may = await readable(ctx, whole.object.key);
              return may && { model: await seenModel(ctx, whole), ...may };
            }),
        );
        const hits = await deps.repo.searchAll(
          rc(ctx),
          places.filter((p) => p !== undefined),
          i.query,
          i.each ?? 5,
        );
        return { hits };
      },
    }),
    defineCommand({
      name: 'records.titles',
      title: 'Names of records',
      description: 'The names (titles) of the given records of one object, in one query; records you may not read are left out.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Lists and record pages > linked record names', ai: true },
      input: z.object({ object: objectKey, ids: z.array(z.uuid()).max(500) }),
      handler: async (ctx, i) => {
        const m = await seen(ctx, i.object);
        const scope = await ctx.access.readScope(i.object);
        const titles = await deps.repo.titles(
          rc(ctx),
          m,
          i.ids,
          scope.all ? undefined : { ...(scope.ownedBy !== undefined ? { ownedBy: scope.ownedBy } : {}), ids: scope.ids },
        );
        return { titles };
      },
    }),
    defineCommand({
      name: 'records.history',
      title: 'Record history',
      description: 'Who changed a record, when, and what changed.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Record > History', ai: true },
      input: z.object({ object: objectKey, id: z.uuid() }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        await load(ctx, m, i.id, 'read');
        const visible = await seenModel(ctx, m);
        const part = (v: unknown): unknown => (isRecord(v) ? seenValues(visible, v) : v);
        const all = await deps.repo.history(rc(ctx), m, i.id);
        // That something they do not see changed is left out too.
        return all.map((h) => ({ ...h, before: part(h.before), after: part(h.after) })).filter((h) => !isNothing(h));
      },
    }),
    defineCommand({
      name: 'records.transitions',
      title: 'Possible status changes',
      description: 'The transitions out of a record’s current status, and whether you may make each (with reasons).',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Record > Status menu', ai: true },
      input: z.object({ object: objectKey, id: z.uuid() }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        const r = await load(ctx, m, i.id, 'read');
        if (!deps.rules) return [];
        // Without edit rights nothing is possible, whatever the flow says.
        const editable = await ctx.access.canRecord(i.object, ref(r), 'update');
        const hidden = (await seenModel(ctx, m)).withheld?.keys;
        const options = ((await deps.rules.options(ctx, m, r)) as { field: string; allowed: boolean; reasons: string[] }[]).filter(
          (o) => hidden?.has(o.field) !== true,
        );
        return editable ? options : options.map((o) => ({ ...o, allowed: false, reasons: ['You may not edit this record'] }));
      },
    }),
    defineCommand({
      name: 'records.transition',
      title: 'Change status',
      description: 'Move a record along its status flow with an event (e.g. "submit"); give the version you read.',
      requires: 'member',
      readOnly: false,
      ai: true,
      acts: 'update',
      surfaces: { ui: 'Record > Status menu', ai: true },
      input: z.object({
        object: objectKey,
        id: z.uuid(),
        version,
        event: z.string().min(1).max(60),
        field: z.string().max(64).optional(),
      }),
      handler: async (ctx, i) => {
        if (!deps.rules) throw new DomainError('NOT_FOUND', `${i.object} has no status flow`);
        const m = await model(ctx, i.object);
        const r = await load(ctx, m, i.id, 'update');
        const stages = m.fields.filter((f) => f.type === 'status').map((f) => f.key);
        if ((await asOf(ctx, m, r, i.version, stages)) !== r.version)
          throw new DomainError(
            'VERSION_CONFLICT',
            `${m.object.labelSingular} was changed by someone else (now version ${r.version}); reload and try again`,
            { current: r.version },
          );
        const move = await deps.rules.transition(ctx, m, r, i.event, i.field);
        refuseHidden(await seenModel(ctx, m), { [move.field]: move.to });
        const guards = await deps.rules.transitionGuards?.(ctx, m, r, move);
        return together(ctx, async () => {
          const moved = await deps.repo.transition(rc(ctx), m, i.id, r.version, move, guards);
          // A calculation may use the stage, here or in the records that sum this one.
          const settled = (await deps.rules?.afterMove?.(ctx, m, moved, move.field)) ?? moved;
          await follow(ctx, m, [{ id: i.id, before: r.values, after: settled.values }]);
          return shown(ctx, m, settled);
        });
      },
    }),
    defineCommand({
      name: 'records.share',
      title: 'Share a record',
      description: 'Let a person or everyone with a role view or edit one record. Needs edit rights on it.',
      requires: 'member',
      readOnly: false,
      ai: true,
      destructive: true,
      acts: 'update',
      surfaces: { ui: 'Record > Share', ai: true },
      input: z.object({ object: objectKey, id: z.uuid(), with: target, level: z.enum(['viewer', 'editor']) }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        const r = await load(ctx, m, i.id, 'update');
        await ctx.access.share(i.object, ref(r), i.with, i.level);
        await deps.shared?.(ctx, m, r, i.with);
        return { shared: true };
      },
    }),
    defineCommand({
      name: 'records.unshare',
      title: 'Stop sharing a record',
      description: 'Remove a person or role from a record they were shared with.',
      requires: 'member',
      readOnly: false,
      ai: true,
      destructive: true,
      acts: 'update',
      surfaces: { ui: 'Record > Share', ai: true },
      input: z.object({ object: objectKey, id: z.uuid(), with: target }),
      handler: async (ctx, i) => {
        const r = await load(ctx, await model(ctx, i.object), i.id, 'update');
        await ctx.access.unshare(i.object, ref(r), i.with);
        return { shared: false };
      },
    }),
    defineCommand({
      name: 'records.access',
      title: 'What you may do with a record',
      description: 'Whether you may change (and so share) or delete one record, so screens offer only what you may do.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Record page', ai: true },
      input: z.object({ object: objectKey, id: z.uuid() }),
      handler: async (ctx, i) => {
        // Only reads the existing checks; the change and delete commands still check for themselves.
        const m = await model(ctx, i.object);
        const r = await load(ctx, m, i.id, 'read');
        const update = await ctx.access.canRecord(i.object, ref(r), 'update');
        const remove = await ctx.access.canRecord(i.object, ref(r), 'delete');
        const locked = await deps.rules?.lockOf?.(ctx, m, r);
        // move: transitions, workflows and sharing, which a lock does not stop.
        if (!locked) return { update, delete: remove, move: update };
        // A locked record (ADR 0021): only its exempt fields may change, and it cannot be deleted.
        return { update: false, delete: false, move: update, locked: { reason: locked.reason, editable: update ? locked.editable : [] } };
      },
    }),
    defineCommand({
      name: 'records.shares',
      title: 'Who a record is shared with',
      description: 'People and roles a record is shared with directly, and at which level.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Record > Share', ai: true },
      input: z.object({ object: objectKey, id: z.uuid() }),
      handler: async (ctx, i) => {
        const r = await load(ctx, await model(ctx, i.object), i.id, 'read');
        return ctx.access.shares(i.object, ref(r));
      },
    }),
  ];
}
