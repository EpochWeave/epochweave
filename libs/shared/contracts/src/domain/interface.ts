/**
 * Interfaces (ADR 0051): what people see and use, written in React, published on its own and matched
 * to a workspace's objects when it is used. The manifest says what an interface needs and offers;
 * the workspace's choices are kept on a screen.
 */
import { z } from 'zod';
import type { DisplayFormats } from './display';
import { identSchema, objectKeySchema } from './metadata/names';
import { interfaceRuleSchema, RULE_ACTIONS, RULE_EVENTS, RULE_OPS, type InterfaceRule } from './interface-rules';
import type { FieldProps, FieldType } from './metadata/objects';

const word = z.string().min(1).max(120);
const partKey = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/, 'is a short name in letters and digits');

export const interfaceKeySchema = z
  .string()
  .max(80)
  .regex(/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/, 'is a publisher and a name, like acme.building');

/** What a need takes. `state` is yes or no: whether a field has one value, or is empty. */
export const INTERFACE_NEED_TYPES = ['text', 'number', 'money', 'choice', 'date', 'state', 'photos'] as const;
export type InterfaceNeedType = (typeof INTERFACE_NEED_TYPES)[number];

export const interfaceNeedSchema = z
  .object({
    label: word,
    type: z.enum(INTERFACE_NEED_TYPES),
    optional: z.boolean().optional(),
    hint: word.optional(),
    /** Words that suggest which field it is, for the first guess. */
    like: z.array(z.string().min(1).max(30)).max(20).optional(),
    /** number: how many are left. What is already in the order counts as gone. */
    counts: z.boolean().optional(),
    /** state: words that suggest which value means yes. */
    yes: z.array(z.string().min(1).max(30)).max(20).optional(),
  })
  .strict();
export type InterfaceNeed = z.infer<typeof interfaceNeedSchema>;

export const interfaceOptionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('words'), label: word, start: z.string().max(200) }).strict(),
  /** Several short words, kept as one text with commas between them. */
  z.object({ kind: z.literal('list'), label: word, start: z.string().max(200) }).strict(),
  z.object({ kind: z.literal('switch'), label: word, start: z.boolean() }).strict(),
  z
    .object({
      kind: z.literal('choice'),
      label: word,
      choices: z.record(partKey, word),
      start: partKey,
      /** A small picture of what each choice looks like. */
      drawn: z.record(partKey, z.enum(['grid', 'names', 'rows', 'split'])).optional(),
    })
    .strict(),
]);
export type InterfaceOption = z.infer<typeof interfaceOptionSchema>;

/**
 * What people send back. `row` is the record they picked. `total` and `items` are worked out by the
 * platform from the order; an interface cannot send them.
 */
export const INTERFACE_SEND_TYPES = ['row', 'text', 'phone', 'date', 'time', 'choice', 'total', 'items'] as const;
export type InterfaceSendType = (typeof INTERFACE_SEND_TYPES)[number];
/** What a line of an order keeps, when each line is a record of its own. */
export const LINE_PARTS = { item: 'row', quantity: 'number', price: 'money', amount: 'money' } as const;
export type LinePart = keyof typeof LINE_PARTS;

export const interfaceManifestSchema = z
  .object({
    key: interfaceKeySchema,
    name: word,
    version: z.string().regex(/^\d+\.\d+\.\d+$/, 'is a version like 1.2.0'),
    summary: z.string().min(1).max(200),
    /** What one record is called when nothing better is known. */
    one: word,
    needs: z.record(partKey, interfaceNeedSchema).refine((n) => Object.keys(n).length > 0 && Object.keys(n).length <= 30),
    options: z.record(partKey, interfaceOptionSchema).default({}),
    sends: z
      .object({
        label: word,
        fields: z.record(
          partKey,
          z
            .object({
              label: word,
              type: z.enum(INTERFACE_SEND_TYPES),
              like: z.array(z.string().max(30)).optional(),
              /** choice: the `list` option that holds its words. */
              from: partKey.optional(),
            })
            .strict(),
        ),
        /** People send an order: records with a quantity each. The need that is the price of one. */
        order: z.object({ price: partKey }).strict().optional(),
        /** Answers that only one person can have together, such as a place, a day and a time. */
        once: z.array(partKey).min(1).max(5).optional(),
      })
      .strict()
      .optional(),
    /** What rules can be about, in this interface's words, and those it starts with. */
    rules: z
      .object({
        when: z.partialRecord(z.enum(RULE_EVENTS), word),
        start: z
          .array(
            interfaceRuleSchema
              .omit({ id: true })
              /** Conditions name a need as "need:stock"; the workspace's own field takes its place. */
              .extend({
                field: z.string().max(60).optional(),
                if: z
                  .object({ field: z.string().max(60), op: z.enum(RULE_OPS), value: z.string().max(200) })
                  .strict()
                  .optional(),
              }),
          )
          .max(20)
          .default([]),
      })
      .strict()
      .optional(),
  })
  .strict();
