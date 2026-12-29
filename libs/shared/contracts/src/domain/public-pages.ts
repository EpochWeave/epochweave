import { z } from 'zod';
import type { InterfaceContent } from './interface-rows';
import type { InterfaceManifest } from './interface';
import type { WorkspaceSettingsDoc } from './settings';
import type { DisplayFormats } from './display';
import type { Actor } from './change-set';
import { identSchema, objectKeySchema } from './metadata/names';
import type { FieldProps } from './metadata/objects';

/**
 * A form as a screen: what someone fills in to make one record. It works inside the app, and for anybody
 * once it is published (ADR 0056).
 */
export const formUseSchema = z
  .object({
    object: objectKeySchema,
    /** Under the title, before the first question. */
    intro: z.string().max(2000).optional(),
    fields: z
      .array(
        z
          .object({
            field: identSchema,
            /** The question, when the field's own name does not ask it well. */
            label: z.string().min(1).max(200).optional(),
            help: z.string().max(500).optional(),
            required: z.boolean().optional(),
          })
          .strict(),
      )
      .min(1)
      .max(40)
      .refine((all) => new Set(all.map((f) => f.field)).size === all.length, 'A field is asked twice'),
    /** Values every record made with it gets, such as where it came from. People who fill it in do not see them. */
    preset: z.record(identSchema, z.union([z.string().max(500), z.boolean()])).optional(),
    button: z.string().min(1).max(60).optional(),
    /** Shown once it was sent. */
    thanks: z.string().max(2000).optional(),
  })
  .strict();
export type FormUse = z.infer<typeof formUseSchema>;

/** Fields anybody can be asked for. Links, people and files would show or take what is not theirs. */
const ASKED: ReadonlySet<FieldProps['type']> = new Set([
  'text',
  'longText',
  'email',
  'phone',
  'url',
  'integer',
  'decimal',
  'money',
  'date',
  'datetime',
  'select',
  'multiSelect',
  'boolean',
]);
export const canBeAsked = (f: Pick<FieldProps, 'type' | 'readOnly' | 'sequence'>): boolean =>
  ASKED.has(f.type) && f.readOnly !== true && f.sequence === undefined;

/** Everything that stops a form from being saved or published. */
export function formProblems(form: FormUse, fieldsOf: (object: string) => readonly FieldProps[]): string[] {
  const fields = fieldsOf(form.object);
  const missing = (key: string): string => `"${key}" is not a field of ${form.object}`;
  return [
    ...form.fields.flatMap(({ field }) => {
      const f = fields.find((x) => x.key === field);
      return !f ? [missing(field)] : canBeAsked(f) ? [] : [`${f.label} cannot be asked in a form`];
    }),
    ...Object.entries(form.preset ?? {}).flatMap(([key, v]) => {
      const f = fields.find((x) => x.key === key);
      if (!f) return [missing(key)];
      if (form.fields.some((x) => x.field === key)) return [`${f.label} is asked and also set`];
      if (!canBeAsked(f)) return [`${f.label} cannot be set by a form`];
      return f.type === 'select' && !f.options?.some((o) => o.id === v) ? [`${f.label} has no choice "${String(v)}"`] : [];
    }),
  ];
}

/** One question of a form, with only what is needed to ask it. */
export interface Asked {
  readonly key: string;
  readonly label: string;
  readonly help?: string;
  readonly type: FieldProps['type'];
  readonly required: boolean;
  readonly options?: readonly { readonly id: string; readonly label: string }[];
  readonly currency?: string;
}

export function askedIn(form: FormUse, fieldsOf: (object: string) => readonly FieldProps[], baseCurrency: string): Asked[] {
  const fields = fieldsOf(form.object);
  return form.fields.flatMap((a) => {
    const f = fields.find((x) => x.key === a.field);
    if (!f || !canBeAsked(f)) return [];
    const help = a.help ?? f.description;
    return [
      {
        key: f.key,
        label: a.label ?? f.label,
        ...(help !== undefined && help !== '' ? { help } : {}),
        type: f.type,
        required: a.required === true || f.required === true,
        ...(f.options ? { options: f.options.map((o) => ({ id: o.id, label: o.label })) } : {}),
        ...(f.type === 'money' ? { currency: f.currency ?? baseCurrency } : {}),
      },
    ];
  });
}

/** What anybody gets of a published page: nothing of the workspace but this. */
export type PublicPage = {
  readonly name: string;
  readonly client: {
    readonly name: string;
    readonly logo: string | null;
    readonly branding: Pick<WorkspaceSettingsDoc['branding'], 'accent' | 'palette'>;
  };
  readonly formats: DisplayFormats;
  readonly timeZone: string;
} & (
  | {
      readonly kind: 'form';
      readonly form: { readonly intro?: string; readonly button?: string; readonly thanks?: string; readonly fields: readonly Asked[] };
    }
  | {
      readonly kind: 'interface';
      readonly manifest: Pick<InterfaceManifest, 'key' | 'version' | 'name'>;
      readonly content: InterfaceContent;
    }
);

/** A published page acts as an agent of whoever published it, with an id no agent of a workspace can have. */
const PAGE = 'public:';
export const publicActor = (page: string, publisher: string): Actor => ({ type: 'agent', id: `${PAGE}${page}`, onBehalfOf: publisher });
/** Whether something was done by a visitor of a public page: by nobody the workspace knows. */
export const isPublicActor = (a: Pick<Actor, 'type' | 'id'>): boolean => a.type === 'agent' && a.id.startsWith(PAGE);
/** The member who did something, themselves or through an agent; nobody when a visitor did. */
export const memberBehind = (a: Actor): string | undefined =>
  isPublicActor(a) ? undefined : a.type === 'user' ? a.id : a.type === 'agent' ? a.onBehalfOf : undefined;
