import { z } from 'zod';
import { changeSetInputSchema } from '@ew/shared/contracts';
import type { ChangePipeline } from '@ew/platform/change-pipeline';
import type { ObjectModel, RecordRepository } from '@ew/platform/data';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../domain/command';

const objectKey = z.string().regex(/^[a-z][a-z0-9]{0,19}\.[a-z][a-zA-Z0-9]{0,39}$/);
const values = z.record(z.string(), z.unknown());
const filter = z.object({
  field: z.string(),
  op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'in', 'isNull']),
  value: z.unknown().optional(),
});

/** Record commands work on any metadata-defined object of the workspace. */
export type RecordStore = Pick<RecordRepository, 'create' | 'update' | 'delete' | 'get' | 'list' | 'history'>;
export type MetadataPipeline = Pick<ChangePipeline, 'check' | 'apply' | 'history' | 'rollback'>;

export function recordCommands(deps: {
  repo: RecordStore;
  models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
}): AnyCommand[] {
  const model = async (ctx: CommandContext, object: string): Promise<ObjectModel> => {
    const m = (await deps.models(ctx.tenantId)).get(object);
    if (!m) throw new DomainError('NOT_FOUND', `This workspace has no object "${object}"`);
    return m;
  };
  const rc = (ctx: CommandContext): { tenantId: string; actor: CommandContext['actor'] } => ({ tenantId: ctx.tenantId, actor: ctx.actor });
  return [
    defineCommand({
      name: 'records.create',
      title: 'Create a record',
      description: 'Create a record of an object with field values.',
      permission: 'write',
      readOnly: false,
      surfaces: { ui: 'Object list > New', ai: true },
      input: z.object({ object: objectKey, values }),
      handler: async (ctx, i) => deps.repo.create(rc(ctx), await model(ctx, i.object), i.values),
    }),
    defineCommand({
      name: 'records.update',
      title: 'Update a record',
      description: 'Change field values of a record; give the version you read.',
      permission: 'write',
      readOnly: false,
      surfaces: { ui: 'Record > Edit', ai: true },
      input: z.object({ object: objectKey, id: z.uuid(), version: z.number().int().min(1), values }),
      handler: async (ctx, i) => deps.repo.update(rc(ctx), await model(ctx, i.object), i.id, i.version, i.values),
    }),
    defineCommand({
      name: 'records.delete',
      title: 'Delete a record',
      description: 'Delete a record (kept in history); give the version you read.',
      permission: 'write',
      readOnly: false,
      surfaces: { ui: 'Record > Delete', ai: true },
      input: z.object({ object: objectKey, id: z.uuid(), version: z.number().int().min(1) }),
      handler: async (ctx, i) => {
        await deps.repo.delete(rc(ctx), await model(ctx, i.object), i.id, i.version);
        return { deleted: true };
      },
    }),
    defineCommand({
      name: 'records.get',
      title: 'Open a record',
      description: 'Read one record by id.',
      permission: 'read',
      readOnly: true,
      surfaces: { ui: 'Record page', ai: true },
      input: z.object({ object: objectKey, id: z.uuid() }),
      handler: async (ctx, i) => {
        const r = await deps.repo.get(rc(ctx), await model(ctx, i.object), i.id);
        if (!r) throw new DomainError('NOT_FOUND', `Record ${i.id} does not exist`);
        return r;
      },
    }),
    defineCommand({
      name: 'records.list',
      title: 'List records',
      description: 'List records of an object with filters, sorting and pages.',
      permission: 'read',
      readOnly: true,
      surfaces: { ui: 'Object list', ai: true },
      input: z.object({
        object: objectKey,
        filter: z.array(filter).max(20).optional(),
        sort: z
          .array(z.object({ field: z.string(), direction: z.enum(['asc', 'desc']) }))
          .max(5)
          .optional(),
        limit: z.number().int().min(1).max(500).optional(),
        after: z.string().max(100).optional(),
      }),
      handler: async (ctx, i) => {
        const { object, ...q } = i;
        return deps.repo.list(rc(ctx), await model(ctx, object), q);
      },
    }),
    defineCommand({
      name: 'records.history',
      title: 'Record history',
      description: 'Who changed a record, when, and what changed.',
      permission: 'read',
      readOnly: true,
      surfaces: { ui: 'Record > History', ai: true },
      input: z.object({ object: objectKey, id: z.uuid() }),
      handler: async (ctx, i) => deps.repo.history(rc(ctx), await model(ctx, i.object), i.id),
    }),
  ];
}

/** Metadata commands: every customization, by a person or the AI, goes through the change pipeline. */
export function metadataCommands(deps: { pipeline: MetadataPipeline }): AnyCommand[] {
  return [
    defineCommand({
      name: 'metadata.check',
      title: 'Check a change',
      description: 'Check a change set against the whole workspace without applying it.',
      permission: 'manageMetadata',
      readOnly: true,
      surfaces: { ui: 'Builder > Review changes', ai: true },
      input: z.object({ changeSet: changeSetInputSchema }),
      handler: (ctx, i) => deps.pipeline.check(ctx.tenantId, i.changeSet),
    }),
    defineCommand({
      name: 'metadata.apply',
      title: 'Apply a change',
      description: 'Apply a checked change set as the next metadata version.',
      permission: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Builder > Apply', ai: true },
      input: z.object({ changeSet: changeSetInputSchema, expectedVersion: z.number().int().min(0) }),
      handler: (ctx, i) => deps.pipeline.apply(ctx.tenantId, i.changeSet, ctx.actor, i.expectedVersion),
    }),
    defineCommand({
      name: 'metadata.history',
      title: 'Change history',
      description: 'Every applied metadata version with who made it.',
      permission: 'read',
      readOnly: true,
      surfaces: { ui: 'Builder > History', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.pipeline.history(ctx.tenantId),
    }),
    defineCommand({
      name: 'metadata.rollback',
      title: 'Roll back',
      description: 'Restore an earlier metadata version as a new, fully checked version.',
      permission: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Builder > History > Restore', ai: true },
      input: z.object({ toVersion: z.number().int().min(1), expectedVersion: z.number().int().min(1) }),
      handler: (ctx, i) => deps.pipeline.rollback(ctx.tenantId, i.toVersion, ctx.actor, i.expectedVersion),
    }),
  ];
}
