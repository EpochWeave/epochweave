import { BoxSkeleton, Button, cn, times } from '@ew/ui/components';
import type { ReactElement } from 'react';
import { asText, type RecordJson } from '../../shared/format/values';
import { useRead, useWorkspace } from '../../shared/workspace/workspace';
import { useTransitions } from '../records';

/** The stage moves of a record a screen offers, as big buttons, the first in the colour of the controls. */
export function Moves({
  record,
  events,
  busy,
  wide = false,
  onMove,
}: {
  record: RecordJson;
  events: readonly string[];
  busy: boolean;
  /** One below the other, and only those that can be made now. */
  wide?: boolean;
  onMove: (m: { event: string; field: string; label?: string }) => void;
}): ReactElement {
  const { moves: all, loading } = useTransitions(record);
  const moves = all.filter((m) => (events.length === 0 || events.includes(m.event)) && (!wide || m.allowed));
  return (
    <div className={cn('grid gap-2.5', !wide && 'grid-cols-2')}>
      {loading ? times(Math.max(1, events.length)).map((n) => <BoxSkeleton key={n} className="h-[60px] rounded-xl" />) : null}
      {moves.map((m, i) => (
        <Button
          key={m.event}
          disabled={busy || !m.allowed}
          title={m.allowed ? undefined : m.reasons.join('; ')}
          className={cn(
            'h-[60px] rounded-xl px-3 text-[17px] leading-tight font-semibold whitespace-normal',
            i > 0 && 'border border-rule bg-paper text-ink hover:bg-sunken',
          )}
          onClick={() => {
            onMove(m);
          }}
        >
          {m.label ?? m.event}
        </Button>
      ))}
    </div>
  );
}

/** Names of the picked records (products), for the basket's lines. */
export function useItemTitles(target: string | undefined): (id: string) => string | undefined {
  const { meta } = useWorkspace();
  const list = useRead<{ readonly records: readonly RecordJson[] }>(
    'records.list',
    { object: target ?? '', limit: 500 },
    { enabled: target !== undefined },
  );
  const t = target !== undefined ? meta.titleField(target) : undefined;
  const map = new Map((list.data?.records ?? []).map((r) => [r.id, t ? asText(r.values[t.props.key]) : r.id]));
  return (id) => map.get(id);
}
