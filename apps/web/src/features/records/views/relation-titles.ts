import { keepPreviousData, useQueries } from '@tanstack/react-query';
import { useSession } from '../../../shared/workspace/session';
import { useWorkspace } from '../../../shared/workspace/workspace';
import type { FieldInfo } from '../../../shared/metadata/metadata';

/**
 * Names of the records that relation fields point at, so lists show names rather than ids. Only the
 * ids on screen are asked for, one request per linked object (never one per row), and the answer
 * from the last ids stays shown while new ones load.
 */
export function useRelationTitles(
  fields: readonly FieldInfo[],
  rows: readonly Readonly<Record<string, unknown>>[],
): (id: string) => string | undefined {
  const { id: ws } = useWorkspace();
  const { api } = useSession();
  const wanted = new Map<string, Set<string>>();
  for (const f of fields) {
    const target = f.props.type === 'relation' ? f.props.target : undefined;
    if (target === undefined) continue;
    const ids = wanted.get(target) ?? new Set<string>();
    for (const row of rows) {
      const v = row[f.props.key];
      if (typeof v === 'string' && v !== '') ids.add(v);
    }
    wanted.set(target, ids);
  }
  // At most 500 ids a request; a longer list is asked for in pieces.
  const asks = [...wanted].flatMap(([object, ids]) => {
    const sorted = [...ids].sort();
    const pieces: { object: string; ids: string[] }[] = [];
    for (let i = 0; i < sorted.length; i += 500) pieces.push({ object, ids: sorted.slice(i, i + 500) });
    return pieces;
  });
  const results = useQueries({
    queries: asks.map((a) => ({
      queryKey: [ws, 'records.titles', a],
      queryFn: () => api.command<{ titles: Record<string, string> }>(ws, 'records.titles', a),
      placeholderData: keepPreviousData,
    })),
  });
  const titles = new Map<string, string>();
  for (const r of results) for (const [id, t] of Object.entries(r.data?.titles ?? {})) titles.set(id, t);
  return (id: string) => titles.get(id);
}
