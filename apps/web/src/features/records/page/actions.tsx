import {
  BoxSkeleton,
  Button,
  ButtonGroup,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  cn,
  useToast,
} from '@ew/ui/components';
import type { LayoutElement } from '@ew/shared/contracts';
import { Flag, LayoutTemplate, MoreHorizontal, Play, Share2, Trash2 } from 'lucide-react';
import type { ReactElement } from 'react';
import { describeError } from '../../../shared/api/client';
import { shows } from '../../../shared/metadata/layout';
import { usePhone } from '../../../shared/ui/phone';
import { useWorkflowRun, type RunOutcome } from './workflow-run';
import { useWorkspace, useWrite } from '../../../shared/workspace/workspace';
import type { RecordJson } from '../../../shared/format/values';
import { DocumentButton } from './documents';
import { useTransitions, type TransitionOption } from './stage';

const OUTCOME: Readonly<Record<RunOutcome, string>> = {
  done: 'done',
  waiting: 'waiting for someone',
  working: 'still at work',
};

/**
 * A record's actions as one group of icon buttons: the next stage move first (amber when it is
 * possible), other moves, workflows to run, sharing, and the rest in a menu. A layout can name
 * its own actions; otherwise every move and manual workflow of the object is offered.
 */
export function RecordActions({
  record,
  actions,
  onChanged,
  onShare,
  onDelete,
  onEditLayout,
  canChange,
  size = 'default',
}: {
  record: RecordJson;
  actions: readonly LayoutElement[];
  onChanged: (r: RecordJson) => void;
  /** Left out when you may not share or delete this record. */
  onShare?: (() => void) | undefined;
  onDelete?: (() => void) | undefined;
  /** Whether you may change this record: without it, no moves or workflows are offered. */
  canChange: boolean;
  onEditLayout?: (() => void) | undefined;
  size?: 'default' | 'sm';
}): ReactElement {
  const { meta } = useWorkspace();
  const toast = useToast();
  const { moves, loading } = useTransitions(record);
  const move = useWrite<{ object: string; id: string; version: number; event: string; field: string }, RecordJson>('records.transition');
  const start = useWorkflowRun();
  const manual = meta
    .workflows()
    .filter((w) => w.props.enabled !== false && w.props.trigger.type === 'manual' && w.props.trigger.object === record.object);
  // Which moves and workflows show, each kind on its own: the layout's (in the record's stage), else
  // all of that kind. Naming a workflow does not hide the record's moves.
  const flow = meta.flows(record.object)[0];
  const state = flow ? record.values[flow.props.field] : undefined;
  const at = typeof state === 'string' ? { stage: state } : {};
  // A layout that lists any move (even a hidden one) decides which moves show; likewise workflows.
  const namedMoves = actions.filter((a) => a.action === 'transition');
  const namedRuns = actions.filter((a) => a.action === 'workflow');
  const allMoves =
    namedMoves.length > 0 ? namedMoves.filter((a) => shows(a, at)).flatMap((a) => moves.filter((m) => m.event === a.ref)) : moves;
  const allRuns =
    namedRuns.length > 0 ? namedRuns.filter((a) => shows(a, at)).flatMap((a) => manual.filter((w) => w.id === a.ref)) : manual;
  const shownMoves = canChange ? allMoves : [];
  const shownRuns = canChange ? allRuns : [];
  const label = meta.object(record.object)?.props.labelSingular.toLowerCase() ?? 'record';
  // The next step keeps its place while something is missing: another move in it, such as cancelling, would be taken for it.
  const [primary, ...others] = shownMoves;
  // A phone has room for the next move and the document; the rest goes in the menu.
  const phone = usePhone();
  const beside = phone ? [] : others.slice(0, 1);
  const inMenu = others.slice(beside.length);
  const runsBeside = phone ? [] : shownRuns;
  const runsInMenu = phone ? shownRuns : [];

  const doMove = (m: TransitionOption): void => {
    move.mutate(
      { object: record.object, id: record.id, version: record.version, event: m.event, field: m.field },
      {
        onSuccess: (r) => {
          onChanged(r);
          const flow = meta.flows(record.object).find((f) => f.props.field === m.field);
          const to = flow?.props.states[m.to]?.label ?? m.to;
          toast({ tone: 'settled', message: `Moved to ${to}` });
        },
        onError: (e) => {
          toast({ tone: 'refused', message: describeError(e) });
        },
      },
    );
  };
  const run = (id: string, name: string): void => {
    start.mutate(
      { workflow: id, recordId: record.id },
      {
        onSuccess: (outcome) => {
          toast({ tone: 'settled', message: `${name}: ${OUTCOME[outcome]}` });
        },
        onError: (e) => {
          toast({ tone: 'refused', message: `${name}: ${describeError(e)}` });
        },
      },
    );
  };
  const why = (m: TransitionOption): string => (m.allowed ? '' : m.reasons.join('; '));

  return (
    <ButtonGroup aria-label="Actions">
      {loading && canChange ? <BoxSkeleton className={cn('w-28 rounded-lg', size === 'sm' ? 'h-7' : 'h-8')} /> : null}
      {primary !== undefined ? (
        <Button
          size={size}
          onClick={() => {
            doMove(primary);
          }}
          disabled={!primary.allowed || move.isPending}
          title={why(primary)}
          className="border-brand bg-brand px-3 font-semibold text-brand-ink hover:bg-brand/90 disabled:opacity-60"
        >
          <Flag aria-hidden />
          {primary.label ?? primary.event}
        </Button>
      ) : null}
      {beside.map((m) => (
        <Button
          key={m.event}
          size={size}
          variant="outline"
          className="px-3 font-medium"
          disabled={!m.allowed || move.isPending}
          title={why(m)}
          onClick={() => {
            doMove(m);
          }}
        >
          <Flag aria-hidden />
          {m.label ?? m.event}
        </Button>
      ))}
      {runsBeside.length === 1 && runsBeside[0] !== undefined ? (
        <Button
          size={size}
          variant="outline"
          disabled={start.isPending}
          onClick={() => {
            const w = runsBeside[0];
            if (w) run(w.id, w.props.name);
          }}
        >
          <Play aria-hidden />
          {runsBeside[0].props.name}
        </Button>
      ) : runsBeside.length > 1 ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button size={size} variant="outline" disabled={start.isPending}>
              <Play aria-hidden />
              Run workflow
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {runsBeside.map((w) => (
              <DropdownMenuItem
                key={w.id}
                onSelect={() => {
                  run(w.id, w.props.name);
                }}
              >
                {w.props.name}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
      <DocumentButton record={record} size={size} />
      {onShare !== undefined && !phone ? (
        <Button size={size} variant="outline" className="px-3 font-medium" onClick={onShare}>
          <Share2 aria-hidden />
          Share
        </Button>
      ) : null}
      {inMenu.length > 0 ||
      runsInMenu.length > 0 ||
      (phone && onShare !== undefined) ||
      onEditLayout !== undefined ||
      onDelete !== undefined ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              size={size === 'sm' ? 'icon-sm' : 'icon'}
              variant="outline"
              aria-label="More actions"
              className="w-[34px] text-ink-muted"
            >
              <MoreHorizontal aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-60">
            {inMenu.length > 0 ? (
              <>
                <DropdownMenuLabel>Move to</DropdownMenuLabel>
                {inMenu.map((m) => (
                  <DropdownMenuItem
                    key={m.event}
                    disabled={!m.allowed}
                    onSelect={() => {
                      doMove(m);
                    }}
                  >
                    {m.label ?? m.event}
                    {!m.allowed ? <span className="ml-auto truncate pl-2 text-xs text-muted-foreground">{m.reasons[0]}</span> : null}
                  </DropdownMenuItem>
                ))}
                <DropdownMenuSeparator />
              </>
            ) : null}
            {runsInMenu.map((w) => (
              <DropdownMenuItem
                key={w.id}
                disabled={start.isPending}
                onSelect={() => {
                  run(w.id, w.props.name);
                }}
              >
                <Play aria-hidden />
                {w.props.name}
              </DropdownMenuItem>
            ))}
            {phone && onShare !== undefined ? (
              <DropdownMenuItem onSelect={onShare}>
                <Share2 aria-hidden />
                Share
              </DropdownMenuItem>
            ) : null}
            {onEditLayout !== undefined ? (
              <DropdownMenuItem onSelect={onEditLayout}>
                <LayoutTemplate aria-hidden />
                Edit layout
              </DropdownMenuItem>
            ) : null}
            {onDelete !== undefined ? (
              <DropdownMenuItem variant="destructive" onSelect={onDelete}>
                <Trash2 aria-hidden />
                Delete {label}
              </DropdownMenuItem>
            ) : null}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null}
    </ButtonGroup>
  );
}
