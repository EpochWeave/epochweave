import {
  countsField,
  factOf,
  lineTakes,
  LINE_PARTS,
  needTakes,
  rulesFor,
  sendFits,
  type FieldProps,
  type InterfaceCell,
  type InterfaceManifest,
  type InterfaceNeed,
  type InterfaceRow,
  type InterfaceRule,
  type LinePart,
  type InterfaceUse,
} from '@ew/shared/contracts';
import type { RecordJson } from '../../../shared/format/values';
import { asText, displayValue } from '../../../shared/format/values';
import { filesOf } from '../../../shared/format/files';
import { filledByPlatform, type WorkspaceMeta } from '../../../shared/metadata/metadata';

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

/** The fields an answer can be kept in: one the platform works out or numbers would not hold it. */
export const keepsIn = (meta: WorkspaceMeta, object: string): FieldProps[] => {
  const calculated = meta.calculatedFields(object);
  return fieldsOf(meta, object).filter((f) => !calculated.has(f.key) && !filledByPlatform(f));
};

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
  const fields = keepsIn(meta, object);
  const link = fields.find((f) => f.type === 'relation' && f.target === about);
  const row = sends.find(([, s]) => s.type === 'row')?.[0];
  const linked = link !== undefined && row !== undefined ? { [row]: link.key } : {};
  const rest = assign(
    sends.filter(([k]) => !(k in linked)).map(([k, s]) => [k, s.like, (f) => sendFits(s.type, f) && f.type !== 'relation'] as const),
    fields,
  );
  return { ...linked, ...Object.fromEntries([...rest].map(([k, f]) => [k, f.key])) };
}

const LINE_LIKE: Record<Exclude<LinePart, 'item'>, readonly string[]> = {
  quantity: ['quantity', 'qty', 'count', 'pieces'],
  price: ['price', 'rate', 'each'],
  amount: ['amount', 'total', 'sum'],
};

/** Records that are lines of an order: they link to it and to the item. */
export function guessLines(
  meta: WorkspaceMeta,
  m: InterfaceManifest,
  order: string,
  about: string | undefined,
): NonNullable<InterfaceUse['saves']>['lines'] {
  if (!m.sends?.order || about === undefined) return undefined;
  for (const o of meta.objects()) {
    const fields = keepsIn(meta, o.props.key);
    const parent = fields.find((f) => f.type === 'relation' && f.target === order);
    const item = fields.find((f) => f.type === 'relation' && f.target === about);
    if (!parent || !item) continue;
    const rest = assign(
      (Object.keys(LINE_LIKE) as (keyof typeof LINE_LIKE)[]).map((p) => [p, LINE_LIKE[p], (f) => lineTakes(p, f)] as const),
      fields,
    );
    return {
      object: o.props.key,
      parent: parent.key,
      fields: { item: item.key, ...Object.fromEntries([...rest].map(([p, f]) => [p, f.key])) },
    };
  }
  return undefined;
}
export const LINE_NAMES: Record<LinePart, string> = { item: 'Item', quantity: 'Quantity', price: 'Price of one', amount: 'Amount' };
export const LINE_ORDER = Object.keys(LINE_PARTS) as LinePart[];

/** The rules an interface starts with, about the workspace's own fields. One about a need nobody matched is left out. */
export function startRules(m: InterfaceManifest, fields: InterfaceUse['fields']): InterfaceRule[] {
  const own = (name: string): string | undefined => (name.startsWith('need:') ? fields[name.slice('need:'.length)]?.field : name);
  return (m.rules?.start ?? []).flatMap((r, i) => {
    const { if: about, field, ...rest } = r;
    const on = about && own(about.field);
    const changes = field !== undefined ? own(field) : undefined;
    if ((about && on === undefined) || (field !== undefined && changes === undefined)) return [];
    return [
      {
        ...rest,
        id: `start${String(i + 1)}`,
        ...(about && on !== undefined ? { if: { ...about, field: on } } : {}),
        ...(changes !== undefined ? { field: changes } : {}),
      },
    ];
  });
}

/** Match a need to another field. Rules that looked at the old one look at the new one. */
export function rematch(d: Draft, need: string, to: InterfaceUse['fields'][string] | undefined): Draft {
  const { [need]: old, ...rest } = d.fields;
  const swap = <T extends string | undefined>(k: T): T | string => (to && old && k === old.field ? to.field : k);
  return {
    ...d,
    fields: to ? { ...rest, [need]: to } : rest,
    extra: d.extra.filter((k) => k !== to?.field),
    rules: d.rules.map((r) => ({
      ...r,
      ...(r.if ? { if: { ...r.if, field: swap(r.if.field) } } : {}),
      ...(r.field !== undefined ? { field: swap(r.field) } : {}),
    })),
  };
}

/** A draft that shows another object: matched and ruled anew, with the same choices. */
export function showing(meta: WorkspaceMeta, m: InterfaceManifest, d: Draft, object: string): Draft {
  const { saves: _old, ...rest } = d;
  const fields = guessFields(meta, m, object);
  const saves = guessKept(meta, m, object);
  return { ...rest, object, fields, extra: [], rules: startRules(m, fields), ...(saves ? { saves } : {}) };
}

