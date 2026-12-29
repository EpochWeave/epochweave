import { TextSkeleton, cn } from '@ew/ui/components';
import { Check, Circle } from 'lucide-react';
import type { ReactElement } from 'react';
import { useRead, useWorkspace } from '../../../shared/workspace/workspace';
import { movesInOrder, stagesOf, type FlowInfo } from '../../../shared/metadata/metadata';
import type { RecordJson } from '../../../shared/format/values';
import { formatMoment } from '../../../shared/format/dates';

interface HistoryEntry {
  readonly at: string;
  readonly actor: { type: string; id: string };
  readonly action: string;
  readonly before: Record<string, unknown> | null;
  readonly after: Record<string, unknown> | null;
}
export interface TransitionOption {
  readonly field: string;
  readonly event: string;
  readonly label?: string;
  readonly from: string;
  readonly to: string;
  readonly allowed: boolean;
  readonly reasons: readonly string[];
}

/** The moves out of a record's current stage, each with whether you may make it and why not. */
export function useTransitions(record: RecordJson): { readonly moves: readonly TransitionOption[]; readonly loading: boolean } {
  const { meta } = useWorkspace();
  const flows = meta.flows(record.object);
  const t = useRead<TransitionOption[]>(
    'records.transitions',
    { object: record.object, id: record.id, v: record.version },
    { enabled: flows.length > 0 },
  );
  const moves = t.data ?? [];
  return {
    moves: flows.flatMap((f) =>
      movesInOrder(
        f,
        moves.filter((m) => m.field === (f.props.field ?? 'status')),
      ),
    ),
    loading: t.isLoading,
  };
}

/** Who someone is, by the members list. */
export function useWho(): (a: { type: string; id: string }) => string {
  const members = useRead<{ user: { id: string; displayName: string } }[]>('members.list');
  return (a) =>
    a.type === 'user'
      ? (members.data?.find((m) => m.user.id === a.id)?.user.displayName ?? 'Someone')
      : a.type === 'agent'
        ? 'An agent'
        : a.type === 'module'
          ? `Module ${a.id}`
          : 'The system';
}

/**
 * A record's stages as a list in its field panel: the ones it passed (who moved it and when), the
 * one it is in, and under it what the next move still needs, ticked off as it happens.
 */
export function StageList({ record, flow }: { record: RecordJson; flow: FlowInfo }): ReactElement {
  const { meta, settings } = useWorkspace();
  const field = flow.props.field;
  const value = record.values[field];
  const current = typeof value === 'string' ? value : flow.props.initial;
  const states = stagesOf(flow, current);
  const history = useRead<HistoryEntry[]>('records.history', { object: record.object, id: record.id, v: record.version });
  const who = useWho();
  const options = useTransitions(record).moves.filter((o) => o.field === field);
  // When each stage was reached, and by whom (the last time).
  const reached = new Map<string, { at: string; by: string }>();
  for (const h of history.data ?? []) {
    const to = h.after?.[field];
    if (typeof to === 'string' && (h.action === 'create' || h.before?.[field] !== to)) reached.set(to, { at: h.at, by: who(h.actor) });
  }
  const at = states.findIndex((s) => s.key === current);
  const when = (iso: string): string => formatMoment(iso, settings.timeZone, 'day');
  // The checks of each move out of this stage: those not among the reasons it is blocked have passed.
  const guards = options
    .map((next) => {
      const t = flow.props.states[next.from]?.on?.[next.event];
      const model = t?.guard !== undefined ? meta.component(t.guard) : undefined;
      const raw: unknown = model?.props['elements'];
      const els = Array.isArray(raw) ? (raw as { kind: string; message?: string }[]) : [];
      const checks = els.filter((e) => e.kind === 'check' && typeof e.message === 'string').map((e) => e.message ?? '');
      const extra = next.reasons.filter((r) => !checks.includes(r));
      return {
        key: next.event,
        label: next.label ?? next.event,
        checks: [...checks.map((c) => ({ text: c, ok: !next.reasons.includes(c) })), ...extra.map((r) => ({ text: r, ok: false }))],
      };
    })
    .filter((g) => g.checks.length > 0);
  return (
    <ol aria-label={flow.props.name} className="flex flex-col px-2.5 pt-1">
      {states.map((s, i) => {
        // A stage it went around (cancelled before it was handed out) is not ticked.
        const done = i < at && (history.data === undefined || reached.has(s.key));
        const here = i === at;
        const r = reached.get(s.key);
        return (
          <li key={s.key} aria-current={here ? 'step' : undefined} className="grid grid-cols-[1.125rem_minmax(0,1fr)] gap-x-3">
            <span className="flex flex-col items-center">
              <span
                aria-hidden
                className={cn(
                  'grid size-[1.125rem] shrink-0 place-items-center rounded-full',
                  done && 'bg-ink text-paper',
                  here && 'border-[5px] bg-paper',
                  // Yellow is a stage under way; one with no way on is where the record rests.
                  here && (flow.props.states[s.key]?.type === 'final' ? 'border-ink' : 'border-dot-attention'),
                  !done && !here && 'border-[1.5px] border-rule-strong bg-paper',
                )}
              >
                {done ? <Check className="size-2.5" strokeWidth={3} /> : null}
              </span>
              {i < states.length - 1 ? <span aria-hidden className={cn('w-0.5 flex-1', done ? 'bg-ink' : 'bg-rule')} /> : null}
            </span>
            <div className={cn('min-w-0', i < states.length - 1 ? 'pb-3' : '')}>
              <p className={cn('leading-[1.125rem]', here ? 'font-semibold text-ink' : done ? 'font-medium text-ink' : 'text-ink-muted')}>
                {s.label}
                {here ? <span className="sr-only"> (current stage)</span> : null}
              </p>
              {r !== undefined && (done || here) ? (
                <p className="text-xs text-ink-muted">
                  {when(r.at)}, {r.by}
                </p>
              ) : null}
              {history.isLoading && (done || here) ? (
                <div className="text-xs">
                  <TextSkeleton className="w-28" />
                </div>
              ) : null}
              {here
                ? guards.map((guard) => (
                    <div
                      key={guard.key}
                      className="mt-2 flex flex-col gap-1 rounded-lg border border-dot-attention/40 bg-attention-soft px-2.5 py-2 text-xs"
                    >
                      <p className="font-semibold text-attention">To {guard.label.toLowerCase()}</p>
                      <ul className="flex flex-col gap-0.5">
                        {guard.checks.map((c) => (
                          <li key={c.text} className={cn('flex items-start gap-1.5', c.ok ? 'text-settled' : 'text-attention')}>
                            {c.ok ? (
                              <Check aria-hidden className="mt-0.5 size-3 shrink-0" strokeWidth={3} />
                            ) : (
                              <Circle aria-hidden className="mt-0.5 size-3 shrink-0" />
                            )}
                            <span>
                              {c.ok ? <span className="sr-only">Done: </span> : <span className="sr-only">Still needed: </span>}
                              <span className={c.ok ? 'line-through decoration-settled/60' : ''}>{c.text}</span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))
                : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
