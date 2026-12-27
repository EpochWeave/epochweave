import {
  documentProblems,
  documentPropsSchema,
  fieldPropsSchema,
  flowPropsSchema,
  type DocumentSetup,
  type FieldProps,
} from '@ew/shared/contracts';
import type { ResolvedComponent } from '@ew/platform/layering';
import type { Issue } from './report';

type Components = ReadonlyMap<string, ResolvedComponent>;

/** Documents name objects, fields and stages that exist (ADR 0047). */
export function documentIssues(components: Components): Issue[] {
  const documents = [...components.values()].filter((c) => c.type === 'document');
  if (documents.length === 0) return [];
  const setup = documentSetup(components);
  return documents.flatMap((c) => {
    const parsed = documentPropsSchema.safeParse(c.props);
    if (!parsed.success) return []; // propsIssues reports it
    return documentProblems(parsed.data, setup).map((problem): Issue => ({
      severity: 'error',
      code: 'BROKEN_REFERENCE',
      componentId: c.id,
      message: `The document "${parsed.data.name}" ${problem}`,
    }));
  });
}

/** What a workspace has for documents to name. */
export function documentSetup(components: Components): DocumentSetup {
  const fields = new Map<string, FieldProps[]>();
  const stages = new Map<string, Set<string>>();
  for (const c of components.values()) {
    if (c.type === 'object') fields.set(String(c.props['key']), []);
  }
  for (const c of components.values()) {
    if (c.type === 'field') {
      const f = fieldPropsSchema.safeParse(c.props);
      if (f.success) fields.get(f.data.object)?.push(f.data);
    } else if (c.type === 'flow') {
      const f = flowPropsSchema.safeParse(c.props);
      if (f.success) stages.set(f.data.object, new Set([...(stages.get(f.data.object) ?? []), ...Object.keys(f.data.states)]));
    }
  }
  return { fieldsOf: (o) => fields.get(o), stagesOf: (o) => stages.get(o) ?? new Set() };
}
