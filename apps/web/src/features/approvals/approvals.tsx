import {
  Button,
  EmptyState,
  FormField,
  Input,
  Textarea,
  cn,
  useToast,
  Loading,
  TextSkeleton,
  skeletonWidth,
  times,
  OptionSelect,
} from '@ew/ui/components';
import { Bell, Check, X } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ErrorNote, PageHeader } from '../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../shared/workspace/workspace';
import { APPROVAL_TABS, isApprovalTab, outcome, waitingOn, type Approval, type ApprovalTab } from './domain/approvals';
import { formatMoment, ago, since } from '../../shared/format/dates';
import { usePeople } from '../../shared/workspace/people';

/**
 * Approvals (spec workspace-start section 3): what workflows wait on you for, what you asked for,
 * and what was decided, with a panel to decide in.
 */
export function Approvals(): ReactElement {
  const [params, setParams] = useSearchParams();
  const tabParam = params.get('tab');
  const tab: ApprovalTab = isApprovalTab(tabParam) ? tabParam : 'waiting';
  const chosen = params.get('task');
  const list = useRead<Approval[]>('workflows.tasks', { filter: tab }, { every: 60_000, keepPrevious: true });
  const waiting = useRead<Approval[]>('workflows.tasks', { filter: 'waiting' }, { every: 60_000 });
  const forms = useRead<Approval[]>('workflows.tasks', { filter: 'forms' }, { every: 60_000 });
  const counts: Partial<Record<ApprovalTab, number>> = { waiting: waiting.data?.length ?? 0, forms: forms.data?.length ?? 0 };
  const rows = list.data ?? [];
  const selected = rows.find((t) => t.id === chosen);
  const go = (next: { tab?: ApprovalTab; task?: string | undefined }): void => {
    const p = new URLSearchParams(params);
    if (next.tab !== undefined) {
      p.set('tab', next.tab);
      p.delete('task');
    }
    if ('task' in next) {
      if (next.task === undefined) p.delete('task');
      else p.set('task', next.task);
    }
    setParams(p, { replace: true });
  };
  const empty = APPROVAL_TABS.find((t) => t.id === tab)?.empty ?? '';
  const { id } = useWorkspace();
  return (
    <>
      <PageHeader
        title="Approvals"
        description="What workflows are waiting on you for. Decide here or from the record."
        actions={
          <Button size="lg" variant="outline" asChild>
            <Link to={`/w/${id}/profile#notifications`}>
              <Bell aria-hidden />
              Notification settings
            </Link>
          </Button>
        }
      />
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className={cn('flex min-w-0 flex-1 flex-col', selected && 'hidden lg:flex')}>
          <div role="tablist" aria-label="Approvals" className="flex gap-1 overflow-x-auto border-b border-rule px-6">
            {APPROVAL_TABS.map((t) => {
              const n = counts[t.id];
              const active = t.id === tab;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => {
                    go({ tab: t.id });
                  }}
                  className={cn(
                    'touch inline-flex h-10 shrink-0 items-center gap-2 border-b-2 px-3 text-sm transition-colors',
                    active ? 'border-primary-line font-semibold text-ink' : 'border-transparent text-ink-muted hover:text-ink',
                  )}
                >
                  {t.label}
                  {n !== undefined && n > 0 ? (
                    <span
                      className={cn(
                        'ew-figures grid h-5 min-w-5 place-items-center rounded-full px-1.5 text-xs font-semibold',
                        t.id === 'waiting' ? 'bg-primary text-primary-ink' : 'bg-sunken text-ink-muted',
                      )}
                    >
                      {n}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          {list.error ? (
            <div className="p-6">
              <ErrorNote error={list.error} />
            </div>
          ) : list.isLoading ? (
            <ApprovalsLoading tab={tab} />
          ) : rows.length === 0 ? (
            <div className="p-6">
              <EmptyState title={empty}>When a workflow needs a decision or some information from you, it shows here.</EmptyState>
            </div>
          ) : (
            <ApprovalTable
              rows={rows}
              tab={tab}
              selected={selected?.id}
              onPick={(task) => {
                go({ task });
              }}
            />
          )}
        </div>
        {selected ? (
          <aside aria-label="Decide" className="flex min-h-0 w-full flex-col border-rule lg:w-[26rem] lg:shrink-0 lg:border-l">
            <ApprovalPanel
              key={selected.id}
              task={selected}
              onClose={() => {
                go({ task: undefined });
              }}
            />
          </aside>
        ) : null}
      </div>
    </>
  );
}

function ApprovalHead({ tab }: { tab: ApprovalTab }): ReactElement {
  const decided = tab === 'decided';
  return (
    <thead>
      <tr className="text-left text-[12.5px] text-ink-muted">
        <th scope="col" className="py-2.5 pl-6 pr-4 font-medium">
          {decided ? 'What was decided' : 'What needs deciding'}
        </th>
        <th scope="col" className="px-4 py-2.5 font-medium">
          {tab === 'asked' ? 'Waiting on' : decided ? 'Outcome' : 'Asked by'}
        </th>
        <th scope="col" className="px-4 py-2.5 font-medium">
          {decided ? 'When' : 'Waiting'}
        </th>
        {decided ? null : (
          <th scope="col" className="py-2.5 pl-4 pr-6 font-medium">
            Due
          </th>
        )}
      </tr>
    </thead>
  );
}

/** Approvals on their way, under the columns of their tab. */
function ApprovalsLoading({ tab }: { tab: ApprovalTab }): ReactElement {
  return (
    <Loading label="Loading approvals">
      <table className="cards-on-phone w-full border-collapse text-sm">
        <ApprovalHead tab={tab} />
        <tbody>
          {times(5).map((n) => (
            <tr key={n} className="border-t border-rule">
              <td className="py-3 pl-6 pr-4">
                <TextSkeleton className={skeletonWidth(n)} />
                <div className="mt-0.5 text-[12.5px]">
                  <TextSkeleton className="w-44 opacity-60" />
                </div>
              </td>
              {times(tab === 'decided' ? 2 : 3).map((c) => (
                <td key={c} className="px-4 py-3 max-sm:px-6">
                  <TextSkeleton className={c === 0 ? 'w-24' : 'w-16'} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </Loading>
  );
}

function ApprovalTable({
  rows,
  tab,
  selected,
  onPick,
}: {
  rows: readonly Approval[];
  tab: ApprovalTab;
  selected: string | undefined;
  onPick: (id: string) => void;
}): ReactElement {
  const { settings } = useWorkspace();
  const people = usePeople();
  const decided = tab === 'decided';
  // Overdue is judged against when the list was drawn.
  const [now] = useState(() => Date.now());
  return (
    <div className="overflow-x-auto">
      <table className="cards-on-phone w-full border-collapse text-sm">
        <caption className="sr-only">Approvals</caption>
        <ApprovalHead tab={tab} />
        <tbody>
          {rows.map((t) => {
            const overdue = t.dueAt !== undefined && t.status === 'open' && new Date(t.dueAt).getTime() < now;
            const on = t.id === selected;
            return (
              <tr
                key={t.id}
                className={cn('relative cursor-pointer border-t border-rule hover:bg-sunken/50', on && 'bg-thread-soft')}
                onClick={() => {
                  onPick(t.id);
                }}
              >
                <td className="py-3 pl-6 pr-4">
                  <button
                    type="button"
                    className="text-left font-semibold text-ink after:absolute after:inset-0 hover:underline focus-visible:underline sm:after:hidden"
                    aria-current={on ? 'true' : undefined}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPick(t.id);
                    }}
                  >
                    {t.about?.label ?? t.title}
                  </button>
                  {t.kind === 'form' ? (
                    <span className="ml-2 rounded-md border border-rule px-1.5 py-px text-xs text-ink-muted">Form</span>
                  ) : null}
                  <span className="mt-0.5 block text-[12.5px] text-ink-muted">
                    {t.about ? `${t.title}, ${t.workflow.name}` : t.workflow.name}
                  </span>
                </td>
                <td
                  data-label={tab === 'asked' ? 'Waiting on' : decided ? 'Outcome' : 'Asked by'}
                  className="whitespace-nowrap px-4 py-3 max-sm:px-6"
                >
                  {tab === 'asked'
                    ? waitingOn(t, people.names, people.roles)
                    : decided
                      ? `${outcome(t)}${t.decidedBy ? ` by ${t.decidedBy.name}` : ''}`
                      : (t.askedBy?.name ?? 'A workflow')}
                </td>
                <td data-label={decided ? 'When' : 'Waiting'} className="whitespace-nowrap px-4 py-3 text-ink-muted max-sm:px-6">
                  {decided ? formatMoment(t.decidedAt ?? t.createdAt, settings.timeZone) : since(t.createdAt)}
                </td>
                {decided ? null : (
                  <td
                    data-label="Due"
                    className={cn('whitespace-nowrap py-3 pl-4 pr-6 max-sm:pl-6', overdue ? 'font-medium text-refused' : 'text-ink-muted')}
                  >
                    {t.dueAt !== undefined ? formatMoment(t.dueAt, settings.timeZone) : 'No date'}
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactElement | string }): ReactElement {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] gap-2.5 py-1.5 text-sm">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="min-w-0 text-ink">{children}</dd>
    </div>
  );
}

/** One approval or form: what it is about, who asked, and the answer when it waits on you. */
function ApprovalPanel({ task, onClose }: { task: Approval; onClose: () => void }): ReactElement {
  const { id, settings, meta } = useWorkspace();
  const people = usePeople();
  const object = task.about ? meta.object(task.about.object) : undefined;
  const comment = typeof task.result?.['comment'] === 'string' ? task.result['comment'] : '';
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-col gap-1.5 border-b border-rule px-5 pb-3.5 pt-4">
        <div className="flex items-center gap-2">
          <span className="flex-1 text-[12.5px] text-ink-muted">{task.workflow.name}</span>
          <Button variant="ghost" size="icon" aria-label="Close" onClick={onClose}>
            <X aria-hidden />
          </Button>
        </div>
        <h2 className="text-lg font-semibold tracking-tight text-ink">{task.title}</h2>
        {typeof task.description === 'string' && task.description !== '' ? (
          <p className="max-w-prose text-[13.5px] leading-relaxed text-ink-muted">{task.description}</p>
        ) : null}
      </div>
      <dl className="flex flex-col px-5 py-2.5">
        {task.about ? (
          <Fact label={object?.props.labelSingular ?? 'Record'}>
            <Link className="underline underline-offset-2 hover:text-ink" to={`/w/${id}/o/${task.about.object}/${task.about.id}`}>
              {task.about.label}
            </Link>
          </Fact>
        ) : null}
        <Fact label="Asked by">{`${task.askedBy?.name ?? 'A workflow'}, ${ago(task.createdAt)}`}</Fact>
        {task.status === 'open' ? <Fact label="Waiting on">{waitingOn(task, people.names, people.roles)}</Fact> : null}
        {task.dueAt !== undefined ? <Fact label="Due">{formatMoment(task.dueAt, settings.timeZone)}</Fact> : null}
        {task.status !== 'open' ? (
          <>
            <Fact label="Outcome">{`${outcome(task)}${task.decidedBy ? ` by ${task.decidedBy.name}` : ''}`}</Fact>
            {task.decidedAt !== undefined ? <Fact label="When">{formatMoment(task.decidedAt, settings.timeZone)}</Fact> : null}
            {comment !== '' ? <Fact label="Comment">{comment}</Fact> : null}
          </>
        ) : null}
      </dl>
      {task.status === 'open' && task.canAnswer ? (
        <Answer task={task} onDone={onClose} />
      ) : task.status === 'open' ? (
        <p className="mt-auto border-t border-rule px-5 py-4 text-sm text-ink-muted">
          This waits on someone else. You will be told when it is decided.
        </p>
      ) : null}
    </div>
  );
}

/** Approve, reject or fill in a task, with an optional comment the asker sees. */
export function Answer({ task, onDone, compact }: { task: Approval; onDone?: () => void; compact?: boolean }): ReactElement {
  const answer = useWrite<{ taskId: string; decision?: 'approved' | 'rejected'; comment?: string; values?: Record<string, unknown> }>(
    'workflows.answer',
  );
  const toast = useToast();
  const [comment, setComment] = useState('');
  const base = useWorkspace().settings.locale.baseCurrency;
  const [values, setValues] = useState<Record<string, string>>({});
  /** Each answer as its kind of question takes it; a question left open is not sent. */
  const answers = (): Record<string, unknown> =>
    Object.fromEntries(
      (task.fields ?? []).flatMap((f) => {
        const v = (values[f.key] ?? '').trim();
        if (v === '') return [];
        return [[f.key, f.type === 'bool' ? v === 'yes' : f.type === 'money' ? { amount: v, currency: base } : v]];
      }),
    );
  const send = (decision?: 'approved' | 'rejected'): void => {
    answer.mutate(
      {
        taskId: task.id,
        ...(decision !== undefined ? { decision } : {}),
        ...(comment.trim() !== '' ? { comment: comment.trim() } : {}),
        ...(task.kind === 'form' ? { values: answers() } : {}),
      },
      {
        onSuccess: () => {
          toast({ tone: 'settled', message: decision === 'approved' ? 'Approved' : decision === 'rejected' ? 'Rejected' : 'Sent' });
          onDone?.();
        },
      },
    );
  };
  const asker = task.askedBy?.name.split(/\s+/)[0];
  const missing = task.kind === 'form' && (task.fields ?? []).some((f) => f.required === true && (values[f.key] ?? '').trim() === '');
  return (
    <div className={cn('flex flex-col gap-3', compact === true ? '' : 'mt-auto border-t border-rule px-5 pb-5 pt-3')}>
      {task.kind === 'form'
        ? (task.fields ?? []).map((f) => (
            <FormField key={f.key} label={f.type === 'money' ? `${f.label} (${base})` : f.label} required={f.required === true}>
              {(p) =>
                f.type === 'bool' ? (
                  <OptionSelect
                    {...p}
                    value={values[f.key]}
                    placeholder="Choose"
                    options={[
                      { value: 'yes', label: 'Yes' },
                      { value: 'no', label: 'No' },
                    ]}
                    onValueChange={(v) => {
                      setValues({ ...values, [f.key]: v });
                    }}
                  />
                ) : (
                  <Input
                    {...p}
                    type={f.type === 'number' || f.type === 'money' ? 'number' : f.type === 'date' ? 'date' : 'text'}
                    value={values[f.key] ?? ''}
                    onChange={(e) => {
                      setValues({ ...values, [f.key]: e.target.value });
                    }}
                  />
                )
              }
            </FormField>
          ))
        : null}
      <FormField label="Comment" hint={asker !== undefined ? `Optional. ${asker} sees it.` : 'Optional.'}>
        {(p) => (
          <Textarea
            {...p}
            rows={3}
            placeholder={task.kind === 'approval' ? 'Why you decided' : 'Anything to add'}
            value={comment}
            onChange={(e) => {
              setComment(e.target.value);
            }}
          />
        )}
      </FormField>
      {answer.error ? <ErrorNote error={answer.error} /> : null}
      <div className="flex flex-wrap gap-2">
        {task.kind === 'approval' ? (
          <>
            <Button
              className="flex-1"
              disabled={answer.isPending}
              onClick={() => {
                send('approved');
              }}
            >
              <Check aria-hidden />
              Approve
            </Button>
            <Button
              className="flex-1"
              variant="destructive"
              disabled={answer.isPending}
              onClick={() => {
                send('rejected');
              }}
            >
              <X aria-hidden />
              Reject
            </Button>
          </>
        ) : (
          <Button
            className="flex-1"
            disabled={answer.isPending || missing}
            onClick={() => {
              send();
            }}
          >
            Send
          </Button>
        )}
      </div>
    </div>
  );
}
