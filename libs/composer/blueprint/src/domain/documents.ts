import { documentProblems, documentPropsSchema, type DocumentProps } from '@ew/shared/contracts';
import type { BlueprintDocument } from './blueprint';
import type { Setup } from './setup';

export function compileDocument(d: BlueprintDocument, setup: Setup): DocumentProps | undefined {
  const where = `Document "${d.name}"`;
  const o = setup.object(d.of, where);
  if (!o) return undefined;
  const status = o.fields.find((f) => f.type === 'status');
  const stages = (d.stages ?? []).flatMap((name) => {
    const hit = status?.options.find((x) => x.label === name) ?? status?.options.find((x) => x.label.toLowerCase() === name.toLowerCase());
    if (!hit) setup.problem(where, `${o.name} has no stage "${name}"`);
    return hit ? [hit.id] : [];
  });
  const field = (name: string) => {
    const found = setup.field(o, name, where, 2);
    return found ? [{ field: found.path }] : [];
  };
  const to = d.to !== undefined ? setup.field(o, d.to, where, 2) : undefined;
  const reader = setup.byKey(to?.field.target);
  const tables = (d.tables ?? []).flatMap((t) => {
    const lines = setup.object(t.of, where);
    const via = lines && setup.linkBetween(lines, o, where);
    if (!lines || !via) return [];
    const columns = t.columns.flatMap((name) => {
      const f = setup.field(lines, name, where, 0);
      return f && f.field.key !== via.key ? [{ field: f.field.key }] : [];
    });
    return columns.length > 0 ? [{ object: lines.key, via: via.key, columns }] : [];
  });
  const [lines, ...moreLines] = tables;
  const fields = (d.fields ?? []).flatMap(field);
  const totals = (d.totals ?? []).flatMap((name) => {
    const f = setup.field(o, name, where, 0);
    return f ? [{ field: f.field.key }] : [];
  });
  const made = documentPropsSchema.safeParse({
    name: d.name,
    object: o.key,
    ...(stages.length > 0 ? { stages } : {}),
    ...(to
      ? {
          party: {
            field: to.path,
            fields: (d.toFields ?? []).flatMap((name) => {
              const f = reader && setup.field(reader, name, where, 0);
              return f ? [f.field.key] : [];
            }),
          },
        }
      : {}),
    ...(fields.length > 0 ? { fields } : {}),
    ...(lines ? { lines } : {}),
    ...(moreLines.length > 0 ? { moreLines } : {}),
    ...(totals.length > 0 ? { totals } : {}),
    ...(d.notes ? { notes: d.notes.map((text) => ({ text })) } : {}),
    ...(d.signatures ? { signatures: d.signatures } : {}),
  });
  if (!made.success) {
    setup.problem(where, made.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '));
    return undefined;
  }
  const found = documentProblems(made.data, {
    fieldsOf: (key) => (setup.byKey(key) ? setup.fieldsOf(key) : undefined),
    stagesOf: (key) =>
      new Set(
        setup
          .byKey(key)
          ?.fields.find((f) => f.type === 'status')
          ?.options.map((x) => x.id),
      ),
  });
  for (const p of found) setup.problem(where, p);
  return found.length === 0 ? made.data : undefined;
}
