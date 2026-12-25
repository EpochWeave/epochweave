import { z } from 'zod';
import {
  changeSetInputSchema,
  DATE_FORMATS,
  NUMBER_FORMATS,
  reportPropsSchema,
  settingsPropsSchema,
  settingValueIssue,
  settingValueOf,
  TIME_FORMATS,
  WEEK_STARTS,
  workspaceSettingsChangeSchema,
  type LayerEntry,
  type ModuleManifest,
  type ReportProps,
  type UserPreferences,
  type WorkspaceSettingsChange,
  type WorkspaceSettingsDoc,
} from '@ew/shared/contracts';
import { aiSettingsSchema, type AiSettings } from '@ew/platform/ai-gateway';
import { CAPABILITIES, OWNER_ROLE, roleInputSchema, roleKeySchema, type AccessControl, type RecordRef } from '@ew/platform/authz';
import type { ChangePipeline } from '@ew/platform/change-pipeline';
import type { ObjectModel, RecordJson, RecordRepository, WriteGuards } from '@ew/platform/data';
import type { IdentityService } from '@ew/platform/identity';
import { DomainError, isUuid } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../domain/command';
import { runReport, type ReportData } from './report-runner';
import { importRow } from './import-values';

const objectKey = z.string().regex(/^[a-z][a-z0-9]{0,19}\.[a-z][a-zA-Z0-9]{0,39}$/);
const values = z.record(z.string(), z.unknown());
/** The version a caller read; workflows give it as exact decimal text. */
const version = z.union([
  z.number().int().min(1),
  z
    .string()
    .regex(/^[1-9]\d{0,15}$/)
    .transform(Number),
]);

const filter = z.object({
  field: z.string(),
  op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'notContains', 'in', 'notIn', 'isNull']),
  value: z.unknown().optional(),
});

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
  | 'titles'
  | 'history'
  | 'transition'
  | 'createMany'
>;

/** A status move the rules decided on. */
export interface StatusMove {
  readonly field: string;
  readonly event: string;
  readonly from: string;
  readonly to: string;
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
  /** After a record was saved or deleted: recalculate the records it is part of (ADR 0019). */
  afterChange?(
    ctx: CommandContext,
    m: ObjectModel,
    values: Readonly<Record<string, unknown>> | null,
    before?: Readonly<Record<string, unknown>>,
  ): Promise<void>;
}
export type MetadataPipeline = Pick<ChangePipeline, 'check' | 'apply' | 'history' | 'rollback' | 'resolved' | 'preview'>;
export type RoleStore = Pick<AccessControl, 'roles' | 'defineRole' | 'removeRole' | 'settle'>;
export type MemberDirectory = Pick<IdentityService, 'members' | 'invite' | 'setRole'>;
export type AgentDirectory = Pick<IdentityService, 'createAgent' | 'agents' | 'revokeAgent'>;

export function recordCommands(deps: {
  repo: RecordStore;
  models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
  rules?: RecordRulesPort;
}): AnyCommand[] {
  const model = async (ctx: CommandContext, object: string): Promise<ObjectModel> => {
    const m = (await deps.models(ctx.tenantId)).get(object);
    if (!m) throw new DomainError('NOT_FOUND', `This workspace has no object "${object}"`);
    return m;
  };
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
      const tm = await model(ctx, f.target);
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
  /** Load a record and check the action on it; unreadable records look missing. */
  const load = async (ctx: CommandContext, m: ObjectModel, id: string, action: 'read' | 'update' | 'delete'): Promise<RecordJson> => {
    const r = await deps.repo.get(rc(ctx), m, id);
    if (!r) throw new DomainError('NOT_FOUND', `No ${m.object.key} record ${id}`);
    await ctx.access.assertRecord(m.object.key, r, action);
    return r;
  };
  const ref = (r: RecordJson): RecordRef => ({ id: r.id, createdBy: r.createdBy });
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
      surfaces: { ui: 'Object list > New', ai: true },
      // An id chosen by the caller makes retries safe: the same id never creates twice.
      input: z.object({ object: objectKey, values, id: z.uuid().optional() }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        await ctx.access.assertCanCreate(i.object);
        const values = deps.rules ? await deps.rules.prepareCreate(ctx, m, i.values) : i.values;
        const guards = await deps.rules?.guards?.(ctx, m, 'create', values);
        const created = await deps.repo.create(rc(ctx), m, values, {
          ...(i.id !== undefined ? { id: i.id } : {}),
          ...(guards !== undefined ? { guards } : {}),
        });
        await deps.rules?.afterChange?.(ctx, m, created.values);
        return created;
      },
    }),
    defineCommand({
      name: 'records.update',
      title: 'Update a record',
      description: 'Change field values of a record; give the version you read.',
      requires: 'member',
      readOnly: false,
      surfaces: { ui: 'Record > Edit', ai: true },
      input: z.object({ object: objectKey, id: z.uuid(), version, values }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        const current = await load(ctx, m, i.id, 'update');
        const changes = deps.rules ? await deps.rules.checkUpdate(ctx, m, current, i.values) : i.values;
        const guards = await deps.rules?.guards?.(ctx, m, 'update', { ...current.values, ...changes }, current.values);
        const updated = await deps.repo.update(rc(ctx), m, i.id, i.version, changes, guards);
        await deps.rules?.afterChange?.(ctx, m, updated.values, current.values);
        return updated;
      },
    }),
    defineCommand({
      name: 'records.delete',
      title: 'Delete a record',
      description: 'Delete a record (kept in history); give the version you read.',
      requires: 'member',
      readOnly: false,
      surfaces: { ui: 'Record > Delete', ai: true },
      input: z.object({ object: objectKey, id: z.uuid(), version }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        const gone = await load(ctx, m, i.id, 'delete');
        const guards = await deps.rules?.guards?.(ctx, m, 'delete', null, gone.values);
        await deps.repo.delete(rc(ctx), m, i.id, i.version, guards);
        await deps.rules?.afterChange?.(ctx, m, null, gone.values);
        return { deleted: true };
      },
    }),
    defineCommand({
      name: 'records.import',
      title: 'Import records',
      description:
        'Create many records from rows of text (a spreadsheet or bank statement): each value is read as its field’s type and every row is checked by the object’s rules. With check, nothing is saved; otherwise all rows are saved or none.',
      requires: 'member',
      readOnly: false,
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
        check: z.boolean().optional(),
      }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        await ctx.access.assertCanCreate(i.object);
        const errors: { row: number; message: string }[] = [];
        const prepared: Record<string, unknown>[] = [];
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
            prepared.push(deps.rules ? await deps.rules.prepareCreate(ctx, m, merged) : merged);
          } catch (e) {
            errors.push({ row: n + 1, message: e instanceof Error ? e.message : String(e) });
          }
          if (errors.length >= 100) break;
        }
        if (errors.length > 0 || i.check === true) return { ok: errors.length === 0, rows: i.rows.length, errors };
        const rows = [];
        for (const values of prepared) {
          const guards = await deps.rules?.guards?.(ctx, m, 'create', values);
          rows.push({ values, ...(guards !== undefined ? { guards } : {}) });
        }
        const created = await deps.repo.createMany(rc(ctx), m, rows);
        // Each document the rows belong to is recalculated once, not once per row.
        const seen = new Set<string>();
        for (const r of created) {
          const parents = m.fields.filter((f) => f.type === 'relation' && f.parent === true).map((f) => r.values[f.key] ?? null);
          const key = JSON.stringify(parents);
          if (seen.has(key)) continue;
          seen.add(key);
          await deps.rules?.afterChange?.(ctx, m, r.values);
        }
        return { ok: true, rows: i.rows.length, created: created.length, errors: [] };
      },
    }),
    defineCommand({
      name: 'records.recalculate',
      title: 'Recalculate a record',
      description:
        'Work out a record’s calculated fields again from its rules (totals from lines, amounts paid), also when it is locked: nothing but calculated values changes.',
      requires: 'member',
      readOnly: false,
      surfaces: { ui: 'Workflows (after a payment is posted)', ai: true },
      input: z.object({ object: objectKey, id: z.uuid() }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        const r = await load(ctx, m, i.id, 'update');
        if (!deps.rules?.recalculate) return r;
        try {
          return await deps.rules.recalculate(ctx, m, r);
        } catch (e) {
          // Someone saved it meanwhile: once more on the fresh record.
          if (!(e instanceof DomainError && e.code === 'VERSION_CONFLICT')) throw e;
          return deps.rules.recalculate(ctx, m, await load(ctx, m, i.id, 'update'));
        }
      },
    }),
    defineCommand({
      name: 'records.deleted',
      title: 'Recently deleted records',
      description: 'Deleted records of an object, most recently deleted first, with who deleted them; only those you may read.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Object list > More actions > Recently deleted', ai: true },
      input: z.object({ object: objectKey, limit: z.number().int().min(1).max(500).optional(), after: z.string().max(2000).optional() }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        const scope = await ctx.access.readScope(i.object);
        return deps.repo.deleted(rc(ctx), m, {
          ...(i.limit !== undefined ? { limit: i.limit } : {}),
          ...(i.after !== undefined ? { after: i.after } : {}),
          ...(scope.all ? {} : { restrict: { ...(scope.ownedBy !== undefined ? { ownedBy: scope.ownedBy } : {}), ids: scope.ids } }),
        });
      },
    }),
    defineCommand({
      name: 'records.restore',
      title: 'Restore a deleted record',
      description: 'Bring a deleted record back, where you could delete it; give the version shown in Recently deleted.',
      requires: 'member',
      readOnly: false,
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
        const back = await deps.repo.restore(rc(ctx), m, i.id, i.version, guards?.parents ? { parents: guards.parents } : undefined);
        await deps.rules?.afterChange?.(ctx, m, back.values);
        return back;
      },
    }),
    defineCommand({
      name: 'records.get',
      title: 'Open a record',
      description: 'Read one record by id.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Record page', ai: true },
      input: z.object({ object: objectKey, id: z.uuid() }),
      handler: async (ctx, i) => load(ctx, await model(ctx, i.object), i.id, 'read'),
    }),
    defineCommand({
      name: 'records.list',
      title: 'List records',
      description: 'List records of an object with filters, sorting and pages.',
      requires: 'member',
      readOnly: true,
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
        after: z.string().max(100).optional(),
      }),
      handler: async (ctx, i) => {
        const { object, ...q } = i;
        const m = await model(ctx, object);
        const scope = await ctx.access.readScope(object);
        return deps.repo.list(
          rc(ctx),
          m,
          scope.all ? q : { ...q, restrict: { ...(scope.ownedBy !== undefined ? { ownedBy: scope.ownedBy } : {}), ids: scope.ids } },
        );
      },
    }),
    defineCommand({
      name: 'records.count',
      title: 'Count records',
      description: 'How many records of an object match filters and search, in total and per value of a field.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Object list > Kanban column counts', ai: true },
      input: z.object({
        object: objectKey,
        filter: z.array(filter).max(20).optional(),
        search: z.string().max(200).optional(),
        groupBy: z.string().max(64).optional(),
      }),
      handler: async (ctx, i) => {
        const { object, ...q } = i;
        const m = await model(ctx, object);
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
      surfaces: { ui: 'Object list > view tab counts', ai: true },
      input: z.object({
        object: objectKey,
        queries: z.array(z.object({ filter: z.array(filter).max(20).optional(), search: z.string().max(200).optional() })).max(20),
      }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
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
        );
        return { counts };
      },
    }),
    defineCommand({
      name: 'records.titles',
      title: 'Names of records',
      description: 'The names (titles) of the given records of one object, in one query; records you may not read are left out.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Lists and record pages > linked record names', ai: true },
      input: z.object({ object: objectKey, ids: z.array(z.uuid()).max(500) }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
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
      surfaces: { ui: 'Record > History', ai: true },
      input: z.object({ object: objectKey, id: z.uuid() }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        await load(ctx, m, i.id, 'read');
        return deps.repo.history(rc(ctx), m, i.id);
      },
    }),
    defineCommand({
      name: 'records.transitions',
      title: 'Possible status changes',
      description: 'The transitions out of a record’s current status, and whether you may make each (with reasons).',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Record > Status menu', ai: true },
      input: z.object({ object: objectKey, id: z.uuid() }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        const r = await load(ctx, m, i.id, 'read');
        if (!deps.rules) return [];
        // Without edit rights nothing is possible, whatever the flow says.
        const editable = await ctx.access.canRecord(i.object, ref(r), 'update');
        const options = (await deps.rules.options(ctx, m, r)) as { allowed: boolean; reasons: string[] }[];
        return editable ? options : options.map((o) => ({ ...o, allowed: false, reasons: ['You may not edit this record'] }));
      },
    }),
    defineCommand({
      name: 'records.transition',
      title: 'Change status',
      description: 'Move a record along its status flow with an event (e.g. "submit"); give the version you read.',
      requires: 'member',
      readOnly: false,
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
        if (r.version !== i.version)
          throw new DomainError(
            'VERSION_CONFLICT',
            `${m.object.labelSingular} was changed by someone else (now version ${r.version}); reload and try again`,
            { current: r.version },
          );
        const move = await deps.rules.transition(ctx, m, r, i.event, i.field);
        const guards = await deps.rules.transitionGuards?.(ctx, m, r, move);
        return deps.repo.transition(rc(ctx), m, i.id, i.version, move, guards);
      },
    }),
    defineCommand({
      name: 'records.share',
      title: 'Share a record',
      description: 'Let a person or everyone with a role view or edit one record. Needs edit rights on it.',
      requires: 'member',
      readOnly: false,
      surfaces: { ui: 'Record > Share', ai: true },
      input: z.object({ object: objectKey, id: z.uuid(), with: target, level: z.enum(['viewer', 'editor']) }),
      handler: async (ctx, i) => {
        const r = await load(ctx, await model(ctx, i.object), i.id, 'update');
        await ctx.access.share(i.object, ref(r), i.with, i.level);
        return { shared: true };
      },
    }),
    defineCommand({
      name: 'records.unshare',
      title: 'Stop sharing a record',
      description: 'Remove a person or role from a record they were shared with.',
      requires: 'member',
      readOnly: false,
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
      surfaces: { ui: 'Record > Share', ai: true },
      input: z.object({ object: objectKey, id: z.uuid() }),
      handler: async (ctx, i) => {
        const r = await load(ctx, await model(ctx, i.object), i.id, 'read');
        return ctx.access.shares(i.object, ref(r));
      },
    }),
  ];
}

