import { Button, SimpleDialog, useToast } from '@ew/ui/components';
import { useState } from 'react';
import { ApiError } from '../api/client';
import type { ChangeOp } from './changes';
import { useWorkspace, useWrite } from '../workspace/workspace';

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
            setPending({ title, ops, message: e.message, ...(done ? { done } : {}) });
        },
      },
    );
  };
  const confirm = (
    <SimpleDialog
      open={pending !== undefined}
      onOpenChange={(o) => {
        if (!o) setPending(undefined);
      }}
      title="This removes stored data"
      description={pending?.message}
      actions={
        <>
          <Button
            variant="outline"
            onClick={() => {
              setPending(undefined);
            }}
          >
            Keep the data
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              if (pending) run(pending.title, pending.ops, pending.done, true);
            }}
          >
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
  return { run, error: pending ? undefined : apply.error, busy: apply.isPending, confirm };
}
