import { z } from 'zod';

// Kept here (not imported from metadata.ts) because metadata.ts imports this file.
const identSchema = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/, 'camelCase identifier, max 40 chars');
const objectKeySchema = z.string().regex(/^[a-z][a-z0-9]{0,19}\.[a-z][a-zA-Z0-9]{0,39}$/, 'namespace.objectName');

/**
 * Settings in three scopes (ADR 0025, spec docs/specs/settings-and-currency.md): the workspace's,
 * a person's, and each module's (a `settings` component, defined in metadata.ts).
 */

export const hexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'A colour like #2563eb');
export const currencyCodeSchema = z.string().regex(/^[A-Z]{3}$/, 'A three-letter currency code like KES');

export const DATE_FORMATS = ['DD/MM/YYYY', 'MM/DD/YYYY', 'YYYY-MM-DD', 'D MMM YYYY'] as const;
export const TIME_FORMATS = ['24h', '12h'] as const;
export const NUMBER_FORMATS = ['1,234.56', '1.234,56', '1 234,56', "1'234.56"] as const;
export const WEEK_STARTS = ['monday', 'sunday', 'saturday'] as const;
export const PALETTE_PRESETS = ['epochweave', 'colourBlindSafe', 'calm', 'highContrast', 'singleHue', 'brand'] as const;

/**
 * Report colours: eight series colours, a sequential pair, a diverging triple and good, neutral,
 * bad. A preset gives all of them; any slot given here replaces the preset's.
 */
export const paletteSchema = z.object({
  preset: z.enum(PALETTE_PRESETS).default('epochweave'),
  series: z.array(hexColorSchema).min(1).max(8).optional(),
  sequential: z.tuple([hexColorSchema, hexColorSchema]).optional(),
  diverging: z.tuple([hexColorSchema, hexColorSchema, hexColorSchema]).optional(),
  good: hexColorSchema.optional(),
  neutral: hexColorSchema.optional(),
  bad: hexColorSchema.optional(),
});
export type Palette = z.infer<typeof paletteSchema>;

const text = (max: number) => z.string().trim().max(max);

export const addressSchema = z.object({
  line1: text(200).optional(),
  line2: text(200).optional(),
  city: text(120).optional(),
  region: text(120).optional(),
  postalCode: text(40).optional(),
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
});

export const businessSettingsSchema = z.object({
  legalName: text(200).optional(),
  tradingName: text(200).optional(),
  email: z.email().max(254).optional(),
  phone: text(40).optional(),
  website: z.url().max(300).optional(),
  address: addressSchema.optional(),
  taxNumber: text(60).optional(),
  registrationNumber: text(60).optional(),
});

export const localeSettingsSchema = z.object({
  country: z
    .string()
    .regex(/^[A-Z]{2}$/)
    .optional(),
  timeZone: z.string().min(1).max(64),
  baseCurrency: currencyCodeSchema,
  currencies: z.array(currencyCodeSchema).max(30),
  dateFormat: z.enum(DATE_FORMATS),
  timeFormat: z.enum(TIME_FORMATS),
  numberFormat: z.enum(NUMBER_FORMATS),
  weekStart: z.enum(WEEK_STARTS),
  fiscalYearStart: z.string().regex(/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, 'MM-DD, like 07-01'),
});

export const brandingSettingsSchema = z.object({
  accent: hexColorSchema.optional(),
  palette: paletteSchema,
  /** Colours for particular values everywhere they appear in a chart (a region, a product line). */
  pins: z.record(z.string().min(1).max(120), hexColorSchema).refine((p) => Object.keys(p).length <= 100, 'At most 100 pinned colours'),
});

/** A sidebar entry's id (`NavigationElement.id`). */
/**
 * What a start page opens, by what it is rather than where it sits in the sidebar, so it survives
 * rearranging: `object:<key>`, `view:<id>`, `screen:<id>`, `report:<id>` (dashboards too),
 * or `page:<name>` (approvals, reports, workflows).
 */
export const startTargetSchema = z
  .string()
  .max(240)
  .regex(/^(object|view|screen|report|page):[A-Za-z0-9._:-]{1,230}$/, 'Choose a record list, screen, report, dashboard or page');

/** Where the workspace opens (spec workspace-start section 4). Unset: the first sidebar entry. */
export const startSettingsSchema = z.object({ page: startTargetSchema.optional() });

export const workspaceSettingsSchema = z.object({
  name: z.string().trim().min(1).max(200),
  business: businessSettingsSchema,
  locale: localeSettingsSchema,
  branding: brandingSettingsSchema,
  start: startSettingsSchema,
});
export type WorkspaceSettingsDoc = z.infer<typeof workspaceSettingsSchema>;

/** What a new workspace starts with; setup fills locale values for the country. */
export const DEFAULT_WORKSPACE_SETTINGS: Omit<WorkspaceSettingsDoc, 'name'> = {
  business: {},
  locale: {
    timeZone: 'UTC',
    baseCurrency: 'USD',
    currencies: [],
    dateFormat: 'DD/MM/YYYY',
    timeFormat: '24h',
    numberFormat: '1,234.56',
    weekStart: 'monday',
    fiscalYearStart: '01-01',
  },
  branding: { palette: { preset: 'epochweave' }, pins: {} },
  start: {},
};

