/** Record layouts, the sidebar and full-window screens. */
import { z } from 'zod';
import { identSchema, objectKeySchema } from './names';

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

/** A full-window screen made of screen blocks (a till, a check-in desk, a kitchen). */
export const screenElementSchema = z.object({
  id: z.string().min(1).max(80),
  kind: z.enum(['tiles', 'basket', 'queue']),
  position: z.number().optional(),
  hidden: z.boolean().optional(),
  label: z.string().max(120).optional(),
  /** tiles: the records to pick from. basket: the record being put together. queue: the records waiting. */
  object: objectKeySchema,
  /** tiles: the field shown under the name (e.g. price) and the select field to group by. */
  subtitle: identSchema.optional(),
  groupBy: identSchema.optional(),
  /** basket: fields to fill in on the record, such as the table. queue: fields shown on each card. */
  fields: z.array(identSchema).max(6).optional(),
  /** queue: the stages in which a record waits here. */
  stages: z.array(z.string().min(1).max(60)).min(1).max(10).optional(),
  /** queue: the field that says who is first, lowest first; the oldest record unless set. */
  first: identSchema.optional(),
  /**
   * basket and queue: the line object, its link to the record and to the picked record, its quantity and
   * its amount. `only` names a yes/no field: a queue shows the lines in which it is yes.
   */
  lines: z
    .object({
      object: objectKeySchema,
      via: identSchema,
      item: identSchema,
      quantity: identSchema.optional(),
      amount: identSchema.optional(),
      only: identSchema.optional(),
    })
    .optional(),
  /** basket: the total field. basket and queue: the transitions shown as big buttons. */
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
