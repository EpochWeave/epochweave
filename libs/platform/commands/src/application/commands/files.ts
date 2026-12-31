import { z } from 'zod';
import type { FieldProps } from '@ew/shared/contracts';
import type { ObjectModel, RecordJson, RecordRepository } from '@ew/platform/data';
import { isFileField, type FileService } from '@ew/platform/files';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';
import { seenModel } from '../seen';
import { objectKey } from './schemas';

/** Records one request may ask links for: a page of a list. */
const MAX_RECORDS = 100;

const fieldKey = z.string().max(64);

/** Uploading and opening the files of records (ADR 0046). What someone may do follows the record. */
export function fileCommands(deps: {
  files: Pick<FileService, 'start' | 'finish' | 'links'>;
  repo: Pick<RecordRepository, 'get' | 'titles'>;
  models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
}): AnyCommand[] {
  const model = async (ctx: CommandContext, object: string): Promise<ObjectModel> => {
    const m = (await deps.models(ctx.tenantId)).get(object);
    if (!m) throw new DomainError('NOT_FOUND', `This workspace has no object "${object}"`);
    return seenModel(ctx, m);
  };
  const fileField = (m: ObjectModel, key: string): FieldProps => {
    const f = m.fields.find((x) => x.key === key);
    if (!f || !isFileField(f))
      throw new DomainError('VALIDATION_FAILED', `${m.object.labelSingular} has no file field "${key}"`, { field: key });
    return f;
  };
  const rc = (ctx: CommandContext): { tenantId: string; actor: CommandContext['actor'] } => ({ tenantId: ctx.tenantId, actor: ctx.actor });
  return [
    defineCommand({
      name: 'files.start',
      title: 'Start an upload',
      description:
        'Announce a file for a file or picture field and get the link its bytes are sent to (PUT, within 15 minutes). Then finish it, and save the record with its id.',
      requires: 'member',
      readOnly: false,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Record form > file field > Add', ai: true },
      input: z.object({
        object: objectKey,
        field: fieldKey,
        /** The record it is for; left out for a new one. */
        record: z.uuid().optional(),
        name: z.string().min(1).max(500),
        size: z.number().int().min(1),
      }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        const field = fileField(m, i.field);
        if (i.record === undefined) await ctx.access.assertCanCreate(i.object);
        else {
          const record: RecordJson | undefined = await deps.repo.get(rc(ctx), m, i.record);
          if (!record) throw new DomainError('NOT_FOUND', `No ${i.object} record ${i.record}`);
          await ctx.access.assertRecord(i.object, record, 'update');
        }
        return deps.files.start(rc(ctx), field, { name: i.name, size: i.size });
      },
    }),
    defineCommand({
      name: 'files.finish',
      title: 'Finish an upload',
      description: 'Check a file that was sent, from its content, so it can be saved in a record. Only the person who started it.',
      requires: 'member',
      readOnly: false,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Record form > file field > Add', ai: true },
      input: z.object({ object: objectKey, field: fieldKey, id: z.uuid() }),
      handler: async (ctx, i) => deps.files.finish(rc(ctx), fileField(await model(ctx, i.object), i.field), i.id),
    }),
    defineCommand({
      name: 'files.links',
      title: 'Open files',
      description:
        'Links to the files of the given records, by file id, for records you may read. Each works for at least five minutes. Pictures also have one to show and one to a small preview.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Record page and lists > files and pictures', ai: true },
      input: z.object({ object: objectKey, records: z.array(z.uuid()).max(MAX_RECORDS) }),
      handler: async (ctx, i) => {
        const m = await model(ctx, i.object);
        if (!m.fields.some(isFileField)) return { files: {} };
        const scope = await ctx.access.readScope(i.object);
        const restrict = scope.all ? undefined : { ...(scope.ownedBy !== undefined ? { ownedBy: scope.ownedBy } : {}), ids: scope.ids };
        const readable = Object.keys(await deps.repo.titles(rc(ctx), m, i.records, restrict));
        const fields = m.fields.filter(isFileField).map((f) => f.key);
        return { files: await deps.files.links(ctx.tenantId, i.object, readable, fields) };
      },
    }),
  ];
}