/** Where answers are kept, with the lines of an order when there are records for them. */
export function keptIn(
  meta: WorkspaceMeta,
  m: InterfaceManifest,
  object: string,
  about: string | undefined,
): NonNullable<InterfaceUse['saves']> {
  const lines = guessLines(meta, m, object, about);
  return { object, fields: guessSaves(meta, m, object, about), ...(lines ? { lines } : {}) };
}

/** The object that best takes what people send: the most answers, and lines count for the most. */
function guessKept(meta: WorkspaceMeta, m: InterfaceManifest, about: string | undefined): InterfaceUse['saves'] {
  if (!m.sends) return undefined;
  const all = meta
    .objects()
    .filter((o) => o.props.key !== about)
    .map((o) => {
      const kept = keptIn(meta, m, o.props.key, about);
      return { kept, score: Object.keys(kept.fields).length + (kept.lines ? 10 : 0) };
    })
    .sort((a, b) => b.score - a.score);
  return all[0] && all[0].score > 1 ? all[0].kept : undefined;
}

/** A first guess from names and kinds, for a person to check. */
export function firstGuess(meta: WorkspaceMeta, m: InterfaceManifest): Draft {
  const empty: Draft = {
    key: m.key,
    version: m.version,
    object: undefined,
    fields: {},
    options: Object.fromEntries(Object.entries(m.options).map(([k, o]) => [k, o.start])),
    extra: [],
    rules: [],
  };
  const best = meta
    .objects()
    .map((o) => ({ object: o.props.key, found: Object.keys(guessFields(meta, m, o.props.key)).length }))
    .sort((a, b) => b.found - a.found)[0];
  return best && best.found > 0 ? showing(meta, m, empty, best.object) : empty;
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
    rules: d.rules.filter((r) => m.rules && r.on in m.rules.when),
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
  if (need.type === 'photos') return filesOf(v).map((x) => x.id);
  if (v === null || v === undefined || v === '') return null;
  if (need.type === 'number' || need.type === 'money') {
    const n = Number(factOf(v));
    return factOf(v) !== '' && Number.isFinite(n) ? n : null;
  }
  if (need.type === 'date') return asText(v).slice(0, 10);
  return f.options?.find((o) => o.id === v)?.label ?? asText(v);
}

/**
 * Records as the interface sees them: only what it asked for, under its own names, the fields the
 * workspace chose to show, and the values its rules look at. Hidden ones are left out here.
 */
export function rowsFor(
  meta: WorkspaceMeta,
  m: InterfaceManifest,
  d: Draft,
  records: readonly RecordJson[],
  timeZone: string,
): InterfaceRow[] {
  const object = d.object ?? '';
  const fieldOf = (key: string): FieldProps | undefined => meta.field(object, key)?.props;
  const matched = Object.entries(m.needs).flatMap(([k, need]) => {
    const at = d.fields[k];
    const f = at ? fieldOf(at.field) : undefined;
    return f ? [{ k, need, f, is: at?.is }] : [];
  });
  const counts = countsField(m, d);
  // Rules about sending run on the platform, so the page is not told what they look at.
  const looked = new Set(
    d.rules.flatMap((r) => (r.on === 'shown' || r.on === 'sent' || !r.if || r.if.field.startsWith('~') ? [] : [r.if.field])),
  );
  if (counts !== undefined) looked.add(counts);
  return records.flatMap((r) => {
    const facts = Object.fromEntries(Object.entries(r.values).map(([k, v]) => [k, factOf(v)]));
    const said = rulesFor(d.rules, 'shown', facts);
    if (said.some((x) => x.do === 'hide')) return [];
    const cells = matched.flatMap(({ k, need, f, is }) => {
      const v = cell(need, f, is, r.values[f.key]);
      return v === null ? [] : [[k, v] as const];
    });
    return [
      {
        id: r.id,
        cells: Object.fromEntries(cells),
        extra: Object.fromEntries(
          d.extra.flatMap((k) => {
            const f = fieldOf(k);
            return f ? [[k, displayValue(f, r.values[k], { timeZone })]] : [];
          }),
        ),
        labels: said.flatMap((x) => (x.do === 'label' && x.with !== undefined ? [x.with] : [])),
        facts: Object.fromEntries([...looked].map((k) => [k, facts[k] ?? ''])),
      },
    ];
  });
}

/** What others already have, of answers only one person can have together. Nothing else of those records is passed on. */
export function takenFrom(meta: WorkspaceMeta, m: InterfaceManifest, d: Draft, kept: readonly RecordJson[]): Record<string, string>[] {
  const { saves } = d;
  if (!saves || !m.sends?.once) return [];
  const { once, fields } = m.sends;
  if (once.some((k) => saves.fields[k] === undefined)) return [];
  return kept.map((r) =>
    Object.fromEntries(
      once.map((k) => {
        const key = saves.fields[k] ?? '';
        const v = factOf(r.values[key]);
        const f = meta.field(saves.object, key)?.props;
        return [k, fields[k]?.type === 'row' ? v : (f?.options?.find((o) => o.id === v)?.label ?? v)];
      }),
    ),
  );
}
