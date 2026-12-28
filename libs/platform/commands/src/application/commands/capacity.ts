import { z } from 'zod';
import type { CapacityBook, CapacityModel, ObjectModel, RecordRepository } from '@ew/platform/data';
import { capacityOf } from '@ew/platform/data';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand } from '../../domain/command';
import { isoDay, objectKey } from './schemas';

const moment = z.union([isoDay, z.iso.datetime({ offset: true })]);

/** How much is left of things that can run out (ADR 0049). */
export function capacityCommands(deps: {
  book: Pick<CapacityBook, 'free'>;
  repo: Pick<RecordRepository, 'list'>;
  models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
  timeZone: (tenantId: string) => Promise<string>;
}): AnyCommand[] {
  return [
    defineCommand({
      name: 'capacity.free',
      title: 'What is free',
      description:
        'For records that are taken for a period (rooms, tents, vehicles): how many of each there are, how many are taken at the busiest moment of the period, and how many are free throughout. `object` is the object that takes them, such as a booked item; `resources` are the ids of what is taken. `without` leaves out what one record takes itself (the booking the items are part of, or the taking record when it stands alone).',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Record page > lines, under what is asked for', ai: true },
      input: z.object({
        object: objectKey,
        resources: z.array(z.uuid()).min(1).max(200),
        from: moment.nullable(),
        to: moment.nullable(),
        without: z.uuid().optional(),
      }),
      handler: async (ctx, i) => {
        const models = await deps.models(ctx.tenantId);
        const c = takingObject(models, i.object);
        const resource = c.resource.model;
        const scope = await ctx.access.readScope(resource.object.key);
        const readable = await deps.repo.list({ tenantId: ctx.tenantId, actor: ctx.actor }, resource, {
          filter: [{ field: 'id', op: 'in', value: i.resources }],
          limit: i.resources.length,
          ...(scope.all ? {} : { restrict: { ...(scope.ownedBy !== undefined ? { ownedBy: scope.ownedBy } : {}), ids: scope.ids } }),
        });
        const side = c.parent ? 'parent' : 'holder';
        return deps.book.free(
          ctx.tenantId,
          c,
          readable.records.map((r) => r.id),
          { from: i.from, to: i.to },
          await deps.timeZone(ctx.tenantId),
          i.without !== undefined ? { side, ids: [i.without] } : undefined,
        );
      },
    }),
  ];
}

function takingObject(models: ReadonlyMap<string, ObjectModel>, object: string): CapacityModel {
  const m = models.get(object);
  if (!m) throw new DomainError('NOT_FOUND', `This workspace has no object "${object}"`);
  const c = capacityOf(models, m);
  if (!c) throw new DomainError('NOT_FOUND', `${m.object.labelPlural} do not take anything that can run out`);
  return c;
}
