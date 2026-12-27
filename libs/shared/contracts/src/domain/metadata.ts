import { z } from 'zod';
import { hexColorSchema, PALETTE_PRESETS, settingNameSchema, settingsPropsSchema, type SettingsProps } from './settings';

/**
 * The metadata model. Every customizable part of a workspace is a *component* with a stable id.
 * Components are contributed by layers (platform -> modules in dependency order -> tenant) and
 * resolved into one effective definition per id. See docs/adr/0004-layered-metadata.md.
 */

export const IDENT = /^[a-z][a-zA-Z0-9]{0,39}$/;
export const NAMESPACE = /^[a-z][a-z0-9]{0,19}$/;

export const identSchema = z.string().regex(IDENT, 'camelCase identifier, max 40 chars');
/** Object keys are namespaced by the layer that defines them: "ledger.journalEntry", "custom.unit". */
export const objectKeySchema = z.string().regex(/^[a-z][a-z0-9]{0,19}\.[a-z][a-zA-Z0-9]{0,39}$/, 'namespace.objectName');

export const FIELD_TYPES = [
  'text',
  'longText',
  'integer',
  'decimal',
  'money',
  'boolean',
  'date',
  'datetime',
  'select',
  'multiSelect',
  'email',
  'phone',
  'url',
  'relation',
  'status',
  'json',
  'file',
  'image',
] as const;
export const fieldTypeSchema = z.enum(FIELD_TYPES);
export type FieldType = z.infer<typeof fieldTypeSchema>;

export const OWNERSHIP = ['locked', 'customizable', 'tenantOwned'] as const;
export const ownershipSchema = z.enum(OWNERSHIP);
/** locked: only the defining layer may change it. customizable: higher layers may override it.
 * tenantOwned: the tenant's value always wins, including across module upgrades. */
export type Ownership = z.infer<typeof ownershipSchema>;

export const selectOptionSchema = z.object({
  id: z.string().min(1).max(60),
  label: z.string().min(1).max(120),
  color: z.string().max(20).optional(),
});

/** A gap-free number for a text field (ADR 0021). */
export const sequenceSchema = z.object({
  pattern: z
    .string()
    .min(3)
    .max(80)
    .refine((p) => (p.match(/\{#{1,10}\}/g) ?? []).length === 1, 'The pattern needs exactly one number, written {#} to {##########}'),
  on: z.string().regex(/^(create|[a-zA-Z][a-zA-Z0-9_]{0,59})$/),
  date: identSchema.optional(),
  /** A pattern setting that replaces `pattern` when the workspace sets it ("accounting.invoiceNumbering"). */
  patternSetting: settingNameSchema.optional(),
});
export type SequenceSpec = z.infer<typeof sequenceSchema>;

export const fieldPropsSchema = z.object({
  object: objectKeySchema,
  key: identSchema,
  type: fieldTypeSchema,
  label: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  required: z.boolean().optional(),
  unique: z.boolean().optional(),
  /** What a new record starts with. In a date, "today" is the day it is made. */
  defaultValue: z.unknown().optional(),
  options: z.array(selectOptionSchema).optional(),
  /** relation target object key (many-to-one). */
  target: objectKeySchema.optional(),
  /** money: fixed currency, or omitted for per-record currency. */
  currency: z.string().length(3).optional(),
  /**
   * money: keep the amount in the workspace's base currency too (ADR 0026). The platform adds
   * `<key>Rate` (editable) and `<key>Base` (calculated) and fills them at the rate of `date`
   * (a date or date-time field of the object), or of the day the record was created.
   */
  convert: z.object({ date: identSchema.optional() }).strict().optional(),
  /** decimal: digits after the point. */
  scale: z.number().int().min(0).max(12).optional(),
  maxLength: z.number().int().min(1).max(100_000).optional(),
  /** file and image: how many the field takes (10 unless set). */
  maxFiles: z.number().int().min(1).max(20).optional(),
  hidden: z.boolean().optional(),
  readOnly: z.boolean().optional(),
  /** relation: the record is part of its target (lines of an invoice, messages of a ticket). */
  parent: z.boolean().optional(),
  /**
   * relation marked parent: false keeps the record open when its parent is locked. It still counts
   * in the parent's totals (an allocation of a payment to an issued invoice). Default true.
   */
  lockWithParent: z.boolean().optional(),
  /** Stays editable while the record is in a locked state (a note on a posted entry). */
  editableWhenLocked: z.boolean().optional(),
  /**
   * text: a gap-free number given by the platform (ADR 0021). `pattern` has tokens {YYYY}, {YY}, {MM}
   * (from `date`, or today), {<field>} and one number run {#} to {##########}; `on` is "create" or a
   * state of a flow on the object, entered for the first time.
   */
  sequence: sequenceSchema.optional(),
  /**
   * Left empty on save, the value is copied from the record a link points to ("item.price"), and copied
   * again when the link changes; from then on it is the record's own value (ADR 0050).
   */
  fillFrom: z
    .string()
    .regex(/^[a-z][a-zA-Z0-9]{0,62}\.[a-z][a-zA-Z0-9]{0,62}$/)
    .optional(),
});
export type FieldProps = z.infer<typeof fieldPropsSchema>;

/** What a new record starts with in a field, on a day in the workspace's time zone. */
export function startingValue(field: Pick<FieldProps, 'type' | 'defaultValue'>, today: string): unknown {
  return field.type === 'date' && field.defaultValue === 'today' ? today : field.defaultValue;
}

/** A field of the record, or of the record it is linked to ("startsOn", "booking.startsOn"). */
const ownOrLinkedFieldSchema = z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}(\.[a-z][a-zA-Z0-9]{0,62})?$/);

/**
 * Records of the object take some of what a linked record has, over a period (ADR 0049): two chairs of
 * two hundred, the one meeting room. The platform refuses a save that would take more than there is at
 * any moment. Fields one link away all go through the same link.
 */
export const capacitySchema = z
  .object({
    /** The link to what is taken. */
    resource: identSchema,
    /** How much of it: a number field. One when left out. */
    quantity: identSchema.optional(),
    /** The period: two dates (the last day included) or two date-times. */
    from: ownOrLinkedFieldSchema,
    to: ownOrLinkedFieldSchema,
    /** How much there is: a number field of the linked record. */
    limit: identSchema,
    /** The record counts while this status is one of these; always when left out. */
    while: z.object({ field: ownOrLinkedFieldSchema, in: z.array(z.string().min(1).max(60)).min(1).max(20) }).optional(),
    /** Of those, the ones in which it still counts after its period has ended: it is not back yet. */
    openWhile: z.array(z.string().min(1).max(60)).min(1).max(20).optional(),
  })
  .strict();
export type Capacity = z.infer<typeof capacitySchema>;

export const objectPropsSchema = z.object({
  key: objectKeySchema,
  labelSingular: z.string().min(1).max(120),
  labelPlural: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  icon: z.string().max(40).optional(),
  titleField: identSchema.optional(),
  hidden: z.boolean().optional(),
  /** true for typed tables owned by an official module's SQL migrations (no generated DDL). */
  managedStorage: z.boolean().optional(),
  /** Records of this object are people or companies: they show a picture (or initials). */
  picture: z.object({ kind: z.enum(['person', 'company']), field: identSchema.optional() }).optional(),
  capacity: capacitySchema.optional(),
  /** The layout of its record pages (a layout component id). Without one, a page is generated. */
  layout: z
    .string()
    .regex(/^layout:[a-zA-Z0-9._-]{3,160}$/)
    .optional(),
});
export type ObjectProps = z.infer<typeof objectPropsSchema>;

/** Elements of views, forms and menus merge element by element using these ids. */
export const viewElementSchema = z.object({
  id: z.string().min(1).max(80),
  field: identSchema.optional(),
  label: z.string().max(120).optional(),
  width: z.number().int().min(40).max(1200).optional(),
  hidden: z.boolean().optional(),
  position: z.number().optional(),
});
export type ViewElement = z.infer<typeof viewElementSchema>;

export const viewPropsSchema = z.object({
  object: objectKeySchema,
  name: z.string().min(1).max(120),
  kind: z.enum(['table', 'kanban', 'calendar', 'timeline', 'form']),
  elements: z.array(viewElementSchema),
  /** Table: group rows by this select or status field. Kanban: the field whose options are the columns. */
  groupBy: identSchema.optional(),
  dateField: identSchema.optional(),
  /** Kanban: cards show the record name only. */
  compact: z.boolean().optional(),
  sort: z.array(z.object({ field: identSchema, direction: z.enum(['asc', 'desc']) })).optional(),
  filter: z
    .array(
      z.object({
        field: identSchema,
        op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'notContains', 'in', 'notIn', 'isNull']),
        value: z.unknown(),
      }),
    )
    .optional(),
  hidden: z.boolean().optional(),
});
export type ViewProps = z.infer<typeof viewPropsSchema>;