export type InterfaceManifest = z.infer<typeof interfaceManifestSchema>;
/** A manifest as its developer writes it. */
export type InterfaceManifestInput = z.input<typeof interfaceManifestSchema>;

/** How a workspace uses an interface: its objects and fields, its choices and where answers are saved. */
export const interfaceUseSchema = z
  .object({
    key: interfaceKeySchema,
    version: z.string().regex(/^\d+\.\d+\.\d+$/),
    object: objectKeySchema,
    fields: z.record(
      partKey,
      z.object({ field: identSchema, /** state: the value that means yes; "" is empty. */ is: z.string().max(200).optional() }).strict(),
    ),
    options: z.record(partKey, z.union([z.string().max(200), z.boolean()])).default({}),
    saves: z
      .object({
        object: objectKeySchema,
        fields: z.record(partKey, identSchema),
        /** Each line of the order as a record of its own, linked to the order. */
        lines: z
          .object({
            object: objectKeySchema,
            parent: identSchema,
            fields: z.partialRecord(z.enum(['item', 'quantity', 'price', 'amount']), identSchema),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    /** Other fields to show, in order. */
    extra: z.array(identSchema).max(12).default([]),
    rules: z.array(interfaceRuleSchema).max(40).default([]),
  })
  .strict();
export type InterfaceUse = z.infer<typeof interfaceUseSchema>;

/** Needs that are not matched yet; an interface with any is not shown. */
export function missingNeeds(m: Pick<InterfaceManifest, 'needs'>, use: Pick<InterfaceUse, 'fields'>): string[] {
  return Object.entries(m.needs).flatMap(([k, n]) => (n.optional !== true && use.fields[k] === undefined ? [k] : []));
}

// --- Messages between the platform and the isolated frame -------------------------------------

export const INTERFACE_WIRE = 'ew-interface/1';
/** Photos are file ids; a frame asks for each picture it wants to draw. */
export type InterfaceCell = string | number | boolean | null | readonly string[];
export interface InterfaceRow {
  readonly id: string;
  readonly cells: Readonly<Record<string, InterfaceCell>>;
  /** The other fields the workspace chose to show, as text. */
  readonly extra: Readonly<Record<string, string>>;
  /** What rules put on it. */
  readonly labels: readonly string[];
  /** Values the workspace's rules look at while someone puts an order together. */
  readonly facts: Readonly<Record<string, string>>;
}
/** Everything a frame is given: only matched values, never the records themselves. */
export interface InterfaceState {
  readonly client: string;
  readonly rows: readonly InterfaceRow[];
  readonly options: Readonly<Record<string, string | boolean>>;
  readonly fitted: readonly string[];
  /** What the matched field is called here, by need. */
  readonly names: Readonly<Record<string, string>>;
  readonly extra: readonly { readonly key: string; readonly label: string; readonly number: boolean }[];
  /** What the object is called, one and several. */
  readonly noun: { readonly one: string; readonly many: string };
  readonly rules: readonly InterfaceRule[];
  /** The field that says how many are left, when one is matched. */
  readonly counts?: string;
  /** Answers others already have, of those only one person can have. */
  readonly taken: readonly Readonly<Record<string, string>>[];
  /** The values of a matched choice, in order. */
  readonly choices: Readonly<Record<string, readonly string[]>>;
  readonly currency: string;
  readonly formats: DisplayFormats;
  /** Today where the workspace is, as YYYY-MM-DD. */
  readonly today: string;
  readonly theme: { readonly dark: boolean; readonly vars: Readonly<Record<string, string>> };
  /** While matching fields: parts can be pressed, and this one is chosen. */
  readonly fitting: { readonly on: boolean; readonly at?: string };
}
export type ToInterface =
  | { readonly wire: typeof INTERFACE_WIRE; readonly type: 'show'; readonly state: InterfaceState }
  | { readonly wire: typeof INTERFACE_WIRE; readonly type: 'sent'; readonly id: number; readonly ok: boolean; readonly message?: string }
  | {
      readonly wire: typeof INTERFACE_WIRE;
      readonly type: 'photo';
      readonly photo: string;
      readonly large: boolean;
      readonly picture: Blob | null;
    };

/** What people sent, and the total they were shown, so nobody pays another one. */
export const interfaceAnswers = {
  values: z.record(partKey, z.string().max(2000)).refine((v) => Object.keys(v).length <= 30),
  lines: z
    .array(z.object({ id: z.uuid(), quantity: z.number().int().min(1).max(9999) }).strict())
    .max(100)
    .default([]),
  total: z.number().min(0).max(1e12).optional(),
};

/** What a frame may say. It is untrusted: the platform checks this and does the work itself. */
export const fromInterfaceSchema = z.discriminatedUnion('type', [
  z.object({ wire: z.literal(INTERFACE_WIRE), type: z.literal('ready') }).strict(),
  z.object({ wire: z.literal(INTERFACE_WIRE), type: z.literal('pick'), need: partKey }).strict(),
  z.object({ wire: z.literal(INTERFACE_WIRE), type: z.literal('photo'), photo: z.uuid(), large: z.boolean() }).strict(),
  z
    .object({
      wire: z.literal(INTERFACE_WIRE),
      type: z.literal('send'),
      id: z.number().int().min(0),
      ...interfaceAnswers,
    })
    .strict(),
]);
export type FromInterface = z.infer<typeof fromInterfaceSchema>;

// --- Matching fields ----------------------------------------------------------------------------

type FieldShape = Pick<FieldProps, 'key' | 'label' | 'type'> & Partial<Pick<FieldProps, 'options' | 'object' | 'target'>>;

const TAKES: Record<InterfaceNeedType, readonly FieldType[]> = {
  text: ['text', 'longText', 'email', 'phone', 'select', 'status'],
  number: ['integer', 'decimal'],
  money: ['money', 'decimal', 'integer'],
  choice: ['select', 'status'],
  date: ['date', 'datetime'],
  state: ['select', 'status', 'relation', 'boolean', 'text', 'date'],
  photos: ['image'],
};
const SAVES: Record<InterfaceSendType, readonly FieldType[]> = {
  row: ['relation', 'text'],
  text: ['text', 'longText'],
  phone: ['phone', 'text'],
  date: ['date', 'text'],
  time: ['text', 'select'],
  choice: ['text', 'select'],
  total: ['money', 'decimal'],
  items: ['text', 'longText'],
};
const LINE_TAKES: Record<LinePart, readonly FieldType[]> = {
  item: ['relation', 'text'],
  quantity: ['integer', 'decimal'],
  price: ['money', 'decimal'],
  amount: ['money', 'decimal'],
};

/** Whether a field can meet a need. */
export const needTakes = (n: Pick<InterfaceNeed, 'type'>, f: Pick<FieldShape, 'type'>): boolean => TAKES[n.type].includes(f.type);
/** Whether an answer can be kept in a field. */
export const sendFits = (type: InterfaceSendType, f: Pick<FieldShape, 'type'>): boolean => SAVES[type].includes(f.type);

/** Everything that stops a screen from using an interface as chosen. Empty when it can be saved. */
export function interfaceProblems(m: InterfaceManifest, use: InterfaceUse, fieldsOf: (object: string) => readonly FieldShape[]): string[] {
  const out = missingNeeds(m, use).map((k) => `"${m.needs[k]?.label ?? k}" is not matched to a field`);
  const fields = new Map(fieldsOf(use.object).map((f) => [f.key, f]));
  for (const [k, v] of Object.entries(use.fields)) {
    const need = m.needs[k];
    const f = fields.get(v.field);
    if (!need) out.push(`${m.name} does not ask for "${k}"`);
    else if (!f) out.push(`"${need.label}" is matched to "${v.field}", which ${use.object} does not have`);
    else if (!needTakes(need, f)) out.push(`"${need.label}" needs a ${need.type}; ${f.label} is a ${f.type}`);
    else if (need.type === 'state' && v.is === undefined) out.push(`Say which value of ${f.label} means "${need.label}"`);
  }
  for (const [k, v] of Object.entries(use.options)) {
    const o = m.options[k];
    if (!o) out.push(`${m.name} has no choice "${k}"`);
    else if (o.kind === 'switch' ? typeof v !== 'boolean' : typeof v !== 'string') out.push(`"${o.label}" has the wrong kind of value`);
    else if (o.kind === 'choice' && !(String(v) in o.choices)) out.push(`"${o.label}" has no choice "${String(v)}"`);
  }
  if (use.saves) {
    const { saves } = use;
    const to = new Map(fieldsOf(saves.object).map((f) => [f.key, f]));
    for (const [k, field] of Object.entries(saves.fields)) {
      const sent = m.sends?.fields[k];
      const f = to.get(field);
      if (!sent) out.push(`${m.name} does not send "${k}"`);
      else if (!f) out.push(`"${sent.label}" is saved in "${field}", which ${saves.object} does not have`);
      else if (!sendFits(sent.type, f)) out.push(`"${sent.label}" cannot be kept in ${f.label}`);
      else if (f.type === 'select')
        for (const w of sendWords(m, use, k))
          if (!f.options?.some((o) => o.label === w))
            out.push(`${f.label} has no choice "${w}", which people can pick for "${sent.label}"`);
    }
    if (saves.lines) {
      const { object, parent, fields: parts } = saves.lines;
      const line = new Map(fieldsOf(object).map((f) => [f.key, f]));
      const link = line.get(parent);
      if (!m.sends?.order) out.push(`${m.name} has no lines to save`);
      if (link?.type !== 'relation' || link.target !== saves.object) out.push(`Lines need a link to ${saves.object}`);
      for (const part of LINE_PART_KEYS) {
        const key = parts[part];
        const f = key === undefined ? undefined : line.get(key);
        if (key !== undefined && (!f || !LINE_TAKES[part].includes(f.type))) out.push(`The ${part} of a line cannot be kept in "${key}"`);
      }
    }
  }
  for (const k of use.extra) if (!fields.has(k)) out.push(`"${k}" is also shown, and ${use.object} does not have it`);
  for (const r of use.rules) {
    const action = RULE_ACTIONS[r.do];
    if (!(m.rules && r.on in m.rules.when) || !action.on.includes(r.on)) out.push(`${m.name} has no rule that does "${r.do}" there`);
    const about = r.if?.field;
    if (
      about !== undefined &&
      !(about.startsWith('~')
        ? about === '~quantity' || about === '~total' || about.slice(1) in (m.sends?.fields ?? {})
        : fields.has(about))
    )
      out.push(`A rule looks at "${about}", which ${use.object} does not have`);
    if (r.if && (r.if.op === 'min' || r.if.op === 'less') && !Number.isFinite(Number(r.if.value)))
      out.push('A rule compares with something that is not a number');
    if ((action.takes === 'percent' || action.takes === 'money') && !(Number(r.with) > 0)) out.push('A rule needs an amount above 0');
    if (action.takes === 'percent' && Number(r.with) > 100) out.push('A rule takes off more than 100%');
    if (action.takes === 'words' && (r.with ?? '').trim() === '') out.push('A rule has nothing to say');
    if (action.field) {
      const f = fields.get(r.field ?? '');
      if (!f || !action.field.includes(f.type)) out.push(`A rule changes "${r.field ?? ''}", which it cannot`);
      else if (r.do === 'set' && !f.options?.some((o) => o.id === r.with)) out.push(`${f.label} has no choice "${r.with ?? ''}"`);
    }
  }
  return out;
}

const LINE_PART_KEYS = Object.keys(LINE_PARTS) as LinePart[];

/** Whether a field can hold a part of a line. */
export const lineTakes = (part: LinePart, f: Pick<FieldShape, 'type'>): boolean => LINE_TAKES[part].includes(f.type);

/** The words of a `list` option. */
export const listWords = (v: string | boolean | undefined): string[] =>
  typeof v === 'string' ? [...new Set(v.split(',').map((w) => w.trim()))].filter(Boolean) : [];

/** What people can pick for an answer that is one of several words; none when it is typed. */
export function sendWords(m: InterfaceManifest, use: Pick<InterfaceUse, 'options'>, key: string): string[] {
  const from = m.sends?.fields[key]?.from;
  return from === undefined ? [] : listWords(use.options[from] ?? m.options[from]?.start);
}

/** The matched field that says how many are left. */
export const countsField = (m: InterfaceManifest, use: Pick<InterfaceUse, 'fields'>): string | undefined => {
  const need = Object.entries(m.needs).find(([, n]) => n.counts === true)?.[0];
  return need === undefined ? undefined : use.fields[need]?.field;
};
