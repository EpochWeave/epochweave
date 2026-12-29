import { BoxSkeleton, Loading, StatusBadge, times, useToast } from '@ew/ui/components';
import type { ScreenElement } from '@ew/shared/contracts';
import { CircleCheck } from 'lucide-react';
import type { ReactElement } from 'react';
import { describeError } from '../../shared/api/client';
import { asText, displayValue, type RecordJson } from '../../shared/format/values';
import type { FieldInfo } from '../../shared/metadata/metadata';
import { recordTitle } from '../../shared/metadata/record-title';
import { ErrorNote } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { useWho } from '../records';
import { Moves, useItemTitles } from './parts';

/** How often the queue looks for what others sent. */
const EVERY = 5_000;
/** The records shown at once; the rest are counted. */
const SHOWN = 40;

interface Page {
  readonly records: readonly RecordJson[];
}

/** "Just now", "12 min", "1 h 05 min". */
export function waited(since: string, now: number): string {
  const minutes = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${String(minutes)} min`;
  return `${String(Math.floor(minutes / 60))} h ${String(minutes % 60).padStart(2, '0')} min`;
}

/**
 * Records waiting for someone's work, first come first served: each with its lines and the moves that
 * send it on. It looks again every few seconds, so what others send appears by itself.
 */
export function Queue({ element }: { element: ScreenElement }): ReactElement {
  const { meta } = useWorkspace();
  const flow = meta.flows(element.object)[0];
  const lines = element.lines;
  const waiting = useRead<Page & { readonly nextCursor?: string }>(
    'records.list',
    {
      object: element.object,
      filter: [{ field: flow?.props.field ?? 'status', op: 'in', value: element.stages ?? [] }],
      ...(element.first !== undefined ? { sort: [{ field: element.first, direction: 'asc' }] } : {}),
      limit: 500,
    },
    { every: EVERY },
  );
  const all = waiting.data?.records ?? [];
  const inOrder = element.first !== undefined ? all : [...all].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const cards = inOrder.slice(0, SHOWN);
  const kids = useRead<Page>(
    'records.list',
    { object: lines?.object ?? '', filter: [{ field: lines?.via ?? '', op: 'in', value: cards.map((c) => c.id) }], limit: 500 },
    { enabled: lines !== undefined && cards.length > 0, keepPrevious: true },
  );
  const label = element.label ?? meta.object(element.object)?.props.labelPlural ?? '';
  return (
    <section aria-label={label} className="flex min-w-0 flex-[1_1_100%] flex-col gap-3">
      <h2 className="flex items-baseline gap-2.5 text-xl font-semibold text-ink">
        {label}
        <span className="ew-figures text-base font-normal text-ink-muted">{waiting.data ? all.length : ''}</span>
      </h2>
      {waiting.error ? <ErrorNote error={waiting.error} /> : null}
      {waiting.isLoading ? (
        <Loading className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {times(4).map((n) => (
            <BoxSkeleton key={n} className="h-64 rounded-2xl opacity-60" />
          ))}
        </Loading>
      ) : cards.length === 0 && !waiting.error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 py-20 text-center text-ink-muted">
          <CircleCheck aria-hidden className="size-9 text-ink-faint" />
          <p>Nothing is waiting. What is sent here appears by itself.</p>
        </div>
      ) : (
        <ol className="grid items-start gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {cards.map((r) => (
            <Card
              key={r.id}
              element={element}
              record={r}
              lines={(kids.data?.records ?? []).filter((l) => lines !== undefined && l.values[lines.via] === r.id)}
              now={waiting.dataUpdatedAt}
            />
          ))}
        </ol>
      )}
      {all.length > SHOWN ? <p className="text-ink-muted">{all.length - SHOWN} more are waiting behind these.</p> : null}
    </section>
  );
}

function Card({
  element,
  record,
  lines,
  now,
}: {
  element: ScreenElement;
  record: RecordJson;
  lines: readonly RecordJson[];
  now: number;
}): ReactElement {
  const { meta, settings } = useWorkspace();
  const toast = useToast();
  const who = useWho();
  const move = useWrite<{ object: string; id: string; version: number; event: string; field: string }, RecordJson>('records.transition');
  const spec = element.lines;
  const titles = useItemTitles(spec ? meta.field(spec.object, spec.item)?.props.target : undefined);
  const flow = meta.flows(record.object)[0];
  const state = flow?.props.states[asText(record.values[flow.props.field])];
  const shown = [...lines]
    .filter((l) => spec?.only === undefined || l.values[spec.only] === true)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const fields = (element.fields ?? []).flatMap((k) => {
    const f = meta.field(record.object, k);
    const v = record.values[k];
    return f && v !== null && v !== undefined && v !== '' ? [{ f, v }] : [];
  });
  // What was typed for whoever does the work stands out; what was chosen says itself without a label.
  const typed = (f: FieldInfo): boolean => f.props.type === 'text' || f.props.type === 'longText';
  const written = fields.filter(({ f }) => typed(f));
  const chosen = fields.filter(({ f }) => !typed(f));
  const text = (f: FieldInfo, v: unknown): string => displayValue(f.props, v, { timeZone: settings.timeZone });
  return (
    <li aria-label={recordTitle(meta, record)} className="flex flex-col gap-3 rounded-2xl border border-rule bg-paper p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold text-ink">{recordTitle(meta, record)}</p>
          <p className="truncate text-sm text-ink-muted">{who(record.createdBy)}</p>
        </div>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <StatusBadge tone={(element.stages ?? []).length > 1 && flow ? tone(element, record, flow.props.field) : 'neutral'}>
            {state?.label ?? ''}
          </StatusBadge>
          <span className="ew-figures text-sm text-ink-muted">{waited(record.createdAt, now)}</span>
        </span>
      </div>
      {chosen.length > 0 ? (
        <p className="flex flex-wrap gap-x-2 text-[17px] font-semibold text-ink">
          {chosen.map(({ f, v }) => (
            <span key={f.props.key} title={f.props.label}>
              {f.props.type === 'relation' ? <Linked object={f.props.target} id={asText(v)} /> : text(f, v)}
            </span>
          ))}
        </p>
      ) : null}
      {written.map(({ f, v }) => (
        <p
          key={f.props.key}
          title={f.props.label}
          className="rounded-lg bg-attention-soft px-3 py-2 text-attention [overflow-wrap:anywhere]"
        >
          {text(f, v)}
        </p>
      ))}
      {spec ? (
        <ul className="flex flex-col gap-1.5 border-y border-hairline py-3 text-[17px]">
          {shown.map((l) => (
            <li key={l.id} className="flex gap-2.5 text-ink">
              {spec.quantity !== undefined ? (
                <span className="ew-figures min-w-7 font-semibold">{asText(l.values[spec.quantity])} ×</span>
              ) : null}
              <span className="min-w-0 [overflow-wrap:anywhere]">{titles(asText(l.values[spec.item])) ?? '…'}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <Moves
        record={record}
        events={element.events ?? []}
        busy={move.isPending}
        wide
        onMove={(m) => {
          move.mutate(
            { object: record.object, id: record.id, version: record.version, event: m.event, field: m.field },
            {
              onError: (e) => {
                toast({ tone: 'refused', message: describeError(e) });
              },
            },
          );
        }}
      />
    </li>
  );
}

/** What nobody has started on asks for attention; the rest is under way. */
const tone = (element: ScreenElement, record: RecordJson, field: string): 'attention' | 'neutral' =>
  record.values[field] === element.stages?.[0] ? 'attention' : 'neutral';

/** The name of a linked record. */
function Linked({ object, id }: { object: string | undefined; id: string }): ReactElement {
  return <>{useItemTitles(object)(id) ?? '…'}</>;
}