/** What a layout element is: a field panel section, a field in it, a tab, a block in a tab, an action. */
export const LAYOUT_ELEMENT_KINDS = ['section', 'field', 'tab', 'block', 'action'] as const;
export const LAYOUT_BLOCKS = ['highlights', 'related', 'lines', 'document', 'conversation', 'timeline', 'runs'] as const;
export const LAYOUT_TEMPLATES = ['standard', 'person', 'company', 'document', 'work'] as const;
export type LayoutBlock = (typeof LAYOUT_BLOCKS)[number];

/** One figure of a highlights block: a field of the record, or how many related records there are. */
export const layoutFigureSchema = z
  .object({
    id: z.string().min(1).max(80),
    label: z.string().max(120).optional(),
    field: identSchema.optional(),
    count: objectKeySchema.optional(),
  })
  .refine((f) => (f.field === undefined) !== (f.count === undefined), 'A figure shows a field or a count');

/**
 * Elements of a record layout. Flat, so layers merge them one by one by id; `parent` places a
 * field in a section and a block in a tab.
 */
export const layoutElementSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(LAYOUT_ELEMENT_KINDS),
  parent: z.string().min(1).max(80).optional(),
  position: z.number().optional(),
  hidden: z.boolean().optional(),
  label: z.string().max(120).optional(),
  /** section: the stage list of the status flow instead of fields. */
  stage: z.boolean().optional(),
  /** field: which field. */
  field: identSchema.optional(),
  /** block: which block. */
  block: z.enum(LAYOUT_BLOCKS).optional(),
  /** related: the object whose records link here, and the link field (default: the first one). */
  object: objectKeySchema.optional(),
  via: identSchema.optional(),
  /** related: false hides "Add" (records that workflows make, such as reversals). */
  add: z.boolean().optional(),
  /** related, lines, document: the columns to show. */
  columns: z.array(identSchema).max(12).optional(),
  /** highlights: the figures. document: the header fields. */
  figures: z.array(layoutFigureSchema).max(4).optional(),
  fields: z.array(identSchema).max(12).optional(),
  /** document and lines: totals of the record (money fields). */
  totals: z.array(identSchema).max(6).optional(),
  /** Show only in these stages. */
  showWhen: z.object({ stages: z.array(z.string().min(1).max(60)).max(30) }).optional(),
  /** false: not in the preview drawer. */
  drawer: z.boolean().optional(),
  /** false: not on phones. */
  phone: z.boolean().optional(),
  /** action: what it does. transition: a status event; workflow: a manual workflow. */
  action: z.enum(['transition', 'workflow', 'edit', 'share', 'delete']).optional(),
  ref: z.string().min(1).max(200).optional(),
});
export type LayoutElement = z.infer<typeof layoutElementSchema>;

export const layoutPropsSchema = z.object({
  name: z.string().min(1).max(120),
  template: z.enum(LAYOUT_TEMPLATES),
  elements: z.array(layoutElementSchema).max(400),
});
export type LayoutProps = z.infer<typeof layoutPropsSchema>;

/** The workspace sidebar. One component, "navigation:workspace". */
export const navigationElementSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(['object', 'view', 'screen', 'report', 'link', 'folder', 'page']),
  parent: z.string().min(1).max(80).optional(),
  position: z.number().optional(),
  hidden: z.boolean().optional(),
  label: z.string().max(120).optional(),
  icon: z.string().max(40).optional(),
  /** object and view: the object. view: the view id. screen: the screen id. page: a platform page. */
  object: objectKeySchema.optional(),
  view: z.string().max(200).optional(),
  screen: z.string().max(200).optional(),
  /** report: the report id. */
  report: z.string().max(200).optional(),
  /** A platform page. "home" and "inbox" are from older sidebars: home is not drawn, inbox draws as approvals. */
  page: z.enum(['approvals', 'reports', 'workflows', 'builder', 'compose', 'settings', 'home', 'inbox']).optional(),
  /** link: an https address. */
  url: z
    .url({ protocol: /^https$/ })
    .max(2000)
    .optional(),
});
export type NavigationElement = z.infer<typeof navigationElementSchema>;
export const navigationPropsSchema = z.object({ elements: z.array(navigationElementSchema).max(200) });
export type NavigationProps = z.infer<typeof navigationPropsSchema>;

