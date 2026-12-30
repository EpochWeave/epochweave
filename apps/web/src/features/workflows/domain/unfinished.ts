import type { WorkflowProps, WorkflowValue } from '@ew/shared/contracts';
import type { WorkspaceMeta } from '../../../shared/metadata/metadata';
import { missingIn } from './conditions';
import { allSteps, blocksOf, pathsOf, type AnyStep } from './step-tree';
import { overOf, variablesAt } from './variables';
import { stepText, valueText } from './workflows';

/** The first thing a workflow still needs before it can be published, and the step it is on. */
export function unfinishedStep(meta: WorkspaceMeta, w: WorkflowProps): { step?: string; message: string } | undefined {
  const condition = 'condition' in w.trigger ? w.trigger.condition : undefined;
  if (condition !== undefined && missingIn(condition, variablesAt(meta, w)) !== undefined)
    return { message: 'Finish the condition of the trigger: say what it is compared with.' };
  if (w.steps.length === 0) return { message: 'Add at least one step.' };
  for (const s of allSteps(w.steps)) {
    const st = s as AnyStep;
    if (s.type === 'branch') {
      const data = variablesAt(meta, w, s.id);
      for (const [n, p] of pathsOf(s).entries())
        if (missingIn(p.when, data) !== undefined)
          return { step: s.id, message: `Say when "${p.label ?? `Path ${String(n + 1)}`}" of "Choose a path" is taken.` };
    }
    if (s.type === 'iterator') {
      if (overOf(s) === '') return { step: s.id, message: 'Choose what "Repeat for each item" goes through.' };
      if (blocksOf(s)[0]?.steps.length === 0) return { step: s.id, message: 'Add a step inside "Repeat for each item".' };
    }
    if (s.type === 'recordFind') {
      const filters = (st['filter'] as { field: string; op: string; value?: unknown }[] | undefined) ?? [];
      const open = filters.find((f) => f.op !== 'isNull' && f.value === undefined);
      if (open) {
        const label = meta.field(String(st['object']), open.field)?.props.label ?? open.field;
        return { step: s.id, message: `Say what ${label} is compared with in "Find records".` };
      }
    }
    if ((s.type === 'recordUpdate' || s.type === 'recordTransition') && valueText(st['record'] as WorkflowValue).trim() === '')
      return { step: s.id, message: `Choose which record in "${stepText(meta, s)}".` };
    if (s.type === 'recordTransition' && st['event'] === '')
      return { step: s.id, message: 'Choose the move in "Move a record to another stage".' };
    if (s.type === 'fail' && valueText(st['message'] as string).trim() === '')
      return { step: s.id, message: 'Write what "Stop with a message" says.' };
  }
  return undefined;
}