/** Metadata commands: every customization, by a person or the AI, goes through the change pipeline. */
export function metadataCommands(deps: { pipeline: MetadataPipeline }): AnyCommand[] {
  /** Components every member may see to use the workspace; models and workflows are builder material. */
  const MEMBER_TYPES = new Set(['object', 'field', 'view', 'flow']);
  return [
    defineCommand({
      name: 'metadata.resolved',
      title: 'Workspace metadata',
      description:
        'The objects, fields, views and status flows of this workspace after layering, with the layer behind each property. People who manage metadata also get models, workflows and the workspace’s own layer.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Every page (what objects and fields exist)', ai: true },
      input: z.object({}),
      handler: async (ctx) => {
        const r = await deps.pipeline.resolved(ctx.tenantId);
        if (await ctx.access.can('manageMetadata')) return r;
        return {
          version: r.version,
          modules: r.modules,
          components: r.components.filter((c) => MEMBER_TYPES.has(c.type)),
          tenantEntries: [],
        };
      },
    }),
    defineCommand({
      name: 'workspace.myAccess',
      title: 'What you may do',
      description: 'Your workspace capabilities and the objects you may create records of, to show only actions you can take.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Every page (which actions to show)', ai: true },
      input: z.object({}),
      handler: async (ctx) => {
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const capabilities: string[] = [];
        for (const c of CAPABILITIES) if (await ctx.access.can(c)) capabilities.push(c);
        const canCreate: string[] = [];
        for (const c of r.components) {
          const key = c.type === 'object' ? c.props['key'] : undefined;
          if (typeof key === 'string' && (await ctx.access.canCreate(key))) canCreate.push(key);
        }
        return { capabilities, canCreate };
      },
    }),
    defineCommand({
      name: 'metadata.check',
      title: 'Check a change',
      description: 'Check a change set against the whole workspace without applying it.',
      requires: 'manageMetadata',
      readOnly: true,
      surfaces: { ui: 'Builder > Review changes', ai: true },
      input: z.object({ changeSet: changeSetInputSchema }),
      handler: (ctx, i) => deps.pipeline.check(ctx.tenantId, i.changeSet),
    }),
    defineCommand({
      name: 'metadata.apply',
      title: 'Apply a change',
      description: 'Apply a checked change set as the next metadata version.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Builder > Apply', ai: true },
      input: z.object({ changeSet: changeSetInputSchema, expectedVersion: z.number().int().min(0) }),
      handler: (ctx, i) => deps.pipeline.apply(ctx.tenantId, i.changeSet, ctx.actor, i.expectedVersion),
    }),
    defineCommand({
      name: 'metadata.history',
      title: 'Change history',
      description: 'Every applied metadata version with who made it.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Builder > History', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.pipeline.history(ctx.tenantId),
    }),
    defineCommand({
      name: 'metadata.rollback',
      title: 'Roll back',
      description: 'Restore an earlier metadata version as a new, fully checked version.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Builder > History > Restore', ai: true },
      input: z.object({ toVersion: z.number().int().min(1), expectedVersion: z.number().int().min(1) }),
      handler: (ctx, i) => deps.pipeline.rollback(ctx.tenantId, i.toVersion, ctx.actor, i.expectedVersion),
    }),
  ];
}

/**
 * Reports and grouped totals (ADR 0022). Every query is limited to what the caller may read: their
 * read scope on the reported object, and on each related object a filter or grouping goes through.
 */