/** A full-window screen made of screen blocks (a till, a check-in desk). */
export const screenElementSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(['tiles', 'basket']),
  position: z.number().optional(),
  hidden: z.boolean().optional(),
  label: z.string().max(120).optional(),
  /** tiles: the records to pick from. basket: the record being put together. */
  object: objectKeySchema,
  /** tiles: the field shown under the name (e.g. price) and the select field to group by. */
  subtitle: identSchema.optional(),
  groupBy: identSchema.optional(),
  /** basket: the line object, its link to the basket and to the picked record, and its quantity. */
  lines: z.object({ object: objectKeySchema, via: identSchema, item: identSchema, quantity: identSchema.optional() }).optional(),
  /** basket: the total field, and the transitions shown as big buttons. */
  total: identSchema.optional(),
  events: z.array(z.string().min(1).max(60)).max(6).optional(),
});
export type ScreenElement = z.infer<typeof screenElementSchema>;
export const screenPropsSchema = z.object({
  name: z.string().min(1).max(120),
  icon: z.string().max(40).optional(),
  elements: z.array(screenElementSchema).min(1).max(20),
});
export type ScreenProps = z.infer<typeof screenPropsSchema>;

export const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'YYYY-MM-DD');

/**
 * One element of a calculation model: input, value, parameter, table, function, check or example.
 * Elements merge layer by layer by `id`, so a module or tenant can change one value of a model
 * without restating the rest. The logic engine validates everything else (`model.check`).
 */
export const modelElementSchema = z.looseObject({
  id: z.string().regex(/^[a-zA-Z0-9._:-]{1,160}$/),
  kind: z.enum(['input', 'value', 'parameter', 'table', 'function', 'check', 'example']),
  name: z.string().min(1).max(200),
});
export type ModelElementProps = z.infer<typeof modelElementSchema>;

/**
 * A calculation model: business logic as data, evaluated by the logic engine. Modules ship models,
 * rule packs and tenants patch their elements, the AI edits them through the same change pipeline.
 */
/**
 * A number a validation model reads about other records: how many there are, or the sum of one of
 * their fields, among the records of an object that match its filters. A filter compares a field of
 * those records with a constant or with a field of the record being checked ("this"; "id" is the
 * record itself). The record being checked is never one of them.
 */
export const modelAggregateSchema = z.object({
  measure: z.enum(['count', 'sum']),
  object: objectKeySchema,
  /** For a sum: the number or money field added up. */
  field: z
    .string()
    .regex(/^[a-z][a-zA-Z0-9]{0,62}$/)
    .optional(),
  where: z
    .array(
      z.object({
        /** A field of those records, or of a record one relation away ("payment.status"). */
        field: z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}(\.[a-z][a-zA-Z0-9]{0,62})?$/),
        /** in: the field is one of `value` (a list). isNull: the field is empty (value true) or not (false). */
        op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'isNull']),
        /** A field of the record being checked, or "id" for the record itself. */
        this: z
          .string()
          .regex(/^[a-z][a-zA-Z0-9]{0,62}$/)
          .optional(),
        value: z
          .union([
            z.string().max(200),
            z.number(),
            z.boolean(),
            z
              .array(z.union([z.string().max(200), z.number()]))
              .min(1)
              .max(20),
          ])
          .optional(),
      }),
    )
    .max(10),
});
export type ModelAggregate = z.infer<typeof modelAggregateSchema>;

export const modelPropsSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(4000).optional(),
  /** The object the model calculates for, when it belongs to one. */
  object: objectKeySchema.optional(),
  /**
   * calculation: produces values. validation: its checks must hold (on save or transition).
   * routing: produces the path to take (approvals, assignment).
   */
  purpose: z.enum(['calculation', 'validation', 'routing']).default('calculation'),
  /** When the platform runs it. compute: when a module asks for it. */
  on: z.enum(['save', 'transition', 'manual', 'compute']).default('compute'),
  /** Models that play the same role share a group (e.g. "payroll.payslip"). */
  group: z
    .string()
    .regex(/^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)*$/)
    .max(80)
    .optional(),
  /** Inclusive validity window of this version of the model. */
  effectiveFrom: isoDateSchema.optional(),
  effectiveTo: isoDateSchema.optional(),
  /** Names returned when the model is evaluated; defaults to every value. */
  outputs: z.array(z.string().min(1).max(64)).optional(),
  elements: z.array(modelElementSchema).max(2000),
  /** Inputs computed from other records, by input name (validation models of an object). */
  aggregates: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/), modelAggregateSchema).optional(),
  /** Inputs that count as 0 when they are empty: a number, an amount, or a sum over no records. */
  emptyIsZero: z
    .array(z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/))
    .max(200)
    .optional(),
  /**
   * Inputs holding the calendar day of one of the object's date-time fields, in the workspace's
   * time zone, by input name: { startDay: "start" }. A date-time is then compared with dates by day.
   */
  days: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/), z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/)).optional(),
  /**
   * Inputs holding a setting, by input name: { baseCurrency: "workspace.baseCurrency",
   * pattern: "accounting.invoiceNumbering" }. The platform fills them when the model runs.
   */
  settings: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/), settingNameSchema).optional(),
  /**
   * Inputs holding the exchange rate from the currency of a money field to the base currency, on
   * the day of a date field (or today): { marketRate: { amount: "debitAmount", date: "date" } }.
   * 1 when the currencies match; empty when the amount is empty or no rate is known.
   */
  rates: z
    .record(
      z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/),
      z.object({
        amount: z
          .array(z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}$/))
          .min(1)
          .max(4),
        date: z
          .string()
          .regex(/^[a-z][a-zA-Z0-9]{0,62}(\.[a-z][a-zA-Z0-9]{0,62})?$/)
          .optional(),
      }),
    )
    .optional(),
  enabled: z.boolean().optional(),
});
export type ModelProps = z.infer<typeof modelPropsSchema>;

const flowKeySchema = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/, 'Use letters, digits and _ (start with a letter)');

/**
 * A status flow: the states a record moves through and the transitions between them, as data.
 * The shape is a subset of an XState machine config (initial, states, on, target, guard), so XState
 * tooling can read and draw it; the platform runs it itself (see @ew/runtime/flows).
 * The record's state lives in `field`, a field of type "status" on `object`. People and agents
 * change it only through transitions.
 */
export const flowPropsSchema = z.object({
  object: objectKeySchema,
  /** The status field holding the state (default "status"). */
  field: identSchema.default('status'),
  name: z.string().min(1).max(120),
  description: z.string().max(2000).optional(),
  initial: flowKeySchema,
  states: z.record(
    flowKeySchema,
    z.object({
      label: z.string().max(120).optional(),
      color: z.string().max(20).optional(),
      /** A final state has no way out. */
      type: z.enum(['final']).optional(),
      /**
       * Locked: the record and its lines cannot change or be deleted while here, except fields
       * marked editableWhenLocked; only transitions move it on (ADR 0021).
       */
      lock: z.boolean().optional(),
      on: z
        .record(
          flowKeySchema,
          z.object({
            target: flowKeySchema,
            label: z.string().max(120).optional(),
            /** Validation model (component id) whose checks must hold on the record for this transition. */
            guard: z.string().optional(),
            /**
             * Workspace roles allowed to make this transition, besides needing edit rights on the
             * record. Omitted: anyone who may edit the record.
             */
            roles: z
              .array(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/))
              .max(50)
              .optional(),
          }),
        )
        .optional(),
    }),
  ),
});
export type FlowProps = z.infer<typeof flowPropsSchema>;

