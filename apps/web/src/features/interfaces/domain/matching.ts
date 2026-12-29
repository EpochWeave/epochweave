import {
  needTakes,
  sendFits,
  type FieldProps,
  type InterfaceCell,
  type InterfaceManifest,
  type InterfaceNeed,
  type InterfaceRow,
  type InterfaceUse,
} from '@ew/shared/contracts';
import type { RecordJson } from '../../../shared/format/values';
import { asText } from '../../../shared/format/values';
import type { WorkspaceMeta } from '../../../shared/metadata/metadata';

/** What a person is choosing: like what is saved, but the objects may still be open. */
export type Draft = Omit<InterfaceUse, 'object'> & { readonly object: string | undefined };

const words = (f: FieldProps): string[] =>
  `${f.key.replace(/([A-Z])/g, ' $1')} ${f.label}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** How well a field's name answers to the words an interface gives: 0 when no word fits, earlier words more. */
function likeness(f: FieldProps, like: readonly string[] = []): number {
  const own = words(f);
  const at = like.findIndex((w) => own.some((o) => o === w || (w.length > 2 && o.startsWith(w))));
  return at < 0 ? 0 : 20 - at;
}

/** The value of a field that most likely means yes: a choice with a fitting name, else being empty. */
export function guessYes(need: Pick<InterfaceNeed, 'yes'>, f: FieldProps): string {
  if (f.type === 'boolean') return 'true';
  const said = (o: { id: string; label: string }): string => `${o.id} ${o.label}`.toLowerCase();
  const byName = f.options?.find((o) => need.yes?.some((w) => said(o).includes(w)));
  return byName?.id ?? f.options?.[0]?.id ?? '';
}

/** The best field for each thing asked for, each used once. Needs and answers with no fitting name stay open. */
function assign(
  asked: readonly (readonly [string, readonly string[] | undefined, (f: FieldProps) => boolean])[],
  fields: readonly FieldProps[],
): Map<string, FieldProps> {
  const out = new Map<string, FieldProps>();
  const pairs = asked
    .flatMap(([key, like, fits]) => fields.filter(fits).map((f) => ({ key, f, score: likeness(f, like) })))
    .filter((p) => p.score > 0)
    .sort((a, b) => b.score - a.score);
  const used = new Set<string>();
  for (const p of pairs) {
    if (out.has(p.key) || used.has(p.f.key)) continue;
    out.set(p.key, p.f);
    used.add(p.f.key);
  }
  return out;
}

const fieldsOf = (meta: WorkspaceMeta, object: string): FieldProps[] => meta.fields(object).map((f) => f.props);

export function guessFields(meta: WorkspaceMeta, m: InterfaceManifest, object: string): InterfaceUse['fields'] {
  const found = assign(
    Object.entries(m.needs).map(([k, n]) => [k, n.like, (f) => needTakes(n, f)] as const),
    fieldsOf(meta, object),
  );
  return Object.fromEntries(
    [...found].map(([k, f]) => {
      const need = m.needs[k];
      return [k, { field: f.key, ...(need?.type === 'state' ? { is: guessYes(need, f) } : {}) }];
    }),
  );
}

/** Where an answer is kept: a link to the record it is about first, then fields by name. */
export function guessSaves(meta: WorkspaceMeta, m: InterfaceManifest, object: string, about: string | undefined): Record<string, string> {
  const sends = Object.entries(m.sends?.fields ?? {});
  const fields = fieldsOf(meta, object);
  const link = fields.find((f) => f.type === 'relation' && f.target === about);
  const row = sends.find(([, s]) => s.type === 'row')?.[0];
  const linked = link !== undefined && row !== undefined ? { [row]: link.key } : {};
  const rest = assign(
    sends.filter(([k]) => !(k in linked)).map(([k, s]) => [k, s.like, (f) => sendFits(s.type, f) && f.type !== 'relation'] as const),
    fields,
  );
  return { ...linked, ...Object.fromEntries([...rest].map(([k, f]) => [k, f.key])) };
}

/** A first guess from names and kinds, for a person to check. */
export function firstGuess(meta: WorkspaceMeta, m: InterfaceManifest): Draft {
  const best = <T extends object>(by: (object: string) => T): readonly [string, T] | undefined =>
    meta
      .objects()
      .map((o) => [o.props.key, by(o.props.key)] as const)
      .sort((a, b) => Object.keys(b[1]).length - Object.keys(a[1]).length)[0];
  const main = best((o) => guessFields(meta, m, o));
  const object = main && Object.keys(main[1]).length > 0 ? main[0] : undefined;
  const kept = m.sends ? best((o) => (o === object ? {} : guessSaves(meta, m, o, object))) : undefined;
  return {
    key: m.key,
    version: m.version,
    object,
    fields: object !== undefined && main ? main[1] : {},
    options: Object.fromEntries(Object.entries(m.options).map(([k, o]) => [k, o.start])),
    ...(kept && Object.keys(kept[1]).length > 1 ? { saves: { object: kept[0], fields: kept[1] } } : {}),
  };
}

/** A draft moved to another version: what the new one no longer has is dropped, its new choices start as it says. */
export function moveTo(d: Draft, m: InterfaceManifest): Draft {
  const { saves, ...rest } = d;
  const sent = m.sends?.fields ?? {};
  return {
    ...rest,
    version: m.version,
    fields: Object.fromEntries(Object.entries(d.fields).filter(([k]) => k in m.needs)),
    options: Object.fromEntries(Object.entries(m.options).map(([k, o]) => [k, d.options[k] ?? o.start])),
    ...(saves ? { saves: { ...saves, fields: Object.fromEntries(Object.entries(saves.fields).filter(([k]) => k in sent)) } } : {}),
  };
}

const ordered = (v: unknown): unknown =>
  typeof v !== 'object' || v === null
    ? v
    : Object.entries(v)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, x]) => [k, ordered(x)]);

/** Whether two choices are the same, whatever order they were made in. */
export const sameUse = (a: Draft, b: Draft): boolean => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));

function cell(need: InterfaceNeed, f: FieldProps, is: string | undefined, v: unknown): InterfaceCell {
  if (need.type === 'state') return asText(v) === (is ?? '');
  if (v === null || v === undefined || v === '') return null;
  if (need.type === 'number' || need.type === 'money') {
    const n = Number(typeof v === 'object' ? (v as { amount?: unknown }).amount : v);
    return Number.isFinite(n) ? n : null;
  }
  if (need.type === 'date') return asText(v).slice(0, 10);
  return f.options?.find((o) => o.id === v)?.label ?? asText(v);
}

/** Records as the interface sees them: only what it asked for, under its own names. */
export function rowsFor(meta: WorkspaceMeta, m: InterfaceManifest, d: Draft, records: readonly RecordJson[]): InterfaceRow[] {
  const object = d.object ?? '';
  const matched = Object.entries(m.needs).flatMap(([k, need]) => {
    const at = d.fields[k];
    const f = at ? meta.field(object, at.field)?.props : undefined;
    return f ? [{ k, need, f, is: at?.is }] : [];
  });
  return records.map((r) => {
    const cells = matched.flatMap(({ k, need, f, is }) => {
      const v = cell(need, f, is, r.values[f.key]);
      return v === null ? [] : [[k, v] as const];
    });
    return { ...Object.fromEntries(cells), id: r.id };
  });
}

/** What people sent, as a new record. The interface is not trusted: only matched answers, and only a place it was shown. */
export function recordFor(
  meta: WorkspaceMeta,
  m: InterfaceManifest,
  d: Draft,
  sent: Readonly<Record<string, string>>,
  shown: ReadonlyMap<string, string>,
): { readonly object: string; readonly values: Record<string, unknown> } {
  if (!d.saves) throw new Error('Nobody has chosen where this is kept yet.');
  const { object } = d.saves;
  const values: Record<string, unknown> = {};
  for (const [k, field] of Object.entries(d.saves.fields)) {
    const v = sent[k];
    if (v === undefined || v === '') continue;
    if (m.sends?.fields[k]?.type !== 'row') {
      values[field] = v;
      continue;
    }
    const title = shown.get(v);
    if (title === undefined) throw new Error('That is not on the page any more.');
    values[field] = meta.field(object, field)?.props.type === 'relation' ? v : title;
  }
  return { object, values };
}
