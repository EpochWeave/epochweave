import type { LayoutElement, LayoutProps } from '@ew/shared/contracts';
import type { FieldInfo, ObjectInfo, WorkspaceMeta } from './metadata';

export type Template = LayoutProps['template'];

/**
 * The layout a record page draws: the object's own layout component, or one generated from its
 * fields. Saving a generated layout in edit mode stores it as `id`.
 */
export interface PageLayout {
  readonly id: string;
  readonly name: string;
  readonly template: Template;
  readonly elements: readonly LayoutElement[];
  /** True when nobody saved it yet: it was generated from the fields. */
  readonly generated: boolean;
  /** "module:<key>", "tenant", or undefined when generated. */
  readonly definedBy?: string;
  /** Objects using it (the edit bar names them). */
  readonly usedBy: readonly string[];
}

/** People and companies show a picture or initials; nothing else does. */
export function pictureKind(meta: WorkspaceMeta, objectKey: string): 'person' | 'company' | undefined {
  return meta.object(objectKey)?.props.picture?.kind;
}

/** Up to two initials of a name: "Wanjiru Kamau" -> "WK". */
export function initials(name: string): string {
  const words = name
    .trim()
    .split(/\s+/)
    .filter((w) => w !== '');
  const letters = words.length > 1 ? [words[0], words[words.length - 1]] : words.slice(0, 1);
  return letters
    .map((w) => {
      const c = (w ?? '').codePointAt(0);
      return c === undefined ? '' : String.fromCodePoint(c);
    })
    .join('')
    .toUpperCase();
}

/** A stable tint for an avatar, from the name (so a person keeps one colour everywhere). */
export function avatarTint(name: string): number {
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) % 997;
  return h % 6;
}

/** Which starting layout fits an object, from what it is and what is part of it. */
export function templateFor(meta: WorkspaceMeta, objectKey: string): Template {
  const pic = pictureKind(meta, objectKey);
  if (pic !== undefined) return pic;
  const kids = meta.children(objectKey);
  if (kids.length === 0) return 'standard';
  const talk = kids.some(
    (k) =>
      meta.fields(k.object.props.key).some((f) => f.props.type === 'longText') &&
      !meta.fields(k.object.props.key).some((f) => f.props.type === 'money'),
  );
  return talk ? 'work' : 'document';
}

const CONTACT: ReadonlySet<string> = new Set(['email', 'phone', 'url']);

/** A tenant layout id for an object that has none yet: "layout:custom.<ns>_<name>". */
export function newLayoutId(objectKey: string): string {
  return `layout:custom.${objectKey.replace('.', '_')}`;
}

/**
 * A layout generated from an object's fields, so every object has a good page before anyone
 * arranges it: the stage list, its fields in sections, then tabs of blocks that suit the template.
 */
