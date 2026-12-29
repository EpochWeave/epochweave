/**
 * Interfaces (ADR 0051): what people see and use, written in React, published on its own and matched
 * to a workspace's objects when it is used. The manifest says what an interface needs and offers;
 * the workspace's choices are kept on a screen.
 */
import { z } from 'zod';
import type { DisplayFormats } from './display';
import { identSchema, objectKeySchema } from './metadata/names';
import type { FieldProps, FieldType } from './metadata/objects';

const word = z.string().min(1).max(120);
const partKey = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/, 'is a short name in letters and digits');

export const interfaceKeySchema = z
  .string()
  .max(80)
  .regex(/^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/, 'is a publisher and a name, like acme.building');

/** What a need takes. `state` is yes or no: whether a field has one value, or is empty. */
export const INTERFACE_NEED_TYPES = ['text', 'number', 'money', 'choice', 'date', 'state'] as const;
export type InterfaceNeedType = (typeof INTERFACE_NEED_TYPES)[number];

export const interfaceNeedSchema = z
  .object({
    label: word,
    type: z.enum(INTERFACE_NEED_TYPES),
    optional: z.boolean().optional(),
    hint: word.optional(),
    /** Words that suggest which field it is, for the first guess. */
    like: z.array(z.string().min(1).max(30)).max(20).optional(),
    /** state: words that suggest which value means yes. */
    yes: z.array(z.string().min(1).max(30)).max(20).optional(),
  })
  .strict();
export type InterfaceNeed = z.infer<typeof interfaceNeedSchema>;

export const interfaceOptionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('words'), label: word, start: z.string().max(200) }).strict(),
  z.object({ kind: z.literal('switch'), label: word, start: z.boolean() }).strict(),
  z.object({ kind: z.literal('choice'), label: word, choices: z.record(partKey, word), start: partKey }).strict(),
]);
export type InterfaceOption = z.infer<typeof interfaceOptionSchema>;

/** A value people send back. `row` is the record they picked. */
export const INTERFACE_SEND_TYPES = ['row', 'text', 'phone', 'date'] as const;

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
          z.object({ label: word, type: z.enum(INTERFACE_SEND_TYPES), like: z.array(z.string().max(30)).optional() }).strict(),
        ),
      })
      .strict()
      .optional(),
  })
  .strict();
export type InterfaceManifest = z.infer<typeof interfaceManifestSchema>;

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
      .object({ object: objectKeySchema, fields: z.record(partKey, identSchema) })
      .strict()
      .optional(),
  })
  .strict();
export type InterfaceUse = z.infer<typeof interfaceUseSchema>;

/** Needs that are not matched yet; an interface with any is not shown. */
export function missingNeeds(m: Pick<InterfaceManifest, 'needs'>, use: Pick<InterfaceUse, 'fields'>): string[] {
  return Object.entries(m.needs).flatMap(([k, n]) => (n.optional !== true && use.fields[k] === undefined ? [k] : []));
}

// --- Messages between the platform and the isolated frame -------------------------------------

export const INTERFACE_WIRE = 'ew-interface/1';
export type InterfaceCell = string | number | boolean | null;
export interface InterfaceRow {
  readonly id: string;
  readonly [need: string]: InterfaceCell;
}
/** Everything a frame is given: only matched values, never the records themselves. */
export interface InterfaceState {
  readonly client: string;
  readonly rows: readonly InterfaceRow[];
  readonly options: Readonly<Record<string, string | boolean>>;
  readonly fitted: readonly string[];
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
  | { readonly wire: typeof INTERFACE_WIRE; readonly type: 'sent'; readonly id: number; readonly ok: boolean; readonly message?: string };

/** What a frame may say. It is untrusted: the platform checks this and does the work itself. */
export const fromInterfaceSchema = z.discriminatedUnion('type', [
  z.object({ wire: z.literal(INTERFACE_WIRE), type: z.literal('ready') }).strict(),
  z.object({ wire: z.literal(INTERFACE_WIRE), type: z.literal('pick'), need: partKey }).strict(),
  z
    .object({
      wire: z.literal(INTERFACE_WIRE),
      type: z.literal('send'),
      id: z.number().int().min(0),
      values: z.record(partKey, z.string().max(2000)).refine((v) => Object.keys(v).length <= 30),
    })
    .strict(),
]);
export type FromInterface = z.infer<typeof fromInterfaceSchema>;

// --- Matching fields ----------------------------------------------------------------------------

type FieldShape = Pick<FieldProps, 'key' | 'label' | 'type'> & Partial<Pick<FieldProps, 'options' | 'object'>>;

const TAKES: Record<InterfaceNeedType, readonly FieldType[]> = {
  text: ['text', 'longText', 'email', 'phone', 'select', 'status'],
  number: ['integer', 'decimal'],
  money: ['money', 'decimal', 'integer'],
  choice: ['select', 'status'],
  date: ['date', 'datetime'],
  state: ['select', 'status', 'relation', 'boolean', 'text', 'date'],
};
const SAVES: Record<(typeof INTERFACE_SEND_TYPES)[number], readonly FieldType[]> = {
  row: ['relation', 'text'],
  text: ['text', 'longText'],
  phone: ['phone', 'text'],
  date: ['date', 'text'],
};

/** Whether a field can meet a need. */
export const needTakes = (n: Pick<InterfaceNeed, 'type'>, f: Pick<FieldShape, 'type'>): boolean => TAKES[n.type].includes(f.type);
/** Whether an answer can be kept in a field. */
export const sendFits = (type: (typeof INTERFACE_SEND_TYPES)[number], f: Pick<FieldShape, 'type'>): boolean => SAVES[type].includes(f.type);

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
    const to = new Map(fieldsOf(use.saves.object).map((f) => [f.key, f]));
    for (const [k, field] of Object.entries(use.saves.fields)) {
      const sent = m.sends?.fields[k];
      const f = to.get(field);
      if (!sent) out.push(`${m.name} does not send "${k}"`);
      else if (!f) out.push(`"${sent.label}" is saved in "${field}", which ${use.saves.object} does not have`);
      else if (!sendFits(sent.type, f)) out.push(`"${sent.label}" cannot be kept in ${f.label}`);
    }
  }
  return out;
}