/**
 * Values in workflow steps: plain JSON, where `{ "$formula": "..." }` anywhere inside is replaced
 * by the result of that formula (logic engine). Formulas see the trigger `record` (and `before` for
 * updates), the outputs of earlier steps by step id, and `item` inside an iterator.
 */
export const formulaRefSchema = z.object({ $formula: z.string().min(1).max(4000) }).strict();
export type WorkflowValue = null | string | number | boolean | { $formula: string } | WorkflowValue[] | { [key: string]: WorkflowValue };
export const workflowValueSchema: z.ZodType<WorkflowValue> = z.lazy(() =>
  z.union([
    z.null(),
    z.string().max(10_000),
    z.number(),
    z.boolean(),
    formulaRefSchema,
    z.array(workflowValueSchema).max(500),
    z.record(z.string(), workflowValueSchema),
  ]),
);

/** Who a human task goes to: anyone holding one of the roles, or the listed people (formulas giving user ids). */
export const assigneesSchema = z
  .object({
    roles: z
      .array(z.string().regex(/^[a-z][a-z0-9_]{1,39}$/))
      .max(20)
      .optional(),
    users: z.array(formulaRefSchema).max(20).optional(),
  })
  .strict()
  .refine((a) => (a.roles?.length ?? 0) + (a.users?.length ?? 0) > 0, 'Name at least one role or person');

/** ISO 8601 duration: P1D, PT4H, P1DT12H, PT30M. */
export const durationSchema = z.string().regex(/^P(?!$)(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+S)?)?$/, 'ISO 8601 duration, e.g. PT4H or P2D');

const stepId = identSchema;
/** Named, typed outputs a step promises (code and extension steps). */
export const stepOutputsSchema = z
  .record(identSchema, z.enum(['text', 'number', 'money', 'bool', 'date']))
  .refine((o) => Object.keys(o).length <= 50, 'At most 50 outputs');
const stepBase = { id: stepId, name: z.string().max(120).optional() };

export interface WorkflowStep {
  id: string;
  name?: string | undefined;
  type:
    | 'recordCreate'
    | 'recordUpdate'
    | 'recordTransition'
    | 'recordFind'
    | 'recordGroups'
    | 'command'
    | 'branch'
    | 'iterator'
    | 'delay'
    | 'fail'
    | 'approval'
    | 'form'
    | 'sendEmail'
    | 'sendMessage'
    | 'httpRequest'
    | 'code'
    | 'extension'
    | 'publishEvent'
    | 'aiAgent'
    | 'connectorAction';
  [key: string]: unknown;
}

/** "<module>.<name>@<version>" of a module event (see moduleEventSchema). */
const MODULE_EVENT_REF = z.string().regex(/^[a-z][a-z0-9-]{1,39}\.[a-z][a-zA-Z0-9]{0,39}@[1-9]\d{0,2}$/);

/** Steps that later packages provide; the change pipeline rejects them until then. */
export const UNAVAILABLE_STEP_TYPES = {
  /** SMS and WhatsApp come from messaging modules (their extension steps), not the platform. */
  sendMessage: 'WP-22',
} as const;

const connectionKey = z.string().regex(/^[a-z][a-zA-Z0-9]{1,39}$/);
/** Names of connector actions, triggers, inputs and fields (snake case allowed, as imported APIs use it). */
const connectorName = z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]{0,59}$/);
/** The connector and version a step or trigger was made with (ADR 0040); runs keep using that version. */
const connectorPin = {
  connector: z
    .string()
    .regex(/^[a-z][a-z0-9-]{1,39}$/)
    .optional(),
  version: z
    .string()
    .regex(/^\d{1,4}\.\d{1,4}\.\d{1,4}$/, 'A version such as 1.0.0')
    .optional(),
};