/** A partial change to workspace settings: each section merges into what is there. */
export const workspaceSettingsChangeSchema = z.object({
  name: workspaceSettingsSchema.shape.name.optional(),
  // "" clears a value.
  business: businessSettingsSchema
    .extend({ email: z.email().max(254).or(z.literal('')).optional(), website: z.url().max(300).or(z.literal('')).optional() })
    .partial()
    .optional(),
  locale: localeSettingsSchema.partial().optional(),
  branding: brandingSettingsSchema
    .extend({ accent: hexColorSchema.or(z.literal('')).optional() })
    .partial()
    .optional(),
  // "" goes back to the first sidebar entry.
  start: z.object({ page: startTargetSchema.or(z.literal('')).optional() }).optional(),
});
export type WorkspaceSettingsChange = z.infer<typeof workspaceSettingsChangeSchema>;

/** Kinds of notification people can turn off. Approvals always come: work waits on them. */
export const QUIET_KINDS = ['assigned', 'moved', 'shared', 'reminder', 'message', 'runFailed'] as const;
export type QuietKind = (typeof QUIET_KINDS)[number];

/** A person's preferences: how things look to them. Unset formats follow the workspace. */
export const userPreferencesSchema = z.object({
  theme: z.enum(['system', 'light', 'dark']).default('system'),
  dateFormat: z.enum(DATE_FORMATS).optional(),
  timeFormat: z.enum(TIME_FORMATS).optional(),
  numberFormat: z.enum(NUMBER_FORMATS).optional(),
  weekStart: z.enum(WEEK_STARTS).optional(),
  /** Email them their notifications as well as showing them in the app. */
  notifyByEmail: z.boolean().default(true),
  /** Kinds of notification they do not want at all. */
  quiet: z.array(z.enum(QUIET_KINDS)).default([]),
});
export type UserPreferences = z.infer<typeof userPreferencesSchema>;

/** Workspace settings logic may read by name, as `workspace.<key>`. */
export const WORKSPACE_SETTING_NAMES = [
  'baseCurrency',
  'timeZone',
  'country',
  'fiscalYearStart',
  'legalName',
  'tradingName',
  'email',
  'phone',
  'taxNumber',
] as const;

/** The value of a named workspace setting, or null when it is not set. */
export function workspaceSettingValue(s: WorkspaceSettingsDoc, name: string): string | null {
  switch (name) {
    case 'baseCurrency':
    case 'timeZone':
    case 'country':
    case 'fiscalYearStart':
      return s.locale[name] ?? null;
    case 'legalName':
    case 'tradingName':
    case 'email':
    case 'phone':
    case 'taxNumber':
      return s.business[name] ?? null;
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------------------------
// Module settings: the `settings` component
// ---------------------------------------------------------------------------------------------

export const SETTING_TYPES = ['text', 'number', 'boolean', 'select', 'date', 'currency', 'record', 'pattern'] as const;

export const settingElementSchema = z.object({
  id: identSchema,
  label: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  /** A heading the setting is shown under ("Numbering", "Defaults"). */
  group: z.string().min(1).max(60).optional(),
  type: z.enum(SETTING_TYPES),
  options: z
    .array(z.object({ id: z.string().min(1).max(60), label: z.string().min(1).max(120) }))
    .max(100)
    .optional(),
  /** record: the object whose records it picks. */
  target: objectKeySchema.optional(),
  default: z.unknown().optional(),
  /** The workspace's choice (a tenant-layer patch); unset means the default. */
  value: z.unknown().optional(),
  required: z.boolean().optional(),
});
export type SettingElement = z.infer<typeof settingElementSchema>;

export const settingsPropsSchema = z.object({
  label: z.string().min(1).max(120),
  description: z.string().max(1000).optional(),
  elements: z.array(settingElementSchema).max(200),
});
export type SettingsProps = z.infer<typeof settingsPropsSchema>;

/** A name logic reads a setting by: workspace.<key> or <module>.<element>. */
export const settingNameSchema = z
  .string()
  .regex(/^[a-z][a-z0-9]{0,19}\.[a-zA-Z][a-zA-Z0-9]{0,39}$/, 'workspace.<key> or <module>.<setting>');

/** One setting value as a model reads it: text, a number as text, a boolean, or nothing. */
export type SettingValue = string | boolean | null;

/** Why a value does not fit its setting, or undefined when it does. */
export function settingValueIssue(e: SettingElement, v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return e.required ? `${e.label} is required` : undefined;
  switch (e.type) {
    case 'text':
      return typeof v === 'string' && v.length <= 500 ? undefined : `${e.label} takes text up to 500 characters`;
    case 'number':
      return (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v))
        ? undefined
        : `${e.label} takes a number`;
    case 'boolean':
      return typeof v === 'boolean' ? undefined : `${e.label} is on or off`;
    case 'select':
      return typeof v === 'string' && (e.options ?? []).some((o) => o.id === v)
        ? undefined
        : `${e.label} is one of ${(e.options ?? []).map((o) => o.label).join(', ')}`;
    case 'date':
      return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? undefined : `${e.label} takes a date (YYYY-MM-DD)`;
    case 'currency':
      return typeof v === 'string' && /^[A-Z]{3}$/.test(v) ? undefined : `${e.label} takes a currency code like KES`;
    case 'record':
      return typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v) ? undefined : `${e.label} takes a record`;
    case 'pattern':
      return typeof v === 'string' && v.length >= 3 && v.length <= 80 && (v.match(/\{#{1,10}\}/g) ?? []).length === 1
        ? undefined
        : `${e.label} needs exactly one number, written {#} to {##########}, like INV-{YYYY}-{####}`;
  }
}

/** A setting's value as logic reads it. */
export function settingValueOf(e: SettingElement): SettingValue {
  const v = e.value !== undefined && e.value !== null && e.value !== '' ? e.value : e.default;
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'number') return String(v);
  return typeof v === 'string' ? v : null;
}
