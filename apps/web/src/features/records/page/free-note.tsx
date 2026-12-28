import { cn } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { useRead, useWorkspace } from '../../../shared/workspace/workspace';
import { freeQuestion, takesNow, type FreeThing } from './free';
import type { RecordJson } from '../../../shared/format/values';
import { useRecordRights } from './use-record';

/** Under a thing that can run out: how many are free in the record's period, and whether that is enough. */
export function useFreeNote(
  object: string,
  via: string,
  record: RecordJson,
  picked: readonly unknown[],
): (field: string, resource: unknown, wanted?: number) => ReactElement | undefined {
  const { meta } = useWorkspace();
  const rights = useRecordRights();
  const capacity = meta.object(object)?.props.capacity;
  const taken = takesNow(capacity, record.values);
  const question = freeQuestion(object, capacity, via, record, picked);
  const answer = useRead<readonly FreeThing[]>('capacity.free', question, {
    enabled: question !== undefined && (rights.update || taken),
    keepPrevious: true,
  });
  return (field, resource, wanted) => {
    const found = field === capacity?.resource ? answer.data?.find((r) => r.resource === resource) : undefined;
    if (!found) return undefined;
    const short = wanted !== undefined && wanted > found.free;
    // Once taken there is nothing to choose any more, so only what went wrong is worth saying.
    if (taken && !short) return undefined;
    const free = Math.max(0, found.free);
    return (
      <span className={cn('ew-figures block text-xs', short ? 'font-medium text-refused' : 'text-ink-muted')}>
        {short ? 'Only ' : ''}
        {free} of {found.limit} free
      </span>
    );
  };
}
