import type { FieldProps } from './metadata/objects';
import {
  countsField,
  type InterfaceCell,
  type InterfaceManifest,
  type InterfaceNeed,
  type InterfaceRow,
  type InterfaceState,
  type InterfaceUse,
} from './interface';
import { factOf, rulesFor } from './interface-rules';

/** What is being chosen: like what is saved, but the object may still be open. */
export type InterfaceDraft = Omit<InterfaceUse, 'object'> & { readonly object: string | undefined };

/** A record, as far as an interface looks at it. */
interface RecordValues {
  readonly id: string;
  readonly values: Readonly<Record<string, unknown>>;
}

/** The workspace's side of an interface: its fields, and how it writes a value. */
export interface InterfaceSource {
  field(object: string, key: string): FieldProps | undefined;
  say(field: FieldProps, value: unknown): string;
}

const text = (v: unknown): string =>
  typeof v === 'string'
    ? v
    : typeof v === 'number' || typeof v === 'boolean'
      ? String(v)
      : v === null || v === undefined
        ? ''
        : JSON.stringify(v);

const photoIds = (v: unknown): string[] => (Array.isArray(v) ? (v as { id: string }[]).map((x) => x.id) : []);

function cell(need: InterfaceNeed, f: FieldProps, is: string | undefined, v: unknown): InterfaceCell {
  if (need.type === 'state') return text(v) === (is ?? '');
  if (need.type === 'photos') return photoIds(v);
  if (v === null || v === undefined || v === '') return null;
  if (need.type === 'number' || need.type === 'money') {
    const n = Number(factOf(v));
    return factOf(v) !== '' && Number.isFinite(n) ? n : null;
  }
  if (need.type === 'date') return text(v).slice(0, 10);
  return f.options?.find((o) => o.id === v)?.label ?? text(v);
}

/**
 * Records as the interface sees them: only what it asked for, under its own names, the fields the
 * workspace chose to show, and the values its rules look at. Hidden ones are left out here.
 */
export function interfaceRows(
  from: InterfaceSource,
  m: InterfaceManifest,
  d: InterfaceDraft,
  records: readonly RecordValues[],
): InterfaceRow[] {
  const object = d.object ?? '';
  const matched = Object.entries(m.needs).flatMap(([k, need]) => {
    const at = d.fields[k];
    const f = at ? from.field(object, at.field) : undefined;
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
            const f = from.field(object, k);
            return f ? [[k, from.say(f, r.values[k])]] : [];
          }),
        ),
        labels: said.flatMap((x) => (x.do === 'label' && x.with !== undefined ? [x.with] : [])),
        facts: Object.fromEntries([...looked].map((k) => [k, facts[k] ?? ''])),
      },
    ];
  });
}

/** What others already have, of answers only one person can have together. Nothing else of those records is passed on. */
export function interfaceTaken(
  from: Pick<InterfaceSource, 'field'>,
  m: InterfaceManifest,
  d: InterfaceDraft,
  kept: readonly RecordValues[],
): Record<string, string>[] {
  const { saves } = d;
  if (!saves || !m.sends?.once) return [];
  const { once, fields } = m.sends;
  if (once.some((k) => saves.fields[k] === undefined)) return [];
  return kept.map((r) =>
    Object.fromEntries(
      once.map((k) => {
        const key = saves.fields[k] ?? '';
        const v = factOf(r.values[key]);
        const f = from.field(saves.object, key);
        return [k, fields[k]?.type === 'row' ? v : (f?.options?.find((o) => o.id === v)?.label ?? v)];
      }),
    ),
  );
}

/** The object and the date field that say from when others' answers matter, for an answer only one person can have. */
export function keptFrom(
  from: Pick<InterfaceSource, 'field'>,
  m: InterfaceManifest,
  d: InterfaceDraft,
): { readonly object: string; readonly day?: string } | undefined {
  const { saves } = d;
  if (!saves || !m.sends?.once || m.sends.once.some((k) => saves.fields[k] === undefined)) return undefined;
  const day = saves.fields[Object.entries(m.sends.fields).find(([, f]) => f.type === 'date')?.[0] ?? ''];
  return { object: saves.object, ...(day !== undefined && from.field(saves.object, day)?.type === 'date' ? { day } : {}) };
}

/** What a page is given of the workspace: everything but how it looks to the person in front of it. */
export type InterfaceContent = Omit<InterfaceState, 'formats' | 'theme' | 'fitting'>;

export function interfaceContent(
  from: InterfaceSource,
  m: InterfaceManifest,
  d: InterfaceDraft,
  o: {
    readonly client: string;
    readonly about: { readonly labelSingular: string; readonly labelPlural: string } | undefined;
    readonly records: readonly RecordValues[];
    /** Records that others' answers are kept in. */
    readonly kept: readonly RecordValues[];
    readonly currency: string;
    readonly today: string;
  },
): InterfaceContent {
  const field = (k: string): FieldProps | undefined => from.field(d.object ?? '', d.fields[k]?.field ?? '');
  const counts = countsField(m, d);
  return {
    client: o.client,
    rows: interfaceRows(from, m, d, o.records),
    options: d.options,
    fitted: Object.keys(d.fields),
    names: Object.fromEntries(
      Object.keys(m.needs).flatMap((k) => {
        const f = field(k);
        return f ? [[k, f.label]] : [];
      }),
    ),
    noun: { one: o.about?.labelSingular ?? m.one, many: o.about?.labelPlural ?? m.one },
    extra: d.extra.flatMap((key) => {
      const f = from.field(d.object ?? '', key);
      return f ? [{ key, label: f.label, number: f.type === 'integer' || f.type === 'decimal' }] : [];
    }),
    rules: d.rules.filter((r) => r.on === 'added' || r.on === 'total'),
    ...(counts !== undefined ? { counts } : {}),
    taken: interfaceTaken(from, m, d, o.kept),
    choices: Object.fromEntries(
      Object.entries(m.needs).flatMap(([k, n]) => (n.type === 'choice' ? [[k, (field(k)?.options ?? []).map((x) => x.label)]] : [])),
    ),
    currency:
      Object.keys(m.needs)
        .map((k) => field(k)?.currency)
        .find((c) => c !== undefined) ?? o.currency,
    today: o.today,
  };
}
