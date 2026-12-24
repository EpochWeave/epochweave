import { Inbox as InboxIcon, Workflow } from 'lucide-react';
import { Button, EmptyState, FormField, Input, LedgerTable, StatusBadge, Textarea, useToast } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { ErrorNote, PageHeader } from '../app/ui';
import { useRead, useWorkspace, useWrite } from '../app/workspace';

interface Task {
  readonly id: string;
  readonly runId: string;
  readonly kind: 'approval' | 'form';
  readonly title: string;
  readonly description?: unknown;
  readonly fields?: readonly { key: string; label: string; type: string; required?: boolean }[];
  readonly status: string;
  readonly createdAt: string;
  readonly dueAt?: string;
}

interface Run {
  readonly id: string;
  readonly workflow: string;
  readonly status: 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';
  readonly startedAt: string;
  readonly finishedAt?: string;
  readonly error?: { step?: string; code: string; message: string };
}

const when = (at: string, timeZone: string): string =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(at));

/** Approvals and forms that workflows are waiting on you for. */
export function Inbox(): ReactElement {
  const tasks = useRead<Task[]>('workflows.tasks');
  const open = (tasks.data ?? []).filter((t) => t.status === 'open');
  return (
    <>
      <PageHeader icon={InboxIcon} title="Inbox" description="Approvals and forms that workflows are waiting on you for." />
      <div className="flex max-w-3xl flex-col gap-6 px-6 py-6">
        {tasks.error ? <ErrorNote error={tasks.error} /> : null}
        {tasks.data && open.length === 0 ? (
          <EmptyState title="Nothing is waiting on you">
            When a workflow needs your approval or some information, it appears here.
          </EmptyState>
        ) : null}
        {open.map((t) => (
          <TaskCard key={t.id} task={t} />
        ))}
      </div>
    </>
  );
}

function TaskCard({ task }: { task: Task }): ReactElement {
  const { settings } = useWorkspace();
  const answer = useWrite<{ taskId: string; decision?: 'approved' | 'rejected'; comment?: string; values?: Record<string, unknown> }>(
    'workflows.answer',
  );
  const toast = useToast();
  const [comment, setComment] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const send = (decision?: 'approved' | 'rejected'): void => {
    answer.mutate(
      {
        taskId: task.id,
        ...(decision !== undefined ? { decision } : {}),
        ...(comment !== '' ? { comment } : {}),
        ...(task.kind === 'form' ? { values } : {}),
      },
      {
        onSuccess: () => {
          toast({ tone: 'settled', message: decision === 'approved' ? 'Approved' : decision === 'rejected' ? 'Rejected' : 'Sent' });
        },
      },
    );
  };
  return (
    <article className="flex flex-col gap-3 border-b border-rule pb-6">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-md font-medium">{task.title}</h2>
        <p className="text-sm text-ink-muted">
          {when(task.createdAt, settings.timeZone)}
          {task.dueAt !== undefined ? ` · due ${when(task.dueAt, settings.timeZone)}` : ''}
        </p>
      </div>
      {typeof task.description === 'string' ? <p className="max-w-prose text-ink-muted">{task.description}</p> : null}
      {task.kind === 'form'
        ? (task.fields ?? []).map((f) => (
            <FormField key={f.key} label={f.label} required={f.required === true}>
              {(p) => (
                <Input
                  {...p}
                  value={values[f.key] ?? ''}
                  onChange={(e) => {
                    setValues({ ...values, [f.key]: e.target.value });
                  }}
                />
              )}
            </FormField>
          ))
        : null}
      <FormField label="Comment">
        {(p) => (
          <Textarea
            {...p}
            value={comment}
            onChange={(e) => {
              setComment(e.target.value);
            }}
          />
        )}
      </FormField>
      {answer.error ? <ErrorNote error={answer.error} /> : null}
      <div className="flex gap-2">
        {task.kind === 'approval' ? (
          <>
            <Button
              variant="destructive"
              disabled={answer.isPending}
              onClick={() => {
                send('rejected');
              }}
            >
              Reject
            </Button>
            <Button
              disabled={answer.isPending}
              onClick={() => {
                send('approved');
              }}
            >
              Approve
            </Button>
          </>
        ) : (
          <Button
            disabled={answer.isPending}
            onClick={() => {
              send();
            }}
          >
            Send
          </Button>
        )}
      </div>
    </article>
  );
}

const STATUS_TONE = { running: 'thread', waiting: 'attention', completed: 'settled', failed: 'refused', cancelled: 'neutral' } as const;
const STATUS_LABEL = { running: 'Running', waiting: 'Waiting', completed: 'Completed', failed: 'Failed', cancelled: 'Cancelled' } as const;

/** Recent workflow runs and how they ended. */
export function Runs(): ReactElement {
  const { meta, settings } = useWorkspace();
  const runs = useRead<Run[]>('workflows.runs', { limit: 200 });
  const nameOf = (id: string): string => {
    const c = meta.component(id);
    const name = c?.props['name'];
    return typeof name === 'string' ? name : id.replace(/^workflow:/, '');
  };
  return (
    <>
      <PageHeader icon={Workflow} title="Workflow runs" description="Yours, or everyone’s if you manage the workspace." />
      <div className="px-6 py-4">
        {runs.error ? <ErrorNote error={runs.error} /> : null}
        <LedgerTable
          caption="Workflow runs"
          rows={runs.data ?? []}
          rowKey={(r) => r.id}
          loading={runs.isLoading}
          empty="No workflow has run yet."
          columns={[
            { key: 'workflow', label: 'Workflow', render: (r) => nameOf(r.workflow) },
            {
              key: 'status',
              label: 'Status',
              render: (r) => <StatusBadge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</StatusBadge>,
            },
            { key: 'started', label: 'Started', render: (r) => when(r.startedAt, settings.timeZone) },
            {
              key: 'error',
              label: 'Problem',
              render: (r) => (r.error ? `${r.error.step !== undefined ? `${r.error.step}: ` : ''}${r.error.message}` : ''),
            },
          ]}
        />
      </div>
    </>
  );
}
