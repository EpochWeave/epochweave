import { capacitySchema, type Capacity } from '@ew/shared/contracts';
import type { ResolvedComponent } from '@ew/platform/layering';
import type { Issue } from './report';

interface Field {
  readonly type: string;
  readonly target?: string;
}
type Fields = (object: string) => ReadonlyMap<string, Field>;

const NUMBERS = new Set(['integer', 'decimal']);
const STATUSES = new Set(['status', 'select']);

/** Things that can run out (ADR 0049) and values taken from a link (ADR 0050) name fields that must exist and fit. */
export function linkIssues(components: ReadonlyMap<string, ResolvedComponent>): Issue[] {
  const fields = fieldsByObject(components);
  const out: Issue[] = [];
  const refuse = (componentId: string, problem: string): void => {
    out.push({ severity: 'error', code: 'BROKEN_REFERENCE', componentId, message: `${componentId} ${problem}` });
  };
  for (const c of components.values()) {
    if (c.type === 'object') {
      const capacity = capacitySchema.safeParse(c.props['capacity']);
      if (capacity.success) for (const p of capacityProblems(capacity.data, fields, String(c.props['key']))) refuse(c.id, p);
    } else if (c.type === 'field' && typeof c.props['fillFrom'] === 'string') {
      const problem = fillProblem(c.props['fillFrom'], fields, String(c.props['object']), String(c.props['type']));
      if (problem !== undefined) refuse(c.id, problem);
    }
  }
  return out;
}

function capacityProblems(c: Capacity, fields: Fields, object: string): string[] {
  const own = fields(object);
  const out: string[] = [];
  const target = linkTarget(own, c.resource);
  if (target === undefined) out.push(`takes from "${c.resource}", which is not a link of ${object}`);
  else if (c.limit !== undefined && !NUMBERS.has(fields(target).get(c.limit)?.type ?? ''))
    out.push(`has its limit in "${c.limit}", which is not a number of ${target}`);
  if (c.quantity !== undefined && !NUMBERS.has(own.get(c.quantity)?.type ?? ''))
    out.push(`takes "${c.quantity}", which is not a number of ${object}`);
  const links = [c.from, c.to, c.while?.field ?? ''].filter((path) => path.includes('.')).map((path) => path.split('.')[0]);
  if (new Set(links).size > 1) out.push('reads its period and status through different links; use one');
  const typeAt = (path: string): string | undefined => {
    const [first = '', second] = path.split('.');
    return second === undefined ? own.get(first)?.type : fields(linkTarget(own, first) ?? '').get(second)?.type;
  };
  const from = typeAt(c.from);
  if ((from !== 'date' && from !== 'datetime') || typeAt(c.to) !== from)
    out.push(`needs a period from "${c.from}" to "${c.to}": two dates, or two date-times`);
  if (c.while && !STATUSES.has(typeAt(c.while.field) ?? '')) out.push(`counts by "${c.while.field}", which is not a status or a choice`);
  if (c.openWhile?.some((s) => c.while?.in.includes(s) !== true) === true) out.push('stays open in a status in which it does not count');
  return out;
}

function fillProblem(from: string, fields: Fields, object: string, type: string): string | undefined {
  const [link = '', source = ''] = from.split('.');
  const target = linkTarget(fields(object), link);
  if (target === undefined) return `is filled through "${link}", which is not a link of ${object}`;
  const found = fields(target).get(source)?.type;
  if (found === undefined) return `is filled from "${source}", which ${target} does not have`;
  return found === type ? undefined : `holds ${type}, and "${source}" of ${target} holds ${found}`;
}

const linkTarget = (fields: ReadonlyMap<string, Field>, key: string): string | undefined => {
  const f = fields.get(key);
  return f?.type === 'relation' ? f.target : undefined;
};

function fieldsByObject(components: ReadonlyMap<string, ResolvedComponent>): Fields {
  const all = new Map<string, Map<string, Field>>();
  for (const { type, props } of components.values()) {
    if (type !== 'field') continue;
    const object = String(props['object']);
    const fields = all.get(object) ?? new Map<string, Field>();
    const target = props['target'];
    fields.set(String(props['key']), { type: String(props['type']), ...(typeof target === 'string' ? { target } : {}) });
    all.set(object, fields);
  }
  return (object) => all.get(object) ?? new Map<string, Field>();
}