export function generateLayout(meta: WorkspaceMeta, objectKey: string): PageLayout {
  const o = meta.object(objectKey);
  const template = templateFor(meta, objectKey);
  const title = meta.titleField(objectKey)?.props.key;
  const picture = o?.props.picture?.field;
  const calculated = meta.calculatedFields(objectKey);
  const fields = meta
    .fields(objectKey)
    .filter((f) => f.props.key !== title && f.props.key !== picture && f.props.type !== 'status' && f.props.type !== 'json');
  const els: LayoutElement[] = [];
  const add = (e: LayoutElement): void => {
    els.push({ ...e, position: els.length });
  };
  if (meta.flows(objectKey).length > 0) add({ id: 'stage', kind: 'section', stage: true, label: 'Stage' });
  const section = (id: string, label: string, list: readonly FieldInfo[]): void => {
    if (list.length === 0) return;
    add({ id, kind: 'section', label });
    for (const f of list) add({ id: `f_${f.props.key}`, kind: 'field', parent: id, field: f.props.key });
  };
  if (template === 'person' || template === 'company') {
    section(
      'contact',
      'Contact',
      fields.filter((f) => CONTACT.has(f.props.type)),
    );
    section(
      'details',
      'Details',
      fields.filter((f) => !CONTACT.has(f.props.type)),
    );
  } else {
    section(
      'details',
      'Details',
      fields.filter((f) => !calculated.has(f.props.key)),
    );
    section(
      'totals',
      'Totals',
      fields.filter((f) => calculated.has(f.props.key)),
    );
  }
  const tab = (id: string, label: string): void => {
    add({ id, kind: 'tab', label });
  };
  const block = (parent: string, id: string, b: Omit<LayoutElement, 'id' | 'kind' | 'parent'>): void => {
    add({ id, kind: 'block', parent, ...b });
  };
  const money = fields.filter((f) => f.props.type === 'money');
  const totals = money.filter((f) => calculated.has(f.props.key)).map((f) => f.props.key);
  if (template === 'document') {
    // The lines a block shows unless it says which, then the others that have a price: parts beside the labour.
    const priced = meta.children(objectKey).filter((k) => meta.fields(k.object.props.key).some((f) => f.props.type === 'money'));
    const others = priced.slice(1, 5).map((k) => k.object.props.key);
    tab('documentTab', 'Document');
    block('documentTab', 'paper', {
      block: 'document',
      fields: fields
        .filter((f) => !calculated.has(f.props.key) && (f.props.type === 'relation' || f.props.type === 'date'))
        .map((f) => f.props.key)
        .slice(0, 6),
      ...(others.length > 0 ? { tables: others.map((object) => ({ object })) } : {}),
      totals,
    });
    tab('linesTab', 'Lines');
    block('linesTab', 'lines', { block: 'lines', totals: others.length > 0 ? [] : totals });
    for (const object of others) block('linesTab', `lines_${object.replace('.', '_')}`, { block: 'lines', object });
  } else if (template === 'work') {
    tab('talk', 'Conversation');
    block('talk', 'conversation', { block: 'conversation' });
  } else {
    tab('overview', 'Overview');
    const figures = [...money, ...fields.filter((f) => f.props.type === 'date')].slice(0, 4);
    if (figures.length > 0)
      block('overview', 'figures', { block: 'highlights', figures: figures.map((f) => ({ id: f.props.key, field: f.props.key })) });
    for (const l of meta.linking(objectKey).slice(0, 4))
      block('overview', `rel_${l.object.props.key.replace('.', '_')}_${l.via.props.key}`, {
        block: 'related',
        object: l.object.props.key,
        via: l.via.props.key,
        label: l.object.props.labelPlural,
      });
  }
  tab('historyTab', 'History');
  block('historyTab', 'history', { block: 'timeline' });
  const hasRuns = meta
    .workflows()
    .some(
      (w) =>
        (w.props.trigger.type === 'manual' && w.props.trigger.object === objectKey) ||
        (w.props.trigger.type === 'recordEvent' && w.props.trigger.object === objectKey),
    );
  if (hasRuns) block('historyTab', 'runs', { block: 'runs' });
  return {
    id: newLayoutId(objectKey),
    name: `${o?.props.labelSingular ?? 'Record'} page`,
    template,
    elements: els,
    generated: true,
    usedBy: [objectKey],
  };
}

/** The layout of an object's record pages. */
export function layoutFor(meta: WorkspaceMeta, objectKey: string): PageLayout {
  const id = meta.object(objectKey)?.props.layout;
  const c = id !== undefined ? meta.layout(id) : undefined;
  if (!c || id === undefined) return generateLayout(meta, objectKey);
  return {
    id,
    name: c.props.name,
    template: c.props.template,
    elements: c.props.elements,
    generated: false,
    definedBy: c.definedBy,
    usedBy: meta.layoutUsers(id).map((x) => x.props.key),
  };
}

/** Elements of one kind under a parent, in their order. */
export function childrenOf(elements: readonly LayoutElement[], kind: LayoutElement['kind'], parent?: string): LayoutElement[] {
  return elements
    .map((e, i) => ({ e, i }))
    .filter(({ e }) => e.kind === kind && (parent === undefined ? true : e.parent === parent))
    .sort((a, b) => (a.e.position ?? a.i) - (b.e.position ?? b.i) || a.i - b.i)
    .map(({ e }) => e);
}

/** A section's fields that this object has, in order (a shared layout skips the ones it lacks). */
export function sectionFields(meta: WorkspaceMeta, objectKey: string, elements: readonly LayoutElement[], section: string): FieldInfo[] {
  return childrenOf(elements, 'field', section)
    .filter((e) => e.hidden !== true)
    .map((e) => meta.field(objectKey, e.field ?? ''))
    .filter((f): f is FieldInfo => f !== undefined && f.props.hidden !== true);
}

