import { Button, SimpleDialog, useToast } from '@ew/ui/components';
import { useState, type ReactElement } from 'react';
import { ApiError } from '../api/client';
import type { ChangeOp } from './changes';
import { useWorkspace, useWrite } from '../workspace/workspace';

/** What a refused change would delete, as said to a person. */
export const lossOf = (e: Error): string => e.message.replace(/; approve it explicitly$/, '.');

/** The question asked before a change that deletes what is stored in a field or an object. */
export function DataLossDialog({
  message,
  onKeep,
  onRemove,
}: {
  /** What would go; undefined: nothing to ask. */
  message: string | undefined;
  onKeep: () => void;
  onRemove: () => void;
}): ReactElement {
  return (
    <SimpleDialog
      open={message !== undefined}
      onOpenChange={(o) => {
        if (!o) onKeep();
      }}
      title="This removes stored data"
      description={message}
      actions={
        <>
          <Button variant="outline" onClick={onKeep}>
            Keep the data
          </Button>
          <Button variant="destructive" onClick={onRemove}>
            Remove the data
          </Button>
        </>
      }
    >
      <p className="text-ink-muted">
        The values stored in what you remove are deleted. You can roll back the metadata later, but not the deleted values.
      </p>
    </SimpleDialog>
  );
}

/** Apply a change set at the version you are looking at. Data-removing changes ask first. */
export function useApply() {
  const { meta } = useWorkspace();
  const apply = useWrite<{
    expectedVersion: number;
    changeSet: { title: string; source: 'user'; ops: ChangeOp[]; approveDestructive?: boolean };
  }>('metadata.apply');
  const toast = useToast();
  const [pending, setPending] = useState<{ title: string; ops: ChangeOp[]; message: string; done?: () => void }>();
  const run = (title: string, ops: ChangeOp[], done?: () => void, approveDestructive = false): void => {
    apply.mutate(
      {
        expectedVersion: meta.version,
        changeSet: { title, source: 'user', ops, ...(approveDestructive ? { approveDestructive: true } : {}) },
      },
      {
        onSuccess: () => {
          setPending(undefined);
          toast({ tone: 'settled', message: `${title}: applied` });
          done?.();
        },
        onError: (e) => {
          if (e instanceof ApiError && e.code === 'DESTRUCTIVE_CHANGE_NEEDS_APPROVAL')
            setPending({ title, ops, message: lossOf(e), ...(done ? { done } : {}) });
        },
      },
    );
  };
  const confirm = (
    <DataLossDialog
      message={pending?.message}
      onKeep={() => {
        setPending(undefined);
      }}
      onRemove={() => {
        if (pending) run(pending.title, pending.ops, pending.done, true);
      }}
    />
  );
  return { run, error: pending ? undefined : apply.error, busy: apply.isPending, confirm };
}