export function reportCommands(deps: {
  repo: Pick<RecordRepository, 'groups' | 'list'>;
  models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
  reports: (tenantId: string) => Promise<ReadonlyMap<string, ReportProps>>;
  /** The workspace's time zone, for date-time buckets. */
  timeZone?: (tenantId: string) => Promise<string>;
  /** The workspace's base currency; reports show money in it. */
  baseCurrency?: (tenantId: string) => Promise<string>;
  /** Evaluate report formulas with the engine. */
  evaluate?: ReportData['evaluate'];
}): AnyCommand[] {
  const rc = (ctx: CommandContext): { tenantId: string; actor: CommandContext['actor'] } => ({ tenantId: ctx.tenantId, actor: ctx.actor });
  const restrictFor = async (ctx: CommandContext, object: string) => {
    const scope = await ctx.access.readScope(object);
    return scope.all ? undefined : { ...(scope.ownedBy !== undefined ? { ownedBy: scope.ownedBy } : {}), ids: scope.ids };
  };
  const dataFor = (
    ctx: CommandContext,
    models: ReadonlyMap<string, ObjectModel>,
    timeZone?: string,
    baseCurrency?: string,
  ): ReportData => ({
    model: (object) => models.get(object),
    groups: (m, q) => deps.repo.groups(rc(ctx), m, q),
    list: (m, q) => deps.repo.list(rc(ctx), m, q),
    ...(deps.evaluate ? { evaluate: deps.evaluate } : {}),
    ...(timeZone !== undefined ? { timeZone } : {}),
    ...(baseCurrency !== undefined ? { baseCurrency } : {}),
    restrict: (m) => restrictFor(ctx, m.object.key),
    relatedRestrict: async (m, relations) => {
      const out: Record<string, { ownedBy?: string; ids: readonly string[] }> = {};
      for (const rel of relations) {
        const target = m.fields.find((f) => f.key === rel)?.target;
        if (target === undefined) continue;
        const r = await restrictFor(ctx, target);
        if (r) out[rel] = r;
      }
      return out;
    },
    labels: async (m, ids, fields) => {
      const out = new Map<string, string>();
      if (ids.length === 0) return out;
      const scope = await restrictFor(ctx, m.object.key);
      // Readable: everything, the records given to the reader, or the ones they (or their agents) made.
      const readable = (r: RecordJson): boolean =>
        scope === undefined ||
        scope.ids.includes(r.id) ||
        (scope.ownedBy !== undefined &&
          ((r.createdBy.type === 'user' && r.createdBy.id === scope.ownedBy) ||
            (r.createdBy.type === 'agent' && (r.createdBy as { onBehalfOf?: string }).onBehalfOf === scope.ownedBy)));
      const keys = fields.length > 0 ? fields : [m.object.titleField ?? m.fields.find((f) => f.type === 'text')?.key ?? ''];
      for (let i = 0; i < ids.length; i += 500) {
        const page = await deps.repo.list(rc(ctx), m, { restrict: { ids: ids.slice(i, i + 500) }, limit: 500 });
        for (const r of page.records) {
          if (!readable(r)) continue;
          const parts = keys.map((k) => r.values[k]).filter((v) => typeof v === 'string' || typeof v === 'number');
          out.set(r.id, parts.join(' ') || r.id);
        }
      }
      return out;
    },
  });
  const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
  const pathSchema = z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}(\.[a-z][a-zA-Z0-9]{0,62})?$/);
  const groupFilter = z.object({
    field: pathSchema,
    op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn', 'isNull']),
    value: z.unknown().optional(),
  });
  return [
    defineCommand({
      name: 'reports.list',
      title: 'Reports',
      description: 'The reports of this workspace, with what each covers.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Sidebar > reports', ai: true },
      input: z.object({}),
      handler: async (ctx) =>
        [...(await deps.reports(ctx.tenantId)).entries()].map(([id, r]) => ({
          id,
          name: r.name,
          ...(r.description !== undefined ? { description: r.description } : {}),
          objects: [...new Set(Object.values(r.datasets).map((d) => d.object))],
          period: r.period,
          blocks: r.elements
            .filter((b) => b.hidden !== true)
            .map((b) => ({ id: b.id, kind: b.kind, ...(b.title !== undefined ? { title: b.title } : {}) })),
        })),
    }),
    defineCommand({
      name: 'reports.run',
      title: 'Run a report',
      description:
        'Calculate a report for a period (from and to) or as of a date (to): every dataset its blocks show, compared with the period before or the same period last year when asked. Only records you may read count.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Report page', ai: true },
      input: z.object({
        report: z.string().regex(/^report:[a-zA-Z0-9._-]{3,160}$/),
        from: day.optional(),
        to: day,
        compare: z.enum(['none', 'previous', 'lastYear']).optional(),
      }),
      handler: async (ctx, i) => {
        const r = (await deps.reports(ctx.tenantId)).get(i.report);
        if (!r) throw new DomainError('NOT_FOUND', `This workspace has no report ${i.report}`);
        return runReport(
          i.report,
          r,
          { ...(i.from !== undefined ? { from: i.from } : {}), to: i.to },
          dataFor(
            ctx,
            await deps.models(ctx.tenantId),
            deps.timeZone ? await deps.timeZone(ctx.tenantId) : undefined,
            deps.baseCurrency ? await deps.baseCurrency(ctx.tenantId) : undefined,
          ),
          i.compare ?? r.compare ?? 'none',
        );
      },
    }),
    defineCommand({
      name: 'reports.preview',
      title: 'Preview a report',
      description:
        'Calculate a report that is not saved yet (a draft in edit mode, or one an assistant is building), with the same rules as a saved one. Only records you may read count.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Report > Edit (live preview)', ai: true },
      input: z.object({
        props: reportPropsSchema,
        from: day.optional(),
        to: day,
        compare: z.enum(['none', 'previous', 'lastYear']).optional(),
      }),
      handler: async (ctx, i) =>
        runReport(
          'report:draft',
          i.props,
          { ...(i.from !== undefined ? { from: i.from } : {}), to: i.to },
          dataFor(
            ctx,
            await deps.models(ctx.tenantId),
            deps.timeZone ? await deps.timeZone(ctx.tenantId) : undefined,
            deps.baseCurrency ? await deps.baseCurrency(ctx.tenantId) : undefined,
          ),
          i.compare ?? i.props.compare ?? 'none',
        ),
    }),
    defineCommand({
      name: 'records.groups',
      title: 'Totals by group',
      description:
        'Count and add up records of an object, grouped by up to three fields; fields may be one relation away ("account.type"), and dates may be bucketed by day, week, month, quarter, year, weekday or hour. Measures count, sum, average, take the smallest or largest, or count distinct values, each optionally over only the records that pass its own filter. Order by a measure and keep the top rows. Only records you may read count.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Reports and dashboards', ai: true },
      input: z.object({
        object: z.string().regex(/^[a-z][a-zA-Z0-9]*\.[a-z][a-zA-Z0-9]*$/),
        groupBy: z
          .array(
            z.union([
              pathSchema,
              z.object({ field: pathSchema, bucket: z.enum(['day', 'week', 'month', 'quarter', 'year', 'weekday', 'hour']).optional() }),
            ]),
          )
          .max(3),
        sums: z.array(z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/)).max(6),
        measures: z
          .array(
            z.object({
              name: z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/),
              op: z.enum(['count', 'sum', 'avg', 'min', 'max', 'countDistinct']),
              field: z
                .string()
                .regex(/^[a-z][a-zA-Z0-9]{0,62}$/)
                .optional(),
              filter: z.array(groupFilter).max(10).optional(),
            }),
          )
          .max(8)
          .optional(),
        filter: z.array(groupFilter).max(20).optional(),
        orderBy: z.object({ measure: z.string(), direction: z.enum(['asc', 'desc']) }).optional(),
        top: z.number().int().min(1).max(500).optional(),
        limit: z.number().int().min(1).max(5000).optional(),
      }),
      handler: async (ctx, i) => {
        const models = await deps.models(ctx.tenantId);
        const m = models.get(i.object);
        if (!m) throw new DomainError('NOT_FOUND', `This workspace has no object "${i.object}"`);
        const path = (p: string) => {
          const [first = '', second] = p.split('.');
          if (second === undefined) return { field: first };
          const target = m.fields.find((f) => f.key === first)?.target;
          const tm = target !== undefined ? models.get(target) : undefined;
          if (!tm) throw new DomainError('VALIDATION_FAILED', `${i.object} has no relation "${first}"`);
          return { field: second, via: { relation: first, model: tm } };
        };
        const data = dataFor(ctx, models);
        const keys = i.groupBy.map((g) => (typeof g === 'string' ? { field: g } : g));
        const relations = [
          ...new Set(
            [
              ...keys.map((k) => k.field),
              ...(i.filter ?? []).map((f) => f.field),
              ...(i.measures ?? []).flatMap((x) => (x.filter ?? []).map((f) => f.field)),
            ]
              .filter((p) => p.includes('.'))
              .map((p) => p.split('.')[0] ?? ''),
          ),
        ];
        const restrict = await data.restrict(m);
        const rows = await deps.repo.groups(rc(ctx), m, {
          groupBy: keys.map((k) => ({ ...path(k.field), ...(k.bucket !== undefined ? { bucket: k.bucket } : {}) })),
          sums: i.sums.map((s) => ({ name: s, field: s })),
          ...(i.measures
            ? {
                measures: i.measures.map((x) => ({
                  name: x.name,
                  op: x.op,
                  ...(x.field !== undefined ? { field: x.field } : {}),
                  ...(x.filter ? { filter: x.filter.map((f) => ({ ...path(f.field), op: f.op, value: f.value })) } : {}),
                })),
              }
            : {}),
          filter: (i.filter ?? []).map((f) => ({ ...path(f.field), op: f.op, value: f.value })),
          ...(restrict ? { restrict } : {}),
          relatedRestrict: await data.relatedRestrict(m, relations),
          ...(i.orderBy ? { orderBy: i.orderBy } : {}),
          ...(i.top !== undefined ? { top: i.top } : {}),
          ...(i.limit !== undefined ? { limit: i.limit } : {}),
          ...(deps.timeZone ? { timeZone: await deps.timeZone(ctx.tenantId) } : {}),
        });
        return { rows };
      },
    }),
  ];
}