/** Whether a block or field shows for a record in this stage, place and device. */
export function shows(e: LayoutElement, at: { stage?: string; drawer?: boolean; phone?: boolean }): boolean {
  if (e.hidden === true) return false;
  if (e.showWhen !== undefined && (at.stage === undefined || !e.showWhen.stages.includes(at.stage))) return false;
  if (at.drawer === true && e.drawer === false) return false;
  if (at.phone === true && e.phone === false) return false;
  return true;
}

// Editing: pure changes to element lists, used by edit mode (and undone by keeping old lists).

/** Move an element to a new index among its siblings (same kind and parent); positions renumber. */
export function moveElement(elements: readonly LayoutElement[], id: string, to: number): LayoutElement[] {
  const me = elements.find((e) => e.id === id);
  if (!me) return [...elements];
  const siblings = childrenOf(elements, me.kind, me.parent);
  const from = siblings.findIndex((e) => e.id === id);
  const target = Math.max(0, Math.min(siblings.length - 1, to));
  if (from < 0 || from === target) return [...elements];
  const order = [...siblings];
  const [moved] = order.splice(from, 1);
  if (moved) order.splice(target, 0, moved);
  const pos = new Map(order.map((e, i) => [e.id, i]));
  return elements.map((e) => (pos.has(e.id) ? { ...e, position: pos.get(e.id) ?? 0 } : e));
}

/** Put an element under another parent (a field into another section, a block into another tab), last. */
export function reparent(elements: readonly LayoutElement[], id: string, parent: string): LayoutElement[] {
  const me = elements.find((e) => e.id === id);
  if (!me) return [...elements];
  const last = childrenOf(elements, me.kind, parent).length;
  return elements.map((e) => (e.id === id ? { ...e, parent, position: last } : e));
}

export function patchElement(elements: readonly LayoutElement[], id: string, patch: Partial<LayoutElement>): LayoutElement[] {
  return elements.map((e) => (e.id === id ? dropUndefined({ ...e, ...patch }) : e));
}

/** Remove an element and what sits in it (a tab's blocks, a section's fields). */
export function removeElement(elements: readonly LayoutElement[], id: string): LayoutElement[] {
  return elements.filter((e) => e.id !== id && e.parent !== id);
}

/** Add an element at the end of its siblings, with an id not taken yet. */
export function addElement(elements: readonly LayoutElement[], e: Omit<LayoutElement, 'id'> & { id?: string }): LayoutElement[] {
  const taken = new Set(elements.map((x) => x.id));
  let id = e.id ?? `${e.kind}_${String(elements.length + 1)}`;
  for (let n = 2; taken.has(id); n++) id = `${e.id ?? e.kind}_${String(n)}`;
  // After the last sibling: positions may have gaps (modules often count in tens).
  const position = Math.max(-1, ...childrenOf(elements, e.kind, e.parent).map((x) => x.position ?? 0)) + 1;
  return [...elements, dropUndefined({ ...e, id, position })];
}

function dropUndefined<T extends object>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/** What a block is called in edit mode and its add menu. */
export const BLOCK_LABEL: Readonly<Record<NonNullable<LayoutElement['block']>, string>> = {
  highlights: 'Highlights',
  related: 'Linked records',
  lines: 'Line items',
  document: 'Document',
  conversation: 'Conversation',
  timeline: 'History',
  runs: 'Workflow runs',
};

/** Blocks that make sense for an object (the add menu offers these). */
export function blockChoices(meta: WorkspaceMeta, objectKey: string): NonNullable<LayoutElement['block']>[] {
  const kids = meta.children(objectKey).length > 0;
  return [
    'highlights',
    ...(meta.linking(objectKey).length > 0 ? (['related'] as const) : []),
    ...(kids ? (['lines', 'document', 'conversation'] as const) : []),
    'timeline',
    'runs',
  ];
}

/** Display name of an object for "used by" texts. */
export function pluralNames(objects: readonly ObjectInfo[]): string {
  const names = objects.map((o) => o.props.labelPlural.toLowerCase());
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1) ?? ''}`;
}