export const workflowStepSchema: z.ZodType<WorkflowStep> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z
      .object({ ...stepBase, type: z.literal('recordCreate'), object: objectKeySchema, values: z.record(identSchema, workflowValueSchema) })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('recordUpdate'),
        object: objectKeySchema,
        record: formulaRefSchema,
        values: z.record(identSchema, workflowValueSchema),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('recordTransition'),
        object: objectKeySchema,
        record: formulaRefSchema,
        event: z.string().min(1).max(60),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('recordFind'),
        object: objectKeySchema,
        filter: z
          .array(
            z
              .object({
                field: identSchema,
                op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'contains', 'in', 'isNull']),
                value: workflowValueSchema.optional(),
              })
              .strict(),
          )
          .max(20)
          .optional(),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('recordGroups'),
        object: objectKeySchema,
        /** Up to three fields or relation.field paths; `as` names the value for later steps. */
        groupBy: z.array(z.object({ field: fieldPathSchema, as: identSchema }).strict()).max(3),
        /** Number or money fields of the object, added up per group (named by the field). */
        sums: z.array(identSchema).min(1).max(6),
        filter: z
          .array(
            z
              .object({
                field: fieldPathSchema,
                op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn', 'isNull']),
                value: workflowValueSchema.optional(),
              })
              .strict(),
          )
          .max(20)
          .optional(),
        /** The run fails if there are more groups than this, so nothing acts on a partial list. */
        limit: z.number().int().min(1).max(100).optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('command'),
        command: z.string().regex(/^[a-z][a-zA-Z0-9]*(\.[a-z][a-zA-Z0-9]*)+$/),
        input: workflowValueSchema,
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('branch'),
        branches: z
          .array(
            z
              .object({
                when: z.string().min(1).max(4000),
                label: z.string().max(120).optional(),
                steps: z.array(workflowStepSchema).max(200),
              })
              .strict(),
          )
          .min(1)
          .max(20),
        otherwise: z.array(workflowStepSchema).max(200).optional(),
      })
      .strict(),
    z
      .object({ ...stepBase, type: z.literal('iterator'), over: formulaRefSchema, steps: z.array(workflowStepSchema).min(1).max(200) })
      .strict(),
    /** Stop the run with a message saying why (a branch's "otherwise" when the record is not ready). */
    z.object({ ...stepBase, type: z.literal('fail'), message: workflowValueSchema }).strict(),
    z
      .object({ ...stepBase, type: z.literal('delay'), for: durationSchema.optional(), until: formulaRefSchema.optional() })
      .strict()
      .refine((d) => (d.for === undefined) !== (d.until === undefined), 'Give either "for" or "until"'),
    z
      .object({
        ...stepBase,
        type: z.literal('approval'),
        title: z.string().min(1).max(200),
        description: workflowValueSchema.optional(),
        assignees: assigneesSchema,
        timeout: durationSchema.optional(),
        /** What happens when nobody decides in time: continue with decision "expired", or fail the run. */
        onTimeout: z.enum(['continue', 'fail']).optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('form'),
        title: z.string().min(1).max(200),
        assignees: assigneesSchema,
        fields: z
          .array(
            z
              .object({
                key: identSchema,
                label: z.string().min(1).max(120),
                type: z.enum(['text', 'number', 'money', 'bool', 'date']),
                required: z.boolean().optional(),
              })
              .strict(),
          )
          .min(1)
          .max(50),
        timeout: durationSchema.optional(),
        onTimeout: z.enum(['continue', 'fail']).optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('code'),
        language: z.literal('javascript'),
        /** A function body that receives `input` and returns JSON. Runs sandboxed: no network, no files, bounded time and memory. */
        source: z.string().min(1).max(100_000),
        input: workflowValueSchema.optional(),
        /** Declared outputs: later steps can use them in formulas. Without them the output is kept but not typed. */
        outputs: stepOutputsSchema.optional(),
        timeoutMs: z.number().int().min(10).max(5000).optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('extension'),
        /** "<module key>.<extension id>" of a workflow.step extension of an installed module. */
        extension: z.string().regex(/^[a-z][a-z0-9-]*\.[a-z][a-zA-Z0-9]{0,39}$/),
        input: workflowValueSchema.optional(),
        outputs: stepOutputsSchema.optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('httpRequest'),
        /** A web API connection of the workspace (its key). */
        connection: z.string().regex(/^[a-z][a-zA-Z0-9]{1,39}$/),
        method: z.enum(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']),
        /** Path under the connection's base URL. */
        path: workflowValueSchema,
        query: z.record(z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/), workflowValueSchema).optional(),
        headers: z.record(z.string().regex(/^[A-Za-z0-9-]{1,64}$/), workflowValueSchema).optional(),
        body: workflowValueSchema.optional(),
        /** Fields of the JSON response that later steps use; status and ok are always there. */
        outputs: stepOutputsSchema.optional(),
        /** Fail the run on a 4xx or 5xx answer (default). With false, later steps check `ok`. */
        failOnError: z.boolean().optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('sendEmail'),
        /** An SMTP connection of the workspace (its key). */
        connection: z.string().regex(/^[a-z][a-zA-Z0-9]{1,39}$/),
        /** One address or a list. */
        to: workflowValueSchema,
        cc: workflowValueSchema.optional(),
        subject: workflowValueSchema,
        text: workflowValueSchema,
        html: workflowValueSchema.optional(),
        /** Documents (ADR 0047) made when the email is sent: which one, and of which record (its id). */
        attachments: z
          .array(z.object({ document: z.string().regex(/^document:[a-zA-Z0-9._-]{3,160}$/), record: workflowValueSchema }).strict())
          .max(5)
          .optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('publishEvent'),
        /**
         * "<module>.<name>@<version>": an event the module that defines this workflow publishes.
         * Only that module's workflows may publish it; the workspace's own workflows listen to it.
         */
        event: MODULE_EVENT_REF,
        payload: z.record(z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/), workflowValueSchema),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('connectorAction'),
        /** A connector connection of the workspace (its key) (ADR 0038). */
        connection: connectionKey,
        ...connectorPin,
        /** The connector's action. */
        action: connectorName,
        input: z.record(connectorName, workflowValueSchema).optional(),
        /** The action's result fields later steps use (the editor fills them from the action); status and ok are always there. */
        outputs: stepOutputsSchema.optional(),
        /** Fail the run when the service answers with an error (default). With false, later steps check `ok`. */
        failOnError: z.boolean().optional(),
      })
      .strict(),
    z
      .object({
        ...stepBase,
        type: z.literal('aiAgent'),
        /** What to write, such as "Summarise these sales for the team in five lines". */
        instructions: workflowValueSchema,
        /** The data to work from (earlier steps' results); sent to the workspace's model. */
        input: workflowValueSchema.optional(),
        /** About how long the text may be. */
        maxWords: z.number().int().min(10).max(2000).optional(),
      })
      .strict(),
    ...(['sendMessage'] as const).map((t) => z.looseObject({ ...stepBase, type: z.literal(t) })),
  ]),
);

export const workflowTriggerSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('recordEvent'),
      object: objectKeySchema,
      event: z.enum(['created', 'updated', 'deleted', 'restored', 'transitioned']),
      /** Start only when this formula (over `record`, and `before` for updates) is true. */
      condition: z.string().min(1).max(4000).optional(),
      /** transitioned: only for this event or target state. */
      transitionEvent: z.string().max(60).optional(),
      toState: z.string().max(60).optional(),
    })
    .strict(),
  z.object({ type: z.literal('manual'), object: objectKeySchema.optional() }).strict(),
  z
    .object({
      type: z.literal('schedule'),
      /** Five-field cron ("minute hour day month weekday"), e.g. "30 8 * * 1-5". */
      cron: z.string().min(9).max(120),
      /** IANA time zone; default: the workspace's. */
      timeZone: z.string().max(64).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('webhook'),
      /** The URL path: POST /v1/hooks/<workspace>/<path>, signed with the workflow's secret. */
      path: z.string().regex(/^[a-z0-9-]{3,60}$/),
      /** The JSON fields of the request body that formulas see as `payload` (others are ignored). */
      fields: stepOutputsSchema.default({}),
    })
    .strict(),
  z
    .object({
      type: z.literal('connector'),
      /** A connector connection of the workspace (its key) (ADR 0038). */
      connection: connectionKey,
      ...connectorPin,
      /** The connector's trigger: polled by the platform or sent by the service to the workflow's own address. */
      trigger: connectorName,
      /** The trigger's settings (such as which channel or board). */
      input: z.record(connectorName, z.union([z.string().max(2000), z.number(), z.boolean()])).optional(),
      /** The item fields that formulas see as `payload` (the editor fills them from the trigger). */
      fields: stepOutputsSchema.default({}),
      /** Start only when this formula (over `payload`) is true. */
      condition: z.string().min(1).max(4000).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('moduleEvent'),
      /** "<module>.<name>@<version>" of an event an installed module publishes; formulas see its payload as `event`. */
      event: MODULE_EVENT_REF,
      /** Start only when this formula (over `event`) is true. */
      condition: z.string().min(1).max(4000).optional(),
    })
    .strict(),
]);
export type WorkflowTrigger = z.infer<typeof workflowTriggerSchema>;

/** Triggers that need a later package; the change pipeline rejects them until then. */
export const UNAVAILABLE_TRIGGERS: Readonly<Record<string, string>> = {};

