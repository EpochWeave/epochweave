import { asText, type RecordJson } from '../format/values';
import type { WorkspaceMeta } from './metadata';

/** What a record is called: its title field, or what it is and where it stands while it has none. */
export function recordTitle(meta: WorkspaceMeta, r: RecordJson): string {
  const t = meta.titleField(r.object);
  const v = t ? r.values[t.props.key] : undefined;
  const text = asText(v);
  if (text) return text;
  // Not named yet (a draft that gets its number when posted): say what it is and where it stands.
  const flow = meta.flows(r.object)[0];
  const state = flow ? r.values[flow.props.field] : undefined;
  const label = typeof state === 'string' ? flow?.props.states[state]?.label : undefined;
  const kind = meta.object(r.object)?.props.labelSingular.toLowerCase();
  return label !== undefined && kind !== undefined ? `${label} ${kind}` : 'Untitled';
}
