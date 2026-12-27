import { Button, cn, useToast } from '@ew/ui/components';
import { Check } from 'lucide-react';
import type { ReactElement } from 'react';
import { describeError } from '../api/client';
import { useRead, useWrite } from '../app/workspace';
import { stagesOf, type FlowInfo } from '../domain/metadata';
import { asText, type RecordJson } from '../domain/values';

interface TransitionOption {
  readonly field: string;
  readonly event: string;
  readonly label?: string;
  readonly to: string;
  readonly allowed: boolean;
  readonly reasons: readonly string[];
}

/**
 * A record's place in a status flow, drawn as a path across the page: stages already passed are
 * ticked, the current one is marked, and the moves the person may make sit beside it. A move that
 * is not allowed says why.
 */
export function StagePath({ flow, record, compact }: { flow: FlowInfo; record: RecordJson; compact?: boolean }): ReactElement {
  const options = useRead<TransitionOption[]>('records.transitions', { object: record.object, id: record.id });
  const move = useWrite<{ object: string; id: string; version: number; event: string; field: string }, RecordJson>('records.transition');
  const toast = useToast();
  const field = flow.props.field ?? 'status';
  const current = record.values[field];
  const states = stagesOf(flow, current);
  const at = states.findIndex((s) => s.key === current);
  const moves = (options.data ?? []).filter((m) => m.field === field);
  const blocked = moves.filter((m) => !m.allowed).flatMap((m) => m.reasons.map((r) => ({ move: m.label ?? m.event, reason: r })));
  return (
    <section aria-label={flow.props.name} className="flex flex-col gap-2">
      <div className={cn('flex flex-wrap items-center gap-3', compact === true && 'flex-col items-stretch')}>
        <ol className="flex min-w-0 flex-1 overflow-hidden rounded-lg border border-rule bg-surface">
          {states.map((s, i) => {
            const done = at >= 0 && i < at;
            const here = i === at;
            return (
              <li
                key={s.key}
                aria-current={here ? 'step' : undefined}
                className={cn(
                  'flex min-w-0 flex-1 items-center justify-center gap-1.5 border-r border-rule px-3 py-2 text-sm last:border-r-0',
                  here && 'bg-thread font-medium text-thread-ink',
                  done && 'bg-thread-soft text-thread',
                  !here && !done && 'text-ink-muted',
                )}
              >
                {done ? <Check aria-hidden className="size-3.5 shrink-0" strokeWidth={2.25} /> : null}
                <span className="truncate">{s.label}</span>
              </li>
            );
          })}
        </ol>
        {moves.some((m) => m.allowed) ? (
          <div className="flex flex-wrap gap-2">
            {moves
              .filter((m) => m.allowed)
              .map((m) => (
                <Button
                  key={m.event}
                  variant={m === moves.find((x) => x.allowed) ? 'default' : 'outline'}
                  disabled={move.isPending}
                  onClick={() => {
                    move.mutate(
                      { object: record.object, id: record.id, version: record.version, event: m.event, field },
                      {
                        onSuccess: (r) => {
                          const to = states.find((s) => s.key === r.values[field])?.label ?? asText(r.values[field]);
                          toast({ tone: 'settled', message: `Moved to ${to}` });
                        },
                        onError: (e) => {
                          toast({ tone: 'refused', message: describeError(e) });
                        },
                      },
                    );
                  }}
                >
                  {m.label ?? m.event}
                </Button>
              ))}
          </div>
        ) : null}
      </div>
      {blocked.length > 0 ? (
        <ul className="flex flex-col gap-0.5 text-sm text-ink-muted">
          {blocked.map((b) => (
            <li key={`${b.move}:${b.reason}`}>
              <span className="text-ink">{b.move}</span> waits: <span>{b.reason}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
