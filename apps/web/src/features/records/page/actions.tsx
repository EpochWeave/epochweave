import {
  ActionGroup,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  useToast,
} from '@ew/ui/components';
import type { LayoutElement } from '@ew/shared/contracts';
import { LayoutTemplate, Play, Share2, Trash2 } from 'lucide-react';
import type { ReactElement } from 'react';
import { describeError } from '../../../shared/api/client';
import { shows } from '../../../shared/metadata/layout';
import { ActionsShape } from '../../../shared/ui/page';
import { usePhone } from '../../../shared/ui/phone';
import { useWorkflowRun, type RunOutcome } from './workflow-run';
import type { RecordEditor } from './use-record';
import { useWorkspace, useWrite } from '../../../shared/workspace/workspace';
import type { RecordJson } from '../../../shared/format/values';
import { useDocumentActions } from './documents';
import { useTransitions, type TransitionOption } from './stage';

const OUTCOME: Readonly<Record<RunOutcome, string>> = {
  done: 'done',
  waiting: 'waiting for someone',
  working: 'still at work',
};

/**
 * A record's actions as one group: the next stage move first, other moves, workflows to run, documents and
 * sharing, and the rest in a menu. A layout can name its own actions; otherwise every move and manual
 * workflow of the object is offered.
 */
export function RecordActions({
  record,
  actions,
  onChanged,
  settled,
  onShare,
  onDelete,
  onEditLayout,
  canChange,
  compact = false,
}: {
  record: RecordJson;
  actions: readonly LayoutElement[];
  onChanged: (r: RecordJson) => void;
  /** What was typed just before pressing is saved first. */
  settled: RecordEditor['settled'];
  /** Left out when you may not share or delete this record. */
  onShare?: (() => void) | undefined;
  onDelete?: (() => void) | undefined;
  /** Whether you may change this record: without it, no moves or workflows are offered. */
  canChange: boolean;
  onEditLayout?: (() => void) | undefined;
  /** In the drawer: the next step and the menu, as on a phone. */
  compact?: boolean;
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
  // A small screen has room for the next step and the menu; the rest goes in the menu.
  const small = usePhone() || compact;
  const documents = useDocumentActions(record);
  const beside = small ? [] : others.slice(0, 1);
  const inMenu = others.slice(beside.length);
  const runsBeside = small ? [] : shownRuns;
  const runsInMenu = small ? shownRuns : [];

  const doMove = async (m: TransitionOption): Promise<void> => {
    const now = await settled();
    if (now.problem !== undefined) {
      toast({ tone: 'refused', message: now.problem });
      return;
    }
    move.mutate(
      { object: record.object, id: record.id, version: now.record.version, event: m.event, field: m.field },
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
  const run = async (id: string, name: string): Promise<void> => {
    const { problem } = await settled();
    if (problem !== undefined) {
      toast({ tone: 'refused', message: problem });
      return;
    }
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
  if (loading && canChange) return <ActionsShape />;
  const hasBeside = !small && (beside.length > 0 || runsBeside.length > 0 || documents.button !== null || onShare !== undefined);
  const hasMenu =
    inMenu.length > 0 ||
    runsInMenu.length > 0 ||
    (small && (documents.items !== null || onShare !== undefined)) ||
    onEditLayout !== undefined ||
    onDelete !== undefined;
  const menu = (
    <>
      {inMenu.length > 0 ? (
        <>
          <DropdownMenuLabel>Move to</DropdownMenuLabel>
          {inMenu.map((m) => (
            <DropdownMenuItem
              key={m.event}
              disabled={!m.allowed}
              onSelect={() => {
                void doMove(m);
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
            void run(w.id, w.props.name);
          }}
        >
          <Play aria-hidden />
          {w.props.name}
        </DropdownMenuItem>
      ))}
      {small ? documents.items : null}
      {small && onShare !== undefined ? (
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
    </>
  );

  return (
    <ActionGroup
      label="Actions"
      main={
        primary && {
          label: primary.label ?? primary.event,
          onSelect: () => {
            void doMove(primary);
          },
          disabled: !primary.allowed || move.isPending,
          title: why(primary),
        }
      }
      menu={hasMenu ? menu : undefined}
    >
      {hasBeside ? (
        <>
          {beside.map((m) => (
            <Button
              key={m.event}
              size="lg"
              variant="outline"
              className="px-3 font-medium"
              disabled={!m.allowed || move.isPending}
              title={why(m)}
              onClick={() => {
                void doMove(m);
              }}
            >
              {m.label ?? m.event}
            </Button>
          ))}
          {runsBeside.length === 1 && runsBeside[0] !== undefined ? (
            <Button
              size="lg"
              variant="outline"
              disabled={start.isPending}
              onClick={() => {
                const w = runsBeside[0];
                if (w) void run(w.id, w.props.name);
              }}
            >
              <Play aria-hidden />
              {runsBeside[0].props.name}
            </Button>
          ) : runsBeside.length > 1 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="lg" variant="outline" disabled={start.isPending}>
                  <Play aria-hidden />
                  Run workflow
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {runsBeside.map((w) => (
                  <DropdownMenuItem
                    key={w.id}
                    onSelect={() => {
                      void run(w.id, w.props.name);
                    }}
                  >
                    {w.props.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          {documents.button}
          {onShare !== undefined ? (
            <Button size="lg" variant="outline" className="px-3 font-medium" onClick={onShare}>
              <Share2 aria-hidden />
              Share
            </Button>
          ) : null}
        </>
      ) : null}
    </ActionGroup>
  );
}
