import type { ReactElement } from 'react';
import { cn } from '../domain/cn';
import { Button } from './button';

export interface ThreadState {
  readonly key: string;
  readonly label: string;
  readonly final?: boolean;
}

export interface ThreadMove {
  readonly event: string;
  readonly label?: string | undefined;
  readonly to: string;
  readonly allowed: boolean;
  /** Why not, when not allowed. */
  readonly reasons: readonly string[];
}

export interface StatusThreadProps {
  /** The flow's states in their usual order (first: where records start). */
  readonly states: readonly ThreadState[];
  readonly current: string | null;
  readonly moves: readonly ThreadMove[];
  readonly onMove: (event: string) => void;
  readonly busy?: boolean;
  readonly label?: string;
}

/**
 * A record's status flow as a thread: each state a knot, the current one tied (filled), the states
 * it can move to next marked. Moves are buttons; one that is not allowed says why in words.
 */
export function StatusThread({ states, current, moves, onMove, busy, label = 'Status' }: StatusThreadProps): ReactElement {
  const next = new Set(moves.map((m) => m.to));
  const labelOf = (key: string): string => states.find((s) => s.key === key)?.label ?? key;
  return (
    <section aria-label={label} className="flex flex-col gap-3">
      <ol className="relative flex flex-wrap items-center gap-x-1 gap-y-2">
        {states.map((s, i) => {
          const isCurrent = s.key === current;
          return (
            <li key={s.key} aria-current={isCurrent ? 'step' : undefined} className="flex items-center gap-1">
              {i > 0 ? <span aria-hidden className={cn('h-0.5 w-5', next.has(s.key) ? 'bg-thread' : 'bg-rule-strong')} /> : null}
              <span
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-sm transition-colors duration-[220ms]',
                  isCurrent
                    ? 'border-thread bg-thread font-medium text-thread-ink'
                    : next.has(s.key)
                      ? 'border-dashed border-thread text-thread'
                      : 'border-rule-strong text-ink-muted',
                )}
              >
                <span
                  aria-hidden
                  className={cn('size-2 rounded-full', isCurrent ? 'bg-thread-ink' : next.has(s.key) ? 'bg-thread' : 'bg-rule-strong')}
                />
                {s.label}
                {isCurrent ? <span className="sr-only">(current)</span> : null}
              </span>
            </li>
          );
        })}
      </ol>
      {moves.length > 0 ? (
        <ul className="flex flex-col gap-2">
          {moves.map((m) => (
            <li key={m.event} className="flex flex-col gap-1">
              <div>
                <Button
                  tone={m.allowed ? 'primary' : 'secondary'}
                  size="sm"
                  disabled={!m.allowed || busy === true}
                  onClick={() => {
                    onMove(m.event);
                  }}
                >
                  {m.label ?? `Move to ${labelOf(m.to)}`}
                </Button>
              </div>
              {!m.allowed && m.reasons.length > 0 ? (
                <ul className="text-sm text-ink-muted">
                  {m.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-ink-muted">
          {current !== null && states.find((s) => s.key === current)?.final
            ? 'This is a final status.'
            : 'No moves are possible from here.'}
        </p>
      )}
    </section>
  );
}
