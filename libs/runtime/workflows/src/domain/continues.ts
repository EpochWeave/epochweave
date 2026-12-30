import type { WorkflowProps, WorkflowStep } from '@ew/shared/contracts';

/** Every step of a workflow by where it is: "ask", "choose/0/tell", "each[]/save", with its type. */
function places(steps: readonly WorkflowStep[], prefix = ''): Map<string, WorkflowStep['type']> {
  const out = new Map<string, WorkflowStep['type']>();
  const within = (inner: unknown, at: string): void => {
    if (Array.isArray(inner)) for (const [k, v] of places(inner as WorkflowStep[], at)) out.set(k, v);
  };
  for (const s of steps) {
    const at = `${prefix}${s.id}`;
    out.set(at, s.type);
    if (s.type === 'branch') {
      for (const [i, b] of (Array.isArray(s['branches']) ? (s['branches'] as { steps: unknown }[]) : []).entries())
        within(b.steps, `${at}/${String(i)}/`);
      within(s['otherwise'], `${at}/-1/`);
    }
    if (s.type === 'iterator') within(s['steps'], `${at}[]/`);
  }
  return out;
}

/**
 * Whether a run can go on with a changed workflow: it starts from the same kind of record, and each step the run
 * has finished is still there and of the same type, so that nothing is done twice or missed by what comes after.
 */
export function continues(was: WorkflowProps, now: WorkflowProps, journal: ReadonlyMap<string, { readonly status: string }>): boolean {
  if (was.trigger.type !== now.trigger.type) return false;
  const about = (w: WorkflowProps): unknown => ('object' in w.trigger ? w.trigger.object : undefined);
  if (about(was) !== about(now)) return false;
  const [before, after] = [places(was.steps), places(now.steps)];
  return [...journal].every(([path, { status }]) => {
    if (status !== 'done' || path.startsWith('#')) return true;
    const at = path.replace(/#(choice|items|turn)$/, '').replace(/\[\d+\]/g, '[]');
    return after.get(at) !== undefined && after.get(at) === before.get(at);
  });
}
