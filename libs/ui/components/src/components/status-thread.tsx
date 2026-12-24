import type { ReactElement } from 'react';
import { cn } from 'cn';
import { Button } from '../shadcn/button';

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
 * A record's status flow drawn as a thread: each state a knot on one vertical line, the current
 * one tied (filled), the ones it can move to next open in the accent colour with their moves
 * beside them. A move that is not allowed says why in words.
 */
export function StatusThread({ states, current, moves, onMove, busy, label = 'Status' }: StatusThreadProps): ReactElement {
  const known = new Set(states.map((s) => s.key));
  const stray = moves.filter((m) => !known.has(m.to));
  const isFinal = current !== null && states.find((s) => s.key === current)?.final === true;
  const moveButton = (m: ThreadMove, targetLabel: string): ReactElement => (
    <div key={m.event} className="flex flex-col gap-0.5">
      <div>
        <Button
          variant={m.allowed ? 'default' : 'outline'}
          size="sm"
          disabled={!m.allowed || busy === true}
          onClick={() => {
            onMove(m.event);
          }}
        >
          {m.label ?? `Move to ${targetLabel}`}
        </Button>
      </div>
      {!m.allowed && m.reasons.length > 0 ? (
        <ul className="text-sm text-muted-foreground">
          {m.reasons.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
  return (
    <section aria-label={label} className="flex flex-col gap-3">
      <ol className="flex flex-col">
        {states.map((s, i) => {
          const isCurrent = s.key === current;
          const here = moves.filter((m) => m.to === s.key);
          const reachable = here.length > 0;
          const last = i === states.length - 1;
          return (
            <li key={s.key} aria-current={isCurrent ? 'step' : undefined} className="relative flex gap-3 pb-4 last:pb-0">
              {/* The thread: a line from this knot down to the next. */}
              {!last ? <span aria-hidden className="absolute bottom-0 left-[6px] top-4 w-0.5 bg-rule-strong" /> : null}
              <span
                aria-hidden
                className={cn(
                  'relative z-10 mt-1 size-3.5 shrink-0 rounded-full border-2 transition-colors duration-[220ms]',
                  isCurrent
                    ? 'border-thread bg-thread ring-4 ring-thread-soft'
                    : reachable
                      ? 'border-thread bg-surface'
                      : 'border-rule-strong bg-surface',
                  s.final === true && !isCurrent && 'rounded-[3px]',
                )}
              />
              <div className="flex min-w-0 flex-col gap-1.5">
                <span className={cn('leading-6', isCurrent ? 'font-medium text-ink' : reachable ? 'text-thread' : 'text-muted-foreground')}>
                  {s.label}
                  {isCurrent ? <span className="sr-only"> (current)</span> : null}
                  {s.final === true ? <span className="text-sm text-ink-faint"> · final</span> : null}
                </span>
                {here.map((m) => moveButton(m, s.label))}
              </div>
            </li>
          );
        })}
      </ol>
      {stray.map((m) => moveButton(m, m.to))}
      {moves.length === 0 ? (
        <p className="text-sm text-muted-foreground">{isFinal ? 'This is a final status.' : 'No moves are possible from here.'}</p>
      ) : null}
    </section>
  );
}