/** The modules a workspace can install: every version the registry offers. */
export interface ModuleCatalog {
  available(): Promise<readonly ModuleManifest[]>;
  /**
   * Marketplace details by module key (ADR 0030): its label, what it may do, versions withdrawn.
   * Modules without a listing ship with the platform.
   */
  listings?(): Promise<
    ReadonlyMap<
      string,
      {
        readonly label: 'official' | 'verified' | 'community';
        /** Reviewers' picks (ADR 0031), shown first. */
        readonly featured?: boolean;
        readonly permissions?: unknown;
        readonly withdrawn: Readonly<Record<string, string>>;
      }
    >
  >;
}

/**
 * Modules on offer. Installing, upgrading and removing one is a change set (`installModule`,
 * `upgradeModule`, `uninstallModule`) checked and applied by the change pipeline like any other.
 */
export function moduleCommands(deps: { catalog: ModuleCatalog }): AnyCommand[] {
  return [
    defineCommand({
      name: 'modules.available',
      title: 'Modules you can install',
      description:
        'Every module the registry offers (featured ones first), newest version first, with what each needs. What the workspace has installed is in its metadata (metadata.resolved).',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Settings > Modules', ai: true },
      input: z.object({}),
      handler: async () => {
        const byKey = new Map<string, ModuleManifest[]>();
        const listings: ReadonlyMap<string, { label: string; featured?: boolean; permissions?: unknown; withdrawn: Readonly<Record<string, string>> }> =
          (await deps.catalog.listings?.()) ?? new Map();
        for (const m of await deps.catalog.available()) byKey.set(m.key, [...(byKey.get(m.key) ?? []), m]);
        return {
          modules: [...byKey.values()]
            .map((versions) => {
              const sorted = [...versions].sort((a, b) => compareVersions(b.version, a.version));
              const latest = sorted[0];
              if (!latest) throw new Error('unreachable: a module key with no versions');
              const listing = listings.get(latest.key);
              const withdrawn = listing?.withdrawn ?? {};
              // Withdrawn versions stay for the workspaces that have them; the newest on offer is not one.
              const offered = sorted.filter((v) => !(v.version in withdrawn));
              return {
                key: latest.key,
                name: latest.name,
                description: latest.description,
                label: listing?.label ?? 'official',
                featured: listing?.featured === true,
                ...(latest.categories !== undefined ? { categories: latest.categories } : {}),
                ...(listing?.permissions !== undefined ? { permissions: listing.permissions } : {}),
                withdrawn,
                ...(latest.summary !== undefined ? { summary: latest.summary } : {}),
                ...(latest.icon !== undefined ? { icon: latest.icon } : {}),
                ...(latest.accent !== undefined ? { accent: latest.accent } : {}),
                ...(latest.logo !== undefined ? { logo: latest.logo } : {}),
                ...(latest.banner !== undefined ? { banner: latest.banner } : {}),
                tier: latest.tier,
                publisher: latest.publisher,
                latest: offered[0]?.version ?? null,
                versions: sorted.map((v) => v.version),
                requires: latest.requires,
              };
            })
            .sort((a, b) => Number(b.featured) - Number(a.featured) || a.name.localeCompare(b.name)),
        };
      },
    }),
  ];
}

/** Semantic version order (pre-releases before their release). */
function compareVersions(a: string, b: string): number {
  const parse = (v: string): { nums: number[]; pre: string } => {
    const [core = '', pre = ''] = v.split('-', 2);
    return { nums: core.split('.').map(Number), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === '') return 1;
  if (y.pre === '') return -1;
  return x.pre.localeCompare(y.pre);
}

/** Roles are workspace data: list them, define your own, remove unused ones. */
export function roleCommands(deps: { roles: RoleStore }): AnyCommand[] {
  return [
    defineCommand({
      name: 'roles.list',
      title: 'Roles',
      description: 'The roles of this workspace and what each grants.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Settings > Roles', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.roles.roles(ctx.tenantId),
    }),
    defineCommand({
      name: 'roles.define',
      title: 'Define a role',
      description:
        'Create a role or change one (give the version you read). Grants say what holders may do per object or for all objects ("*").',
      requires: 'manageRoles',
      readOnly: false,
      surfaces: { ui: 'Settings > Roles > Edit', ai: true },
      input: z.object({ role: roleInputSchema, version: z.number().int().min(1).optional() }),
      handler: async (ctx, i) => {
        // Nobody hands out a workspace capability they do not hold themselves.
        for (const c of i.role.grants.capabilities) {
          if (!(await ctx.access.can(c))) throw new DomainError('FORBIDDEN', `You cannot grant ${c}: your own role does not have it`);
        }
        return deps.roles.defineRole(ctx.tenantId, i.role, i.version);
      },
    }),
    defineCommand({
      name: 'roles.remove',
      title: 'Remove a role',
      description: 'Remove a role that nobody holds. Built-in roles stay.',
      requires: 'manageRoles',
      readOnly: false,
      surfaces: { ui: 'Settings > Roles > Remove', ai: true },
      input: z.object({ key: roleKeySchema }),
      handler: async (ctx, i) => {
        await deps.roles.removeRole(ctx.tenantId, i.key);
        return { removed: true };
      },
    }),
  ];
}

/** Members and invitations. Only owners give or take the owner role. */
export function memberCommands(deps: { members: MemberDirectory; roles: RoleStore }): AnyCommand[] {
  const assertOwnerRules = async (ctx: CommandContext, roles: readonly (string | undefined)[]): Promise<void> => {
    if (roles.includes(OWNER_ROLE) && !(await ctx.access.holdsRole(OWNER_ROLE)))
      throw new DomainError('FORBIDDEN', 'Only an owner can give or take the owner role');
  };
  const actorUser = (ctx: CommandContext): string => {
    if (ctx.actor.type === 'user') return ctx.actor.id;
    if (ctx.actor.type === 'agent') return ctx.actor.onBehalfOf;
    throw new DomainError('FORBIDDEN', 'Only people and their agents manage members');
  };
  const change = async (ctx: CommandContext, userId: string, to: string | undefined): Promise<void> => {
    const current = (await deps.members.members(ctx.tenantId)).find((m) => m.user.id === userId);
    if (!current) throw new DomainError('NOT_FOUND', 'That person is not a member of this workspace');
    await assertOwnerRules(ctx, [current.role, to]);
    await deps.members.setRole(ctx.tenantId, userId, to);
    await deps.roles.settle();
  };
  return [
    defineCommand({
      name: 'members.list',
      title: 'Members',
      description: 'People in this workspace and their roles.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Settings > Members', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.members.members(ctx.tenantId),
    }),
    defineCommand({
      name: 'members.invite',
      title: 'Invite someone',
      description: 'Invite a person by email with a role. Returns the invitation token once, for the link.',
      requires: 'manageMembers',
      readOnly: false,
      surfaces: { ui: 'Settings > Members > Invite', ai: true },
      input: z.object({ email: z.string().max(320), role: roleKeySchema }),
      handler: async (ctx, i) => {
        await assertOwnerRules(ctx, [i.role]);
        return deps.members.invite(ctx.tenantId, actorUser(ctx), i.email, i.role);
      },
    }),
    defineCommand({
      name: 'members.setRole',
      title: 'Change a role',
      description: "Change a member's role.",
      requires: 'manageMembers',
      readOnly: false,
      surfaces: { ui: 'Settings > Members > Role', ai: true },
      input: z.object({ userId: z.uuid(), role: roleKeySchema }),
      handler: async (ctx, i) => {
        await change(ctx, i.userId, i.role);
        return { role: i.role };
      },
    }),
    defineCommand({
      name: 'members.remove',
      title: 'Remove a member',
      description: 'Remove a person from this workspace. A workspace always keeps an owner.',
      requires: 'manageMembers',
      readOnly: false,
      surfaces: { ui: 'Settings > Members > Remove', ai: true },
      input: z.object({ userId: z.uuid() }),
      handler: async (ctx, i) => {
        await change(ctx, i.userId, undefined);
        return { removed: true };
      },
    }),
  ];
}

/**
 * Agents: credentials people create for AI clients (MCP) and automations. An agent acts for the
 * person who made it, with its own role, and is allowed only what both are allowed.
 */
export function agentCommands(deps: { agents: AgentDirectory; roles: RoleStore }): AnyCommand[] {
  const person = (ctx: CommandContext): string => {
    if (ctx.actor.type !== 'user') throw new DomainError('FORBIDDEN', 'Only people create and manage agents');
    return ctx.actor.id;
  };
  return [
    defineCommand({
      name: 'agents.create',
      title: 'Create an agent',
      description: 'Create an agent that acts for you with a role. Returns its token once.',
      requires: 'member',
      readOnly: false,
      surfaces: { ui: 'Settings > Agents > New', ai: true },
      input: z.object({ name: z.string().max(80), role: roleKeySchema, expiresAt: z.iso.datetime().optional() }),
      handler: async (ctx, i) => {
        const r = await deps.agents.createAgent({
          tenantId: ctx.tenantId,
          userId: person(ctx),
          name: i.name,
          role: i.role,
          ...(i.expiresAt ? { expiresAt: i.expiresAt } : {}),
        });
        await deps.roles.settle();
        return r;
      },
    }),
    defineCommand({
      name: 'agents.list',
      title: 'Agents',
      description: 'Your agents; everyone’s if you manage members.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Settings > Agents', ai: true },
      input: z.object({}),
      handler: async (ctx) => deps.agents.agents(ctx.tenantId, (await ctx.access.can('manageMembers')) ? undefined : person(ctx)),
    }),
    defineCommand({
      name: 'agents.revoke',
      title: 'Revoke an agent',
      description: 'Stop an agent at once. You can revoke your own; members managers can revoke any.',
      requires: 'member',
      readOnly: false,
      surfaces: { ui: 'Settings > Agents > Revoke', ai: true },
      input: z.object({ agentId: z.uuid() }),
      handler: async (ctx, i) => {
        const me = person(ctx);
        const mine = (await deps.agents.agents(ctx.tenantId, me)).some((a) => a.id === i.agentId);
        if (!mine && !(await ctx.access.can('manageMembers'))) throw new DomainError('NOT_FOUND', 'No such agent');
        await deps.agents.revokeAgent(ctx.tenantId, i.agentId);
        await deps.roles.settle();
        return { revoked: true };
      },
    }),
  ];
}

