import { Button, useToast } from '@ew/ui/components';
import { RotateCcw } from 'lucide-react';
import type { ReactElement } from 'react';
import { describeError } from '../../shared/api/client';
import { useWrite } from '../../shared/workspace/workspace';

/** Goes on with a run that failed, from the step that failed. */
export function TryAgain({ run }: { run: string }): ReactElement {
  const toast = useToast();
  const retry = useWrite<{ runId: string }, { latest: boolean }>('workflows.retry');
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={retry.isPending}
      onClick={() => {
        retry.mutate(
          { runId: run },
          {
            onSuccess: ({ latest }) => {
              toast({
                tone: 'settled',
                message: latest
                  ? 'Going on from the step that failed, with the workflow as it is now'
                  : 'Going on from the step that failed',
              });
            },
            onError: (e) => {
              toast({ tone: 'refused', message: describeError(e) });
            },
          },
        );
      }}
    >
      <RotateCcw aria-hidden />
      Try again
    </Button>
  );
}
