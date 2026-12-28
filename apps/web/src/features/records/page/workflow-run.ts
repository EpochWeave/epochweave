import { useMutation } from '@tanstack/react-query';
import { useQuietCommand, useRefresh } from '../../../shared/workspace/workspace';

interface Run {
  readonly status: string;
  readonly error?: { readonly message?: string } | null;
}

/** How a started workflow stands once it is worth saying: over, waiting for someone, or still at work. */
export type RunOutcome = 'done' | 'waiting' | 'working';

const LOOK_EVERY_MS = 700;
const LOOKS = 40;

/**
 * Start a workflow on a record and stay with it until it is over or waits for someone, then show what it
 * changed. A run that fails rejects with what went wrong; a long one goes on without the page.
 */
export function useWorkflowRun() {
  const command = useQuietCommand();
  const refresh = useRefresh();
  return useMutation({
    mutationFn: async (input: { readonly workflow: string; readonly recordId: string }): Promise<RunOutcome> => {
      const { runId } = await command<{ runId: string }>('workflows.start', input);
      for (let look = 0; look < LOOKS; look += 1) {
        await new Promise((done) => setTimeout(done, LOOK_EVERY_MS));
        const run = await command<Run>('workflows.run', { runId });
        if (run.status === 'completed') return 'done';
        if (run.status === 'waiting') return 'waiting';
        if (run.status !== 'running') throw new Error(run.error?.message ?? 'It was stopped before it was done');
      }
      return 'working';
    },
    onSettled: () => {
      refresh();
    },
  });
}