/** What the workflow commands need from the workflow runtime (implemented by @ew/runtime/workflows). */
export interface WorkflowsPort {
  startManually(ctx: CommandContext, workflow: string, recordId?: string): Promise<string>;
  tasks(ctx: CommandContext): Promise<unknown[]>;
  answer(
    ctx: CommandContext,
    taskId: string,
    answer: { decision?: 'approved' | 'rejected'; comment?: string; values?: Record<string, unknown> },
  ): Promise<unknown>;
  runs(
    tenantId: string,
    filter: { workflow?: string; status?: 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled'; limit?: number },
  ): Promise<{ actor: CommandContext['actor'] }[]>;
  run(tenantId: string, runId: string): Promise<{ actor: CommandContext['actor'] }>;
  cancel(tenantId: string, runId: string): Promise<void>;
  webhookSecret(tenantId: string, workflow: string): Promise<{ path: string; secret: string; rotatedAt: string }>;
  rotateWebhookSecret(tenantId: string, workflow: string): Promise<{ path: string; secret: string; rotatedAt: string }>;
}

/**
 * Workflows: start one by hand, see runs, answer approvals and forms, cancel. People see the runs
 * they caused; those who manage metadata see all.
 */
export function workflowCommands(deps: { workflows: WorkflowsPort }): AnyCommand[] {
  const person = (a: CommandContext['actor']): string | undefined =>
    a.type === 'user' ? a.id : a.type === 'agent' ? a.onBehalfOf : undefined;
  const mine = (ctx: CommandContext, r: { actor: CommandContext['actor'] }): boolean =>
    person(r.actor) !== undefined && person(r.actor) === person(ctx.actor);
  const seeAll = (ctx: CommandContext): Promise<boolean> => ctx.access.can('manageMetadata');
  return [
    defineCommand({
      name: 'workflows.start',
      title: 'Run a workflow',
      description: 'Start a workflow that is run by hand, on a record when it needs one. It acts as you.',
      requires: 'member',
      readOnly: false,
      surfaces: { ui: 'Record > Run workflow', ai: true },
      input: z.object({ workflow: z.string().regex(/^workflow:[a-zA-Z0-9._-]{3,160}$/), recordId: z.uuid().optional() }),
      handler: async (ctx, i) => ({ runId: await deps.workflows.startManually(ctx, i.workflow, i.recordId) }),
    }),
    defineCommand({
      name: 'workflows.runs',
      title: 'Workflow runs',
      description: 'Recent runs: yours, or everyone’s if you manage metadata.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Automations > Runs', ai: true },
      input: z.object({
        workflow: z.string().max(200).optional(),
        status: z.enum(['running', 'waiting', 'completed', 'failed', 'cancelled']).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      }),
      handler: async (ctx, i) => {
        const runs = await deps.workflows.runs(ctx.tenantId, i);
        return (await seeAll(ctx)) ? runs : runs.filter((r) => mine(ctx, r));
      },
    }),
    defineCommand({
      name: 'workflows.run',
      title: 'Workflow run',
      description: 'One run: each step it took, what it gave, and what it waits for.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Automations > Runs > Run', ai: true },
      input: z.object({ runId: z.uuid() }),
      handler: async (ctx, i) => {
        const r = await deps.workflows.run(ctx.tenantId, i.runId);
        if (!mine(ctx, r) && !(await seeAll(ctx))) throw new DomainError('NOT_FOUND', `No run ${i.runId}`);
        return r;
      },
    }),
    defineCommand({
      name: 'workflows.cancel',
      title: 'Cancel a run',
      description: 'Stop a running or waiting run; its open tasks are cancelled.',
      requires: 'member',
      readOnly: false,
      surfaces: { ui: 'Automations > Runs > Cancel', ai: true },
      input: z.object({ runId: z.uuid() }),
      handler: async (ctx, i) => {
        const r = await deps.workflows.run(ctx.tenantId, i.runId);
        if (!mine(ctx, r) && !(await seeAll(ctx))) throw new DomainError('NOT_FOUND', `No run ${i.runId}`);
        await deps.workflows.cancel(ctx.tenantId, i.runId);
        return { cancelled: true };
      },
    }),
    defineCommand({
      name: 'workflows.webhookSecret',
      title: 'Webhook secret',
      description: 'The signing secret and path of a webhook workflow, to set up the sender.',
      requires: 'manageMetadata',
      readOnly: true,
      surfaces: { ui: 'Automations > Workflow > Webhook', ai: true },
      input: z.object({ workflow: z.string().regex(/^workflow:[a-zA-Z0-9._-]{3,160}$/) }),
      handler: (ctx, i) => deps.workflows.webhookSecret(ctx.tenantId, i.workflow),
    }),
    defineCommand({
      name: 'workflows.rotateWebhookSecret',
      title: 'New webhook secret',
      description: 'Replace a webhook’s signing secret; requests signed with the old one stop working.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Automations > Workflow > Webhook > Rotate', ai: true },
      input: z.object({ workflow: z.string().regex(/^workflow:[a-zA-Z0-9._-]{3,160}$/) }),
      handler: (ctx, i) => deps.workflows.rotateWebhookSecret(ctx.tenantId, i.workflow),
    }),
    defineCommand({
      name: 'workflows.tasks',
      title: 'My tasks',
      description: 'Approvals and forms waiting for you.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Inbox > Tasks', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.workflows.tasks(ctx),
    }),
    defineCommand({
      name: 'workflows.answer',
      title: 'Answer a task',
      description: 'Approve or reject an approval (with a comment), or submit a form’s values. The workflow continues.',
      requires: 'member',
      readOnly: false,
      surfaces: { ui: 'Inbox > Tasks > Answer', ai: true },
      input: z.object({
        taskId: z.uuid(),
        decision: z.enum(['approved', 'rejected']).optional(),
        comment: z.string().max(4000).optional(),
        values: z.record(z.string(), z.unknown()).optional(),
      }),
      handler: (ctx, i) => {
        const { taskId, ...answer } = i;
        return deps.workflows.answer(ctx, taskId, answer);
      },
    }),
  ];
}

/**
 * Module settings (ADR 0025): each module's `settings` component with the workspace's values. A value
 * is a tenant-layer patch of one element, so it goes through the change pipeline like any other
 * customization (checked, versioned, can be rolled back, kept across upgrades).
 */
