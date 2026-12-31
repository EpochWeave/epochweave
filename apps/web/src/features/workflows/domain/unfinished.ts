import type { AiQuestion, WorkflowProps, WorkflowValue } from '@ew/shared/contracts';
import type { WorkspaceMeta } from '../../../shared/metadata/metadata';
import { missingIn } from './conditions';
import { allSteps, blocksOf, pathsOf, type AnyStep } from './step-tree';
import { overOf, variablesAt } from './variables';
import { STEP_LABEL, stepText, valueText } from './workflows';

interface Condition {
  field: string;
  op: string;
  value?: unknown;
}
type Filters = readonly (Condition & { or?: readonly Condition[] })[];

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
    if (s.type === 'onlyIf' && missingIn(String(st['when']), variablesAt(meta, w, s.id)) !== undefined)
      return { step: s.id, message: 'Say what must be true in "Continue only if".' };
    if (s.type === 'recordUpsert' && !(String(st['match']) in (st['values'] as Record<string, unknown>))) {
      const label = meta.field(String(st['object']), String(st['match']))?.props.label ?? 'the field';
      return { step: s.id, message: `Fill in ${label} in "Create or update a record": the record is found by it.` };
    }
    if (s.type === 'form' && (st['fields'] as { label: string }[]).some((f) => f.label.trim() === ''))
      return { step: s.id, message: 'Write every question of "Ask for information".' };
    if (s.type === 'aiAgent') {
      const questions = (st['questions'] as readonly AiQuestion[] | undefined) ?? [];
      if (questions.some((q) => q.label.trim() === '')) return { step: s.id, message: 'Write every question of "Use AI".' };
      const bare = questions.find((q) => q.type === 'choice' && (q.choices ?? []).length < 2);
      if (bare) return { step: s.id, message: `Give "${bare.label}" in "Use AI" at least two choices.` };
    }
    if (s.type === 'iterator') {
      if (overOf(s) === '') return { step: s.id, message: 'Choose what "Repeat for each item" goes through.' };
      if (blocksOf(s)[0]?.steps.length === 0) return { step: s.id, message: 'Add a step inside "Repeat for each item".' };
    }
    if (s.type === 'recordFind' || s.type === 'recordGroups' || s.type === 'share') {
      const load = st['load'] as { object: string; filter?: Filters } | undefined;
      const filters = (s.type === 'share' ? load?.filter : (st['filter'] as Filters | undefined)) ?? [];
      const open = filters.flatMap((f) => [f, ...(f.or ?? [])]).find((f) => f.op !== 'isNull' && f.value === undefined);
      if (open) {
        const label = meta.field(load?.object ?? String(st['object']), open.field)?.props.label ?? open.field;
        return { step: s.id, message: `Say what ${label} is compared with in "${STEP_LABEL[s.type]}".` };
      }
    }
    if (
      (s.type === 'recordUpdate' || s.type === 'recordTransition' || s.type === 'recordDelete') &&
      valueText(st['record'] as WorkflowValue).trim() === ''
    )
      return { step: s.id, message: `Choose which record in "${stepText(meta, s)}".` };
    if (s.type === 'recordTransition' && st['event'] === '')
      return { step: s.id, message: 'Choose the move in "Move a record to another stage".' };
    if (s.type === 'fail' && valueText(st['message'] as string).trim() === '')
      return { step: s.id, message: 'Write what "Stop with a message" says.' };
  }
  return undefined;
}