/**
 * A workflow: steps that run when something happens. A run acts as the person (or agent) whose
 * change started it, so automation never does more than that person may. Scheduled and webhook
 * runs act as the person who last saved the workflow.
 */
export const workflowPropsSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(2000).optional(),
  trigger: workflowTriggerSchema,
  steps: z.array(workflowStepSchema).min(1).max(200),
  enabled: z.boolean().optional(),
});
export type WorkflowProps = z.infer<typeof workflowPropsSchema>;

/**
 * The engine type that holds a field's value (record values use the engine's JSON conventions).
 * json, file and image fields have none: formulas cannot read them.
 */
export const FIELD_ENGINE_TYPE: Readonly<Record<FieldType, unknown>> = {
  text: 'text',
  longText: 'text',
  email: 'text',
  phone: 'text',
  url: 'text',
  select: 'text',
  status: 'text',
  relation: 'text',
  datetime: 'text',
  integer: 'number',
  decimal: 'number',
  money: 'money',
  boolean: 'bool',
  date: 'date',
  multiSelect: { list: 'text' },
  json: undefined,
  file: undefined,
  image: undefined,
};

/**
 * A field of the reported object, or of the record a relation points to: "date", "entry.date".
 */
const fieldPathSchema = z.string().regex(/^[a-z][a-zA-Z0-9]{0,62}(\.[a-z][a-zA-Z0-9]{0,62})?$/, 'A field, or relation.field');
const reportFilterSchema = z.object({
  field: fieldPathSchema,
  op: z.enum(['eq', 'neq', 'gt', 'gte', 'lt', 'lte', 'in', 'notIn', 'isNull']),
  value: z
    .union([
      z.string().max(200),
      z.number(),
      z.boolean(),
      z.array(z.union([z.string().max(200), z.number()])).max(50),
      /** A day relative to the report's date: { days: -30 } is thirty days before it. */
      z.object({ days: z.number().int().min(-36600).max(36600) }).strict(),
    ])
    .optional(),
});

/**
 * One row of a report: a section that totals the records matching its filter, one line per value of
 * `by` (each account) or a single line; a total of other rows; or a heading. `sign: -1` shows the
 * value the other way round (income as credit minus debit). Rows merge layer by layer by id.
 */
export const reportElementSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(['section', 'total', 'heading']),
  position: z.number().optional(),
  hidden: z.boolean().optional(),
  label: z.string().min(1).max(120),
  filter: z.array(reportFilterSchema).max(10).optional(),
  /** section: one line per value of this field (a relation shows its records). */
  by: fieldPathSchema.optional(),
  /** section with `by` on a relation: fields of the target that name each line ("code", "name"). */
  labelFields: z.array(identSchema).max(3).optional(),
  sign: z.union([z.literal(1), z.literal(-1)]).optional(),
  /** total: the rows it adds up, each with its sign. */
  of: z
    .array(z.object({ row: z.string().min(1).max(80), sign: z.union([z.literal(1), z.literal(-1)]).optional() }))
    .max(20)
    .optional(),
  /** section: leave out lines whose every cell is zero or empty. */
  hideEmpty: z.boolean().optional(),
});
export type ReportElement = z.infer<typeof reportElementSchema>;

/**
 * A statement (ADR 0022): sections of one object's records, a line per value of a field, signed
 * totals, current and comparison columns. A record's value is its sums added and subtracted.
 */
export const statementDatasetSchema = z.object({
  kind: z.literal('statement'),
  object: objectKeySchema,
  /** The date that puts a record in a period ("entry.date"). */
  date: fieldPathSchema,
  /** Filters every row shares ("entry.status" in posted, reversed). */
  filter: z.array(reportFilterSchema).max(10).optional(),
  /** Sums by name, each of a number or money field of the object. */
  sums: z.record(identSchema, identSchema),
  /** A record's value: these sums added, those subtracted. */
  value: z.object({ add: z.array(identSchema).max(6), subtract: z.array(identSchema).max(6).optional() }),
  /**
   * value: the signed value. positive / negative: the value in one of two columns by its sign (a
   * trial balance's debit and credit). Any sum name: that sum. `when: previous` is the comparison
   * period (the report's compare setting; for a statement without one, the period just before).
   */
  columns: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        label: z.string().min(1).max(60),
        show: z.string().regex(/^(value|positive|negative|[a-z][a-zA-Z0-9]{0,40})$/),
        when: z.enum(['current', 'previous']).optional(),
      }),
    )
    .min(1)
    .max(6),
  elements: z.array(reportElementSchema).max(200),
});
export type StatementDataset = z.infer<typeof statementDatasetSchema>;

export const REPORT_BUCKETS = ['day', 'week', 'month', 'quarter', 'year', 'weekday', 'hour'] as const;
export const REPORT_MEASURE_OPS = ['count', 'sum', 'avg', 'min', 'max', 'countDistinct'] as const;

/** Records of one object, grouped (up to two dimensions) and measured; formulas over the measures. */
export const groupsDatasetSchema = z.object({
  kind: z.literal('groups'),
  object: objectKeySchema,
  /** The date that puts a record in the period; without one the period does not apply. */
  date: fieldPathSchema.optional(),
  filter: z.array(reportFilterSchema).max(10).optional(),
  dimensions: z
    .array(
      z.object({
        id: identSchema,
        label: z.string().min(1).max(80).optional(),
        field: fieldPathSchema,
        bucket: z.enum(REPORT_BUCKETS).optional(),
        /** A relation's records are named by these fields of the target ("code", "name"). */
        labelFields: z.array(identSchema).max(3).optional(),
      }),
    )
    .max(2)
    .optional(),
  measures: z
    .array(
      z.object({
        id: identSchema,
        label: z.string().min(1).max(80),
        op: z.enum(REPORT_MEASURE_OPS),
        /** A field of the object; none for count. */
        field: identSchema.optional(),
        /** Only records that pass these count (a conditional measure). */
        filter: z.array(reportFilterSchema).max(10).optional(),
      }),
    )
    .min(1)
    .max(8),
  /** In the platform's formula language, over measure ids and earlier formulas. */
  formulas: z
    .array(
      z.object({
        id: identSchema,
        label: z.string().min(1).max(80),
        formula: z.string().min(1).max(2000),
        format: z.enum(['number', 'percent', 'money']).optional(),
      }),
    )
    .max(8)
    .optional(),
  sort: z.object({ by: z.string().min(1).max(64), direction: z.enum(['asc', 'desc']) }).optional(),
  top: z.number().int().min(1).max(100).optional(),
  /** With top: the rest added up into one Other row (count and sum measures). */
  other: z.boolean().optional(),
  /** Running totals along the first dimension. */
  cumulative: z.array(identSchema).max(8).optional(),
});
export type GroupsDataset = z.infer<typeof groupsDatasetSchema>;