export function settingsCommands(deps: { pipeline: MetadataPipeline }): AnyCommand[] {
  return [
    defineCommand({
      name: 'settings.list',
      title: 'Module settings',
      description:
        'Every module’s settings (numbering patterns, default accounts, terms and so on) with their type, default and the workspace’s value. Logic reads them as <module>.<setting>.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Settings > Modules', ai: true },
      input: z.object({}),
      handler: async (ctx) => {
        const r = await deps.pipeline.resolved(ctx.tenantId);
        return {
          version: r.version,
          modules: r.components
            .filter((c) => c.type === 'settings')
            .flatMap((c) => {
              const p = settingsPropsSchema.safeParse(c.props);
              if (!p.success) return [];
              const module = c.id.slice('settings:'.length);
              return [
                {
                  module,
                  label: p.data.label,
                  ...(p.data.description !== undefined ? { description: p.data.description } : {}),
                  settings: p.data.elements.map((e) => ({ ...e, name: `${module}.${e.id}`, effective: settingValueOf(e) })),
                },
              ];
            }),
        };
      },
    }),
    defineCommand({
      name: 'settings.set',
      title: 'Change a module setting',
      description:
        'Set one module setting for this workspace (null goes back to the default). Checked like any metadata change; the new version can be rolled back.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Settings > Modules', ai: true },
      input: z.object({
        module: z.string().regex(/^[a-z][a-z0-9]{0,19}$/),
        setting: z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/),
        value: z.union([z.string().max(500), z.number(), z.boolean(), z.null()]),
        expectedVersion: z.number().int().min(0).optional(),
      }),
      handler: async (ctx, i) => {
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const id = `settings:${i.module}`;
        const c = r.components.find((x) => x.id === id);
        const p = c ? settingsPropsSchema.safeParse(c.props) : undefined;
        const el = p?.success ? p.data.elements.find((e) => e.id === i.setting) : undefined;
        if (!el) throw new DomainError('NOT_FOUND', `There is no setting "${i.module}.${i.setting}"`);
        const issue = settingValueIssue(el, i.value);
        if (issue !== undefined) throw new DomainError('VALIDATION_FAILED', issue, { field: i.setting });
        // Keep the workspace's other values: the tenant layer holds one entry per component.
        const mine = r.tenantEntries.find((e) => e.id === id && e.op === 'patch');
        const elements = (mine?.op === 'patch' ? (mine.elements ?? []) : []).filter((e) => e['id'] !== i.setting);
        const value = i.value === null || i.value === '' ? undefined : i.value;
        const entry: LayerEntry = {
          op: 'patch',
          id,
          ...(mine?.op === 'patch' && mine.props ? { props: mine.props } : {}),
          elements: [...elements, value === undefined ? { id: i.setting, value: null } : { id: i.setting, value }],
        };
        const out = await deps.pipeline.apply(
          ctx.tenantId,
          {
            title: `Set ${el.label}`,
            source: ctx.actor.type === 'agent' ? 'ai' : 'user',
            ops: [{ op: 'upsertEntry', entry }],
          },
          ctx.actor,
          i.expectedVersion ?? r.version,
        );
        return { ...(out as object), name: `${i.module}.${i.setting}`, value: value ?? null };
      },
    }),
  ];
}

/** What the workspace commands need (implemented by @ew/platform/tenancy and identity). */
export interface WorkspaceSettingsPort {
  get(tenantId: string): Promise<WorkspaceSettingsDoc & { timeZone: string }>;
  setTimeZone(tenantId: string, timeZone: string): Promise<WorkspaceSettingsDoc & { timeZone: string }>;
  update(
    tenantId: string,
    change: WorkspaceSettingsChange,
    canChangeBase?: (from: string, to: string) => Promise<string | undefined>,
  ): Promise<WorkspaceSettingsDoc & { timeZone: string }>;
  logo(tenantId: string): Promise<string | null>;
  setLogo(tenantId: string, dataUrl: string | null): Promise<string | null>;
}

export interface UserPreferencesPort {
  get(userId: string): Promise<UserPreferences>;
  set(userId: string, change: Record<string, unknown>): Promise<UserPreferences>;
}

/** The person behind an actor: a user, or the user an agent acts for. */
const personOf = (actor: CommandContext['actor']): string => {
  if (actor.type === 'user') return actor.id;
  if (actor.type === 'agent') return actor.onBehalfOf;
  throw new DomainError('FORBIDDEN', 'Only people have preferences');
};

/**
 * Workspace settings (ADR 0025): business details, regional formats, base currency, branding; the
 * logo; and each person's own preferences.
 */
export function workspaceCommands(deps: {
  settings: WorkspaceSettingsPort;
  preferences?: UserPreferencesPort;
  onTimeZoneChanged?: (tenantId: string, actor: CommandContext['actor']) => Promise<void>;
  /** Why the base currency may not change now (a converted amount exists), or undefined. */
  baseCurrencyLock?: (ctx: CommandContext, from: string, to: string) => Promise<string | undefined>;
}): AnyCommand[] {
  const out: AnyCommand[] = [
    defineCommand({
      name: 'workspace.settings',
      title: 'Workspace settings',
      description:
        'The workspace name, business details (address, email, phone, tax number), regional settings (time zone, base currency, date, time and number formats, week start, fiscal year start) and branding (accent colour, report palette, pinned colours).',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Settings > Workspace', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.settings.get(ctx.tenantId),
    }),
    defineCommand({
      name: 'workspace.update',
      title: 'Change workspace settings',
      description:
        'Change some workspace settings; each section merges into what is there and the whole result must be valid. The base currency can change only while no record holds a converted amount.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Settings > Workspace', ai: true },
      input: workspaceSettingsChangeSchema,
      handler: async (ctx, i) => {
        const before = await deps.settings.get(ctx.tenantId);
        const lock = deps.baseCurrencyLock;
        const out = await deps.settings.update(ctx.tenantId, i, lock ? (from, to) => lock(ctx, from, to) : undefined);
        if (out.timeZone !== before.timeZone) await deps.onTimeZoneChanged?.(ctx.tenantId, ctx.actor);
        return out;
      },
    }),
    defineCommand({
      name: 'workspace.setTimeZone',
      title: 'Set the time zone',
      description: 'The IANA time zone (e.g. Africa/Nairobi) schedules use unless they name their own.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Settings > Workspace > Time zone', ai: true },
      input: z.object({ timeZone: z.string().min(1).max(64) }),
      handler: async (ctx, i) => {
        const out = await deps.settings.setTimeZone(ctx.tenantId, i.timeZone);
        await deps.onTimeZoneChanged?.(ctx.tenantId, ctx.actor);
        return out;
      },
    }),
    defineCommand({
      name: 'workspace.logo',
      title: 'Workspace logo',
      description: 'The workspace logo as a data URL, or null.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Every page (the sidebar)', ai: true },
      input: z.object({}),
      handler: async (ctx) => ({ logo: await deps.settings.logo(ctx.tenantId) }),
    }),
    defineCommand({
      name: 'workspace.setLogo',
      title: 'Set the workspace logo',
      description: 'A PNG, JPEG or WebP image as a data URL, up to 256 KB; null removes the logo.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Settings > Workspace > Branding', ai: true },
      input: z.object({ logo: z.string().max(400_000).nullable() }),
      handler: async (ctx, i) => ({ logo: await deps.settings.setLogo(ctx.tenantId, i.logo) }),
    }),
  ];
  const prefs = deps.preferences;
  if (prefs)
    out.push(
      defineCommand({
        name: 'me.preferences',
        title: 'My preferences',
        description: 'Your theme and how dates, times and numbers are shown to you. Unset formats follow the workspace.',
        requires: 'member',
        readOnly: true,
        surfaces: { ui: 'Settings > My preferences', ai: true },
        input: z.object({}),
        handler: (ctx) => prefs.get(personOf(ctx.actor)),
      }),
      defineCommand({
        name: 'me.setPreferences',
        title: 'Change my preferences',
        description: 'Change your theme or display formats; a format set to null follows the workspace again. Only changes what you see.',
        requires: 'member',
        readOnly: false,
        surfaces: { ui: 'Settings > My preferences', ai: true },
        input: z.object({
          theme: z.enum(['system', 'light', 'dark']).optional(),
          dateFormat: z.enum(DATE_FORMATS).nullable().optional(),
          timeFormat: z.enum(TIME_FORMATS).nullable().optional(),
          numberFormat: z.enum(NUMBER_FORMATS).nullable().optional(),
          weekStart: z.enum(WEEK_STARTS).nullable().optional(),
        }),
        handler: (ctx, i) => prefs.set(personOf(ctx.actor), i),
      }),
    );
  return out;
}

/** What the rate commands need (implemented by @ew/platform/data's ExchangeRates and the runtime). */
export interface RatesPort {
  latest(tenantId: string, base: string, currencies: readonly string[], day: string): Promise<unknown[]>;
  /** Every currency with a rate to or from the base currency on or before a day. */
  currencies(tenantId: string, base: string, day: string): Promise<string[]>;
  history(tenantId: string, from: string, to: string, limit?: number): Promise<unknown[]>;
  set(tenantId: string, input: { from: string; to: string; day: string; rate: string; note?: string }, actor: unknown): Promise<unknown>;
  remove(tenantId: string, from: string, to: string, day: string): Promise<boolean>;
  /** Fetch published rates for the workspace's currencies now; undefined when fetching is off. */
  refresh?(tenantId: string): Promise<{ stored: number; failed: string[] }>;
  /** The provider's name, or undefined when fetching is off. */
  provider?: string;
}

const currency = z.string().regex(/^[A-Z]{3}$/, 'A three-letter currency code like KES');
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');

