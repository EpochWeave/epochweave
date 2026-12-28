import { Button, Input, useToast } from '@ew/ui/components';
import { Check, CircleCheckBig, Hourglass, X } from 'lucide-react';
import { useState, type ReactElement } from 'react';
import { Link } from 'react-router';
import { ErrorNote } from '../../../shared/ui/page';
import { useRead, useWorkspace, useWrite } from '../../../shared/workspace/workspace';
import { ago } from '../../../shared/format/dates';
import { usePeople } from '../../../shared/workspace/people';
import { waitingOn, type Approval } from '../../approvals';

/**
 * Approvals on a record (spec workspace-start section 3): the ones waiting on you, to decide here,
 * and the others, so anyone reading the record sees what it waits on.
 */
export function RecordApprovals({ object, id, compact }: { object: string; id: string; compact?: boolean }): ReactElement | null {
  const tasks = useRead<Approval[]>('workflows.tasksFor', { object, id }, { every: 60_000 });
  const people = usePeople();
  const list = tasks.data ?? [];
  if (list.length === 0) return null;
  return (
    <div className={compact === true ? 'flex flex-col gap-2' : 'flex flex-col gap-2 px-6 pt-4'}>
      {list.map((t) =>
        t.canAnswer ? (
          <Mine key={t.id} task={t} />
        ) : (
          <section
            key={t.id}
            aria-label="Waiting for approval"
            className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-sheet border border-rule bg-sunken/40 px-4 py-3 text-sm"
          >
            <Hourglass aria-hidden className="size-4 shrink-0 text-ink-muted" />
            <span className="min-w-0 flex-1">
              <span className="font-semibold text-ink">{t.kind === 'form' ? 'Waiting for information' : 'Waiting for approval'}</span>
              <span className="text-ink-muted">
                {': '}
                {t.title}, from {waitingOn(t, people.names, people.roles)}.
                {t.askedBy ? ` ${t.askedBy.name} asked ${ago(t.createdAt)}.` : ''}
              </span>
            </span>
          </section>
        ),
      )}
    </div>
  );
}

/** An approval that waits on you, with the answer right on the record. */
function Mine({ task }: { task: Approval }): ReactElement {
  const { id: ws } = useWorkspace();
  const answer = useWrite<{ taskId: string; decision?: 'approved' | 'rejected'; comment?: string }>('workflows.answer');
  const toast = useToast();
  const [comment, setComment] = useState('');
  const description = typeof task.description === 'string' && task.description !== '' ? task.description : undefined;
  const asked = task.askedBy ? `${task.askedBy.name} asked ${ago(task.createdAt)}.` : `Asked ${ago(task.createdAt)}.`;
  const send = (decision: 'approved' | 'rejected'): void => {
    answer.mutate(
      { taskId: task.id, decision, ...(comment.trim() !== '' ? { comment: comment.trim() } : {}) },
      {
        onSuccess: () => {
          toast({ tone: 'settled', message: decision === 'approved' ? 'Approved' : 'Rejected' });
        },
      },
    );
  };
  return (
    <section
      aria-labelledby={`ask-${task.id}`}
      className="flex flex-wrap items-center gap-x-6 gap-y-3.5 rounded-sheet border border-attention/30 bg-attention-soft px-4 py-4"
    >
      <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-attention-soft text-attention">
        <CircleCheckBig className="size-[1.1rem]" strokeWidth={2} />
      </span>
      <div className="flex min-w-0 flex-[1_1_20rem] flex-col gap-0.5">
        <h2 id={`ask-${task.id}`} className="text-base font-semibold text-ink">
          {task.kind === 'form' ? 'Waiting for your answer' : 'Waiting for your approval'}
        </h2>
        <p className="text-[13.5px] leading-relaxed text-ink">
          {task.title}
          {description !== undefined ? `. ${description}` : '.'} {asked}
        </p>
      </div>
      {task.kind === 'approval' ? (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            aria-label="Comment"
            placeholder="Add a comment (optional)"
            className="h-9 min-w-56 bg-paper"
            value={comment}
            onChange={(e) => {
              setComment(e.target.value);
            }}
          />
          <Button
            disabled={answer.isPending}
            onClick={() => {
              send('approved');
            }}
          >
            <Check aria-hidden />
            Approve
          </Button>
          <Button
            variant="destructive"
            disabled={answer.isPending}
            onClick={() => {
              send('rejected');
            }}
          >
            <X aria-hidden />
            Reject
          </Button>
        </div>
      ) : (
        <Button variant="outline" asChild>
          <Link to={`/w/${ws}/approvals?tab=forms&task=${task.id}`}>Fill in</Link>
        </Button>
      )}
      {answer.error ? (
        <div className="basis-full">
          <ErrorNote error={answer.error} />
        </div>
      ) : null}
    </section>
  );
}