/** A list of records (largest payments, overdue invoices). */
export const recordsDatasetSchema = z.object({
  kind: z.literal('records'),
  object: objectKeySchema,
  date: identSchema.optional(),
  filter: z.array(reportFilterSchema).max(10).optional(),
  fields: z.array(identSchema).min(1).max(8),
  sort: z.object({ field: identSchema, direction: z.enum(['asc', 'desc']) }).optional(),
  limit: z.number().int().min(1).max(100).optional(),
});
export type RecordsDataset = z.infer<typeof recordsDatasetSchema>;

export const reportDatasetSchema = z.discriminatedUnion('kind', [groupsDatasetSchema, statementDatasetSchema, recordsDatasetSchema]);
export type ReportDataset = z.infer<typeof reportDatasetSchema>;

export const REPORT_BLOCK_KINDS = [
  'kpi',
  'gauge',
  'progress',
  'line',
  'area',
  'bar',
  'stackedBar',
  'combo',
  'donut',
  'treemap',
  'funnel',
  'heatmap',
  'calendar',
  'scatter',
  'waterfall',
  'table',
  'pivot',
  'statement',
  'text',
] as const;
export type ReportBlockKind = (typeof REPORT_BLOCK_KINDS)[number];

/**
 * One block of a report: a dataset shown as one kind of visual. Blocks merge layer by layer by id,
 * so a workspace can change one block of a module's report.
 */
export const reportBlockSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(REPORT_BLOCK_KINDS),
  title: z.string().max(120).optional(),
  description: z.string().max(500).optional(),
  dataset: identSchema.optional(),
  /** Columns of twelve. */
  width: z.union([z.literal(3), z.literal(4), z.literal(6), z.literal(8), z.literal(12)]).optional(),
  position: z.number().optional(),
  hidden: z.boolean().optional(),
  /** On a dashboard: the report and block it was pinned from (ADR 0036). */
  source: z.object({ report: z.string().regex(/^report:[a-zA-Z0-9._-]{3,160}$/), block: z.string().min(1).max(80) }).optional(),
  /** Measures or formulas of the dataset it shows (default: the first). */
  measures: z.array(identSchema).max(6).optional(),
  /**
   * Its own colours, replacing the report's: series in order, or the low and high (and middle) of a
   * heatmap or calendar.
   */
  colors: z.array(hexColorSchema).min(1).max(8).optional(),
  options: z
    .object({
      /** kpi: a sparkline over the dataset's first date dimension. */
      trend: z.boolean().optional(),
      /** kpi: the change against the comparison period. */
      compare: z.boolean().optional(),
      /** kpi, gauge, progress: a number, or a measure or formula id. */
      target: z.union([z.number(), identSchema]).optional(),
      /** A rise is bad news (costs): changes show the other way round. */
      lowerIsBetter: z.boolean().optional(),
      stacked: z.boolean().optional(),
      horizontal: z.boolean().optional(),
      /** bar, stackedBar: shares of 100%. */
      percent: z.boolean().optional(),
      /** combo: measures drawn as lines over the bars. */
      lines: z.array(identSchema).max(5).optional(),
      /** waterfall: the steps, each a statement row or a measure; a total step shows the running total. */
      steps: z
        .array(
          z.object({
            label: z.string().min(1).max(60),
            row: z.string().min(1).max(80).optional(),
            measure: identSchema.optional(),
            total: z.boolean().optional(),
            sign: z.union([z.literal(1), z.literal(-1)]).optional(),
          }),
        )
        .max(12)
        .optional(),
      /** table, pivot: a totals row. */
      totals: z.boolean().optional(),
      /** text: the words. */
      text: z.string().max(4000).optional(),
    })
    .strict()
    .optional(),
});
export type ReportBlock = z.infer<typeof reportBlockSchema>;

export const REPORT_RANGE_PRESETS = [
  'thisMonth',
  'lastMonth',
  'thisQuarter',
  'lastQuarter',
  'thisYear',
  'lastYear',
  'last30Days',
  'last90Days',
  'last12Months',
] as const;
export const REPORT_AS_OF_PRESETS = ['today', 'endOfLastMonth', 'endOfLastQuarter', 'endOfLastYear'] as const;

/**
 * A report (ADR 0024): named datasets and the blocks that show them, calculated when it is opened.
 * `period` says what the period control picks: a range, a date (everything up to it), or nothing.
 */
export const reportPropsSchema = z.object({
  name: z.string().min(1).max(120),
  /** dashboard: blocks pinned from other reports (ADR 0036). */
  kind: z.enum(['report', 'dashboard']).optional(),
  /** The first screen of its module: above the module's records in the sidebar. */
  front: z.boolean().optional(),
  description: z.string().max(2000).optional(),
  icon: z.string().max(40).optional(),
  period: z.enum(['range', 'asOf', 'none']),
  /** The report's colours, replacing the workspace's palette (spec settings-and-currency section 6). */
  palette: z
    .object({
      preset: z.enum(PALETTE_PRESETS).optional(),
      series: z.array(hexColorSchema).min(1).max(8).optional(),
      sequential: z.tuple([hexColorSchema, hexColorSchema]).optional(),
    })
    .optional(),
  defaultPeriod: z.enum([...REPORT_RANGE_PRESETS, ...REPORT_AS_OF_PRESETS]).optional(),
  /** What the page opens comparing with; people can change it. */
  compare: z.enum(['none', 'previous', 'lastYear']).optional(),
  datasets: z.record(identSchema, reportDatasetSchema),
  elements: z.array(reportBlockSchema).max(40),
});
export type ReportProps = z.infer<typeof reportPropsSchema>;

/** A file of the module that ships the sample, as the value of a file or image field. */
export const sampleFileSchema = z
  .object({ $file: z.string().regex(/^[a-z0-9][a-z0-9/_-]{0,150}\.[a-z0-9]{1,8}$/, 'A path in the module, such as samples/tent.jpg') })
  .strict();
/** A value of a sample record that points at another one: `{ "$ref": "amina" }`. */
export const sampleRefSchema = z.object({ $ref: z.string().min(1).max(80) }).strict();
/** A day relative to the day the sample is loaded, with a time of day for a date-time field. */
export const sampleDaySchema = z
  .object({
    $day: z.number().int().min(-3650).max(3650),
    $time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM')
      .optional(),
  })
  .strict();

/** One step of a sample: a record to create, or a later change to one created before it. */
export const sampleElementSchema = z
  .object({
    id: z.string().min(1).max(80),
    position: z.number().optional(),
    object: objectKeySchema.optional(),
    /** The id of the earlier element whose record this step changes. */
    change: z.string().min(1).max(80).optional(),
    /** What someone would type; relations and dates may use `$ref` and `$day`. */
    values: z.record(identSchema, z.unknown()).default({}),
    /** Status changes made after the values, in order. */
    events: z.array(z.string().min(1).max(60)).max(20).default([]),
  })
  .refine((e) => (e.object === undefined) !== (e.change === undefined), 'Name the object of a new record, or the element to change');