/** Exchange rates (ADR 0026): what the workspace converts at, and the rates it types itself. */
export function ratesCommands(deps: {
  rates: RatesPort;
  settings: Pick<WorkspaceSettingsPort, 'get'>;
  today: (tenantId: string) => Promise<string>;
}): AnyCommand[] {
  return [
    defineCommand({
      name: 'rates.list',
      title: 'Exchange rates',
      description:
        'The base currency and the rate of every currency to it on a day (default today): the newest on or before it, with its day and where it came from (a provider, or "workspace" for a rate typed here).',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Settings > Currencies', ai: true },
      input: z.object({ day: isoDay.optional() }),
      handler: async (ctx, i) => {
        const s = await deps.settings.get(ctx.tenantId);
        const day = i.day ?? (await deps.today(ctx.tenantId));
        const base = s.locale.baseCurrency;
        const currencies = await deps.rates.currencies(ctx.tenantId, base, day);
        return {
          base,
          currencies,
          day,
          provider: deps.rates.provider ?? null,
          rates: await deps.rates.latest(ctx.tenantId, base, currencies, day),
        };
      },
    }),
    defineCommand({
      name: 'rates.history',
      title: 'Rate history',
      description: 'Rates of one currency pair, newest first: typed and published.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Settings > Currencies > a currency', ai: true },
      input: z.object({ from: currency, to: currency, limit: z.number().int().min(1).max(400).optional() }),
      handler: (ctx, i) => deps.rates.history(ctx.tenantId, i.from, i.to, i.limit),
    }),
    defineCommand({
      name: 'rates.set',
      title: 'Set a rate',
      description:
        'Type the rate from one currency to another for a day (1 from = rate to). It wins over the published rate of that day and applies until a newer rate.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Settings > Currencies > Add a rate', ai: true },
      input: z.object({
        from: currency,
        to: currency,
        day: isoDay,
        rate: z.string().regex(/^\d{1,18}(\.\d{1,12})?$/, 'A number above zero with up to 12 decimals'),
        note: z.string().max(300).optional(),
      }),
      handler: (ctx, i) => deps.rates.set(ctx.tenantId, i, ctx.actor),
    }),
    defineCommand({
      name: 'rates.remove',
      title: 'Remove a typed rate',
      description: 'Remove a rate typed for a day; the published rate applies again.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Settings > Currencies > a rate', ai: true },
      input: z.object({ from: currency, to: currency, day: isoDay }),
      handler: async (ctx, i) => ({ removed: await deps.rates.remove(ctx.tenantId, i.from, i.to, i.day) }),
    }),
    defineCommand({
      name: 'rates.refresh',
      title: 'Fetch rates now',
      description: 'Fetch published rates to the base currency now, at most once a minute.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Settings > Currencies > Refresh', ai: true },
      input: z.object({}),
      handler: async (ctx) => {
        if (!deps.rates.refresh)
          throw new DomainError('CONFLICT', 'Fetching rates is turned off for this installation; type rates instead');
        return deps.rates.refresh(ctx.tenantId);
      },
    }),
  ];
}

/** What the connection commands need (implemented by @ew/platform/connections). */
export interface ConnectionsPort {
  list(tenantId: string): Promise<unknown[]>;
  define(tenantId: string, input: unknown, actor: CommandContext['actor'], expectedVersion?: number): Promise<unknown>;
  remove(tenantId: string, key: string): Promise<void>;
  test(tenantId: string, key: string): Promise<{ ok: boolean; detail: string }>;
}

/**
 * Connections to outside systems (web APIs, SMTP). Secrets go in and never come out; only people
 * whose role allows managing connections see or change them.
 */
export function connectionCommands(deps: { connections: ConnectionsPort }): AnyCommand[] {
  const key = z.string().regex(/^[a-z][a-zA-Z0-9]{1,39}$/);
  return [
    defineCommand({
      name: 'connections.list',
      title: 'Connections',
      description: 'Web API and email connections of this workspace: settings and which secrets are set (never their values).',
      requires: 'manageConnections',
      readOnly: true,
      surfaces: { ui: 'Settings > Connections', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.connections.list(ctx.tenantId),
    }),
    defineCommand({
      name: 'connections.define',
      title: 'Set up a connection',
      description:
        'Create or change a web API (base URL, authentication) or SMTP connection. Secrets given replace stored ones; others stay.',
      requires: 'manageConnections',
      readOnly: false,
      surfaces: { ui: 'Settings > Connections > Edit', ai: true },
      input: z.object({ connection: z.record(z.string(), z.unknown()), version: z.number().int().min(1).optional() }),
      handler: (ctx, i) => deps.connections.define(ctx.tenantId, i.connection, ctx.actor, i.version),
    }),
    defineCommand({
      name: 'connections.remove',
      title: 'Remove a connection',
      description: 'Remove a connection and its secrets. Workflows that use it fail until it is set up again.',
      requires: 'manageConnections',
      readOnly: false,
      surfaces: { ui: 'Settings > Connections > Remove', ai: true },
      input: z.object({ key }),
      handler: async (ctx, i) => {
        await deps.connections.remove(ctx.tenantId, i.key);
        return { removed: true };
      },
    }),
    defineCommand({
      name: 'connections.test',
      title: 'Test a connection',
      description: 'Check that a connection answers: a request to its base URL, or an SMTP handshake.',
      requires: 'manageConnections',
      readOnly: true,
      surfaces: { ui: 'Settings > Connections > Test', ai: true },
      input: z.object({ key }),
      handler: (ctx, i) => deps.connections.test(ctx.tenantId, i.key),
    }),
  ];
}

/** Personal views (implemented by @ew/platform/data). */
export interface PersonalViewsPort {
  list(tenantId: string, userId: string, object: string): Promise<{ id: string; object: string; props: unknown; version: number }[]>;
  save(tenantId: string, userId: string, input: { id?: string; version?: number; props: unknown }): Promise<unknown>;
  remove(tenantId: string, userId: string, id: string): Promise<void>;
}

const viewIdSchema = z.string().regex(/^view:[a-zA-Z0-9._-]{3,160}$/);

/**
 * Views: workspace views are `view` metadata components (so modules ship them, workspaces patch
 * them, and every change is a version that can be rolled back); personal views belong to one
 * person. Saving a workspace view needs the manageViews capability.
 */
export function viewCommands(deps: { pipeline: MetadataPipeline; personal: PersonalViewsPort }): AnyCommand[] {
  const person = (ctx: CommandContext): string => {
    const id = ctx.actor.type === 'user' ? ctx.actor.id : ctx.actor.type === 'agent' ? ctx.actor.onBehalfOf : undefined;
    if (id === undefined) throw new DomainError('FORBIDDEN', 'Only people and their agents have personal views');
    return id;
  };
  const props = z.record(z.string(), z.unknown());
  return [
    defineCommand({
      name: 'views.list',
      title: 'Views of an object',
      description: 'The workspace views of an object and your own, and whether you may change workspace views.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Object list > Views', ai: true },
      input: z.object({ object: objectKey }),
      handler: async (ctx, i) => {
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const workspace = r.components
          .filter((c) => c.type === 'view' && c.props['object'] === i.object && c.props['hidden'] !== true)
          .map((c) => ({ id: c.id, props: c.props, definedBy: c.definedBy }));
        return {
          metadataVersion: r.version,
          canManage: await ctx.access.can('manageViews'),
          workspace,
          personal: await deps.personal.list(ctx.tenantId, person(ctx), i.object),
        };
      },
    }),
    defineCommand({
      name: 'views.save',
      title: 'Save a view',
      description:
        'Save a view for yourself, or for everyone in the workspace (needs manageViews). A workspace view from a module is kept as a workspace change on top of it.',
      requires: 'member',
      readOnly: false,
      surfaces: { ui: 'Object list > View bar > Save', ai: true },
      input: z.discriminatedUnion('visibility', [
        z.object({ visibility: z.literal('personal'), id: z.uuid().optional(), version: z.number().int().min(1).optional(), props }),
        z.object({ visibility: z.literal('workspace'), id: viewIdSchema, props, expectedVersion: z.number().int().min(0) }),
      ]),
      handler: async (ctx, i) => {
        if (i.visibility === 'personal') {
          return deps.personal.save(ctx.tenantId, person(ctx), {
            props: i.props,
            ...(i.id !== undefined ? { id: i.id } : {}),
            ...(i.version !== undefined ? { version: i.version } : {}),
          });
        }
        if (!(await ctx.access.can('manageViews')))
          throw new DomainError('FORBIDDEN', 'Saving views for the whole workspace needs the "manageViews" capability', {
            capability: 'manageViews',
          });
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const existing = r.components.find((c) => c.id === i.id);
        if (existing && existing.type !== 'view') throw new DomainError('VALIDATION_FAILED', `${i.id} is not a view`);
        let entry: LayerEntry;
        if (!existing || existing.definedBy === 'tenant') {
          entry = { op: 'define', id: i.id, type: 'view', props: i.props };
        } else {
          // A module's view: patch its properties; elements merge one by one.
          const { elements, ...rest } = i.props;
          const next = Array.isArray(elements) ? (elements as Record<string, unknown>[]) : [];
          const before = Array.isArray(existing.props['elements']) ? (existing.props['elements'] as { id: string }[]) : [];
          const kept = new Set(next.map((e) => e['id']));
          entry = {
            op: 'patch',
            id: i.id,
            props: Object.fromEntries(Object.entries(rest).filter(([k]) => k !== 'object' && k !== 'kind')),
            elements: next,
            removeElements: before.map((e) => e.id).filter((id) => !kept.has(id)),
          };
        }
        const title = typeof i.props['name'] === 'string' ? i.props['name'] : i.id;
        return deps.pipeline.apply(
          ctx.tenantId,
          { title: `Save view ${title}`, source: ctx.actor.type === 'agent' ? 'ai' : 'user', ops: [{ op: 'upsertEntry', entry }] },
          ctx.actor,
          i.expectedVersion,
        );
      },
    }),
    defineCommand({
      name: 'views.remove',
      title: 'Delete a view',
      description:
        'Delete one of your views, or a workspace view this workspace made (needs manageViews). Module views can only be hidden.',
      requires: 'member',
      readOnly: false,
      surfaces: { ui: 'Object list > Views > Delete', ai: true },
      input: z.discriminatedUnion('visibility', [
        z.object({ visibility: z.literal('personal'), id: z.uuid() }),
        z.object({ visibility: z.literal('workspace'), id: viewIdSchema, expectedVersion: z.number().int().min(0) }),
      ]),
      handler: async (ctx, i) => {
        if (i.visibility === 'personal') {
          await deps.personal.remove(ctx.tenantId, person(ctx), i.id);
          return { removed: true };
        }
        if (!(await ctx.access.can('manageViews')))
          throw new DomainError('FORBIDDEN', 'Deleting workspace views needs the "manageViews" capability', { capability: 'manageViews' });
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const existing = r.components.find((c) => c.id === i.id && c.type === 'view');
        if (!existing) throw new DomainError('NOT_FOUND', 'No such view');
        const op =
          existing.definedBy === 'tenant'
            ? ({ op: 'removeEntry', id: i.id } as const)
            : ({ op: 'upsertEntry', entry: { op: 'patch', id: i.id, props: { hidden: true } } } as const);
        await deps.pipeline.apply(ctx.tenantId, { title: `Delete view ${i.id}`, source: 'user', ops: [op] }, ctx.actor, i.expectedVersion);
        return { removed: true };
      },
    }),
  ];
}

/**
 * Workspace layouts, the sidebar and screens: `layout`, `navigation` and `screen` metadata,
 * changed in edit mode. Like workspace views they need manageViews. A module's component is
 * patched element by element, so the workspace keeps its changes across module upgrades.
 */
export function layoutCommands(deps: { pipeline: MetadataPipeline }): AnyCommand[] {
  const props = z.record(z.string(), z.unknown());
  const kinds = [
    {
      name: 'layouts.save',
      type: 'layout',
      title: 'Save a record layout',
      id: /^layout:[a-zA-Z0-9._-]{3,160}$/,
      ui: 'Record > Edit layout > Save',
    },
    {
      name: 'navigation.save',
      type: 'navigation',
      title: 'Save the sidebar',
      id: /^navigation:workspace$/,
      ui: 'Sidebar > Edit navigation > Save',
    },
    {
      name: 'screens.save',
      type: 'screen',
      title: 'Save a screen',
      id: /^screen:[a-zA-Z0-9._-]{3,160}$/,
      ui: 'Screen > Edit screen > Save',
    },
    {
      name: 'reports.save',
      type: 'report',
      title: 'Save a report',
      id: /^report:[a-zA-Z0-9._-]{3,160}$/,
      ui: 'Report > Edit > Save report',
    },
  ] as const;
  const saves = kinds.map((k) =>
    defineCommand({
      name: k.name,
      title: k.title,
      description: `${k.title} for the whole workspace (needs manageViews). Every record, person and screen using it changes. A module's ${k.type} is kept as a workspace change on top of it.`,
      requires: 'member',
      readOnly: false,
      surfaces: { ui: k.ui, ai: true },
      input: z.object({ id: z.string().regex(k.id), props, expectedVersion: z.number().int().min(0) }),
      handler: async (ctx, i) => {
        if (!(await ctx.access.can('manageViews')))
          throw new DomainError('FORBIDDEN', `Changing the workspace's ${k.type} needs the "manageViews" capability`, {
            capability: 'manageViews',
          });
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const existing = r.components.find((c) => c.id === i.id);
        if (existing && existing.type !== k.type) throw new DomainError('VALIDATION_FAILED', `${i.id} is not a ${k.type}`);
        let entry: LayerEntry;
        if (!existing || existing.definedBy === 'tenant') {
          entry = { op: 'define', id: i.id, type: k.type, props: i.props };
        } else {
          const { elements, ...rest } = i.props;
          const next = Array.isArray(elements) ? (elements as Record<string, unknown>[]) : [];
          const before = Array.isArray(existing.props['elements']) ? (existing.props['elements'] as { id: string }[]) : [];
          const kept = new Set(next.map((e) => e['id']));
          entry = {
            op: 'patch',
            id: i.id,
            ...(Object.keys(rest).length > 0 ? { props: rest } : {}),
            elements: next,
            removeElements: before.map((e) => e.id).filter((id) => !kept.has(id)),
          };
        }
        const name = typeof i.props['name'] === 'string' ? i.props['name'] : i.id;
        return deps.pipeline.apply(
          ctx.tenantId,
          { title: `${k.title}: ${name}`, source: ctx.actor.type === 'agent' ? 'ai' : 'user', ops: [{ op: 'upsertEntry', entry }] },
          ctx.actor,
          i.expectedVersion,
        );
      },
    }),
  );
  return [
    ...saves,
    defineCommand({
      name: 'layouts.use',
      title: 'Choose the layout of an object',
      description:
        'Make an object use a record layout (needs manageViews), for example to let quotes share the invoice layout. Without a layout the page is generated from the fields.',
      requires: 'member',
      readOnly: false,
      surfaces: { ui: 'Record > Edit layout > Layout used', ai: true },
      input: z.object({
        object: objectKey,
        layout: z
          .string()
          .regex(/^layout:[a-zA-Z0-9._-]{3,160}$/)
          .nullable(),
        expectedVersion: z.number().int().min(0),
      }),
      handler: async (ctx, i) => {
        if (!(await ctx.access.can('manageViews')))
          throw new DomainError('FORBIDDEN', 'Choosing layouts needs the "manageViews" capability', { capability: 'manageViews' });
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const id = `object:${i.object}`;
        const existing = r.components.find((c) => c.id === id);
        if (!existing) throw new DomainError('NOT_FOUND', `No object ${i.object}`);
        const props = { ...existing.props };
        if (i.layout === null) delete props['layout'];
        else props['layout'] = i.layout;
        if (existing.definedBy !== 'tenant' && i.layout === null)
          throw new DomainError('VALIDATION_FAILED', `${i.object} comes from a module; choose another layout instead of none`);
        const entry: LayerEntry =
          existing.definedBy === 'tenant' ? { op: 'define', id, type: 'object', props } : { op: 'patch', id, props: { layout: i.layout } };
        return deps.pipeline.apply(
          ctx.tenantId,
          { title: `Layout of ${i.object}`, source: ctx.actor.type === 'agent' ? 'ai' : 'user', ops: [{ op: 'upsertEntry', entry }] },
          ctx.actor,
          i.expectedVersion,
        );
      },
    }),
  ];
}

/** AI settings and usage (implemented by @ew/platform/ai-gateway). */
export interface AiSettingsPort {
  settings(tenantId: string): Promise<AiSettings | undefined>;
  configure(tenantId: string, settings: AiSettings, actor: CommandContext['actor']): Promise<void>;
  clear(tenantId: string): Promise<void>;
  month(tenantId: string): Promise<unknown>;
  /** The kind of a connection, or undefined when it does not exist. */
  connectionKind(tenantId: string, key: string): Promise<string | undefined>;
  /** Whether calls can be made (settings exist, or a model is wired in directly). */
  configured(tenantId: string): Promise<boolean>;
}

/**
 * The workspace's AI provider, model and budget. The key lives in a connection, so choosing a
 * provider needs the same capability as managing connections.
 */
export function aiCommands(deps: { ai: AiSettingsPort }): AnyCommand[] {
  return [
    defineCommand({
      name: 'ai.status',
      title: 'Is AI available',
      description: 'Whether this workspace has AI set up, so assistants can be offered.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Builder > Build with AI', ai: true },
      input: z.object({}),
      handler: async (ctx) => ({ configured: await deps.ai.configured(ctx.tenantId) }),
    }),
    defineCommand({
      name: 'ai.settings',
      title: 'AI settings',
      description: 'The provider, model, connection and monthly token budget, and this month’s usage.',
      requires: 'manageConnections',
      readOnly: true,
      surfaces: { ui: 'Settings > AI', ai: true },
      input: z.object({}),
      handler: async (ctx) => ({ settings: (await deps.ai.settings(ctx.tenantId)) ?? null, usage: await deps.ai.month(ctx.tenantId) }),
    }),
    defineCommand({
      name: 'ai.configure',
      title: 'Set up AI',
      description: 'Choose the AI provider and model, the connection that holds the key, and an optional monthly token budget.',
      requires: 'manageConnections',
      readOnly: false,
      surfaces: { ui: 'Settings > AI', ai: true },
      input: z.object({ settings: aiSettingsSchema }),
      handler: async (ctx, i) => {
        const kind = await deps.ai.connectionKind(ctx.tenantId, i.settings.connection);
        if (kind === undefined)
          throw new DomainError('NOT_FOUND', `No connection "${i.settings.connection}". Add the provider as a web API connection first.`);
        if (kind !== 'http') throw new DomainError('VALIDATION_FAILED', `"${i.settings.connection}" is not a web API connection`);
        await deps.ai.configure(ctx.tenantId, i.settings, ctx.actor);
        return { settings: i.settings };
      },
    }),
    defineCommand({
      name: 'ai.clear',
      title: 'Turn AI off',
      description: 'Remove the AI settings; nothing in the workspace calls a model afterwards.',
      requires: 'manageConnections',
      readOnly: false,
      surfaces: { ui: 'Settings > AI', ai: true },
      input: z.object({}),
      handler: async (ctx) => {
        await deps.ai.clear(ctx.tenantId);
        return { cleared: true };
      },
    }),
  ];
}