export type SampleElement = z.infer<typeof sampleElementSchema>;

/** Sample records for demos (ADR 0045), as a script run from top to bottom. */
export const samplePropsSchema = z.object({
  name: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  elements: z.array(sampleElementSchema).max(500),
});
export type SampleProps = z.infer<typeof samplePropsSchema>;

/** A sample's steps in the order they run: by position, then as written. */
export function sampleSteps(elements: readonly SampleElement[]): SampleElement[] {
  return elements
    .map((e, i) => ({ e, i }))
    .sort((a, b) => (a.e.position ?? a.i) - (b.e.position ?? b.i) || a.i - b.i)
    .map((x) => x.e);
}

const printedFieldSchema = z.object({ field: identSchema, label: z.string().min(1).max(60).optional() }).strict();
/** A field, or one of a linked record: "due", "customer.phone", "booking.customer.phone". */
const linkedFieldSchema = z
  .string()
  .regex(/^[a-z][a-zA-Z0-9]{0,39}(\.[a-z][a-zA-Z0-9]{0,39}){0,2}$/, 'a field, or a field of a linked record');

/** One printed document of an object, such as a quote (ADR 0047). It says what is printed, not where. */
export const documentPropsSchema = z
  .object({
    /** Its name in menus and in the file's name. */
    name: z.string().trim().min(1).max(60),
    object: objectKeySchema,
    /** Printed at the top instead of the name. */
    heading: z.string().trim().min(1).max(60).optional(),
    /** Stages of the record it is offered in; every stage unless set. */
    stages: z.array(identSchema).min(1).max(20).optional(),
    /** Who it is for: a linked record, by its name, and these fields of it. */
    party: z
      .object({ field: linkedFieldSchema, label: z.string().min(1).max(60).optional(), fields: z.array(identSchema).max(6).optional() })
      .strict()
      .optional(),
    fields: z
      .array(printedFieldSchema.extend({ field: linkedFieldSchema }))
      .max(20)
      .optional(),
    /** The records that are part of this one, as a table in the order they were entered. */
    lines: z
      .object({ object: objectKeySchema, via: identSchema, columns: z.array(printedFieldSchema).min(1).max(8) })
      .strict()
      .optional(),
    /** Amounts of the record itself; the last one stands out. */
    totals: z.array(printedFieldSchema).max(10).optional(),
    /** Fixed text, or a text field of the record. */
    notes: z
      .array(
        z
          .object({
            label: z.string().min(1).max(60).optional(),
            text: z.string().trim().min(1).max(2000).optional(),
            field: identSchema.optional(),
          })
          .strict()
          .refine((n) => (n.text === undefined) !== (n.field === undefined), 'a note has either text or a field'),
      )
      .max(5)
      .optional(),
    /** Lines to sign on, such as "Received by". */
    signatures: z.array(z.string().trim().min(1).max(60)).max(3).optional(),
    footer: z.string().trim().min(1).max(300).optional(),
  })
  .strict();
export type DocumentProps = z.infer<typeof documentPropsSchema>;

export const COMPONENT_TYPES = [
  'object',
  'field',
  'view',
  'model',
  'flow',
  'workflow',
  'layout',
  'navigation',
  'screen',
  'report',
  'settings',
  'sample',
  'document',
] as const;
export const componentTypeSchema = z.enum(COMPONENT_TYPES);
export type ComponentType = z.infer<typeof componentTypeSchema>;

export const PROPS_SCHEMA_BY_TYPE = {
  object: objectPropsSchema,
  field: fieldPropsSchema,
  view: viewPropsSchema,
  model: modelPropsSchema,
  flow: flowPropsSchema,
  workflow: workflowPropsSchema,
  layout: layoutPropsSchema,
  navigation: navigationPropsSchema,
  screen: screenPropsSchema,
  report: reportPropsSchema,
  settings: settingsPropsSchema,
  sample: samplePropsSchema,
  document: documentPropsSchema,
} as const;

export interface PropsByType {
  object: ObjectProps;
  field: FieldProps;
  view: ViewProps;
  model: ModelProps;
  flow: FlowProps;
  workflow: WorkflowProps;
  layout: LayoutProps;
  navigation: NavigationProps;
  screen: ScreenProps;
  report: ReportProps;
  settings: SettingsProps;
  sample: SampleProps;
  document: DocumentProps;
}

/** Component id conventions: "object:ledger.journalEntry", "field:ledger.journalEntry.memo", "view:...". */
export const componentIdSchema = z
  .string()
  .regex(/^(object|field|view|model|flow|workflow|layout|navigation|screen|report|settings|sample|document):[a-zA-Z0-9._-]{3,160}$/);

/** A full definition, contributed by the layer that introduces the component. */
export const componentDefinitionSchema = z.object({
  op: z.literal('define'),
  id: componentIdSchema,
  type: componentTypeSchema,
  props: z.record(z.string(), z.unknown()),
  /** Ownership per property; unlisted properties are customizable. */
  ownership: z.record(z.string(), ownershipSchema).optional(),
});

/** A patch from a higher layer. Element arrays (view.elements) merge by element id. */
export const componentPatchSchema = z.object({
  op: z.literal('patch'),
  id: componentIdSchema,
  props: z.record(z.string(), z.unknown()).optional(),
  /** Element-wise merge for `elements`: upsert by id. */
  elements: z.array(z.record(z.string(), z.unknown())).optional(),
  /** Element ids to remove from the merged result. */
  removeElements: z.array(z.string()).optional(),
});

export const layerEntrySchema = z.discriminatedUnion('op', [componentDefinitionSchema, componentPatchSchema]);
export type ComponentDefinition = z.infer<typeof componentDefinitionSchema>;
export type ComponentPatch = z.infer<typeof componentPatchSchema>;
export type LayerEntry = z.infer<typeof layerEntrySchema>;

export const LAYER_KINDS = ['platform', 'module', 'tenant'] as const;
export type LayerKind = (typeof LAYER_KINDS)[number];

export const layerSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(LAYER_KINDS),
  /** Module key for module layers. */
  module: z.string().optional(),
  version: z.string().optional(),
  entries: z.array(layerEntrySchema),
});
export type Layer = z.infer<typeof layerSchema>;

export function objectComponentId(objectKey: string): string {
  return `object:${objectKey}`;
}
export function fieldComponentId(objectKey: string, fieldKey: string): string {
  return `field:${objectKey}.${fieldKey}`;
}
export function namespaceOf(objectKey: string): string {
  const ns = objectKey.split('.')[0];
  if (ns === undefined || ns === '') throw new Error(`Invalid object key ${objectKey}`);
  return ns;
}
