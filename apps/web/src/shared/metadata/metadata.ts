import type {
  DocumentProps,
  FieldProps,
  ComponentType,
  FlowProps,
  LayerEntry,
  LayoutProps,
  ModelProps,
  ModuleEventContract,
  NavigationProps,
  ObjectProps,
  Ownership,
  ScreenProps,
  ReportProps,
  ViewProps,
  WorkflowProps,
} from '@ew/shared/contracts';

/** A component after layering, as metadata.resolved returns it. */
export interface Component<P = Record<string, unknown>> {
  readonly id: string;
  readonly type: Exclude<ComponentType, 'settings'>;
  readonly props: P;
  readonly ownership: Readonly<Record<string, Ownership>>;
  /** "platform", "module:<key>" or "tenant". */
  readonly definedBy: string;
  readonly propSources: Readonly<Record<string, string>>;
}

export interface ResolvedMetadata {
  readonly version: number;
  readonly modules: readonly { key: string; version: string }[];
  readonly components: readonly Component[];
  readonly tenantEntries: readonly LayerEntry[];
  /** Events the installed modules publish (what workflows can start from). */
  readonly events?: readonly ModuleEventContract[];
}

export type ObjectInfo = Component<ObjectProps>;
export type FieldInfo = Component<FieldProps>;
export type ViewInfo = Component<ViewProps>;
export type FlowInfo = Component<FlowProps> & {
  /** Its states in the order of the status field's choices, when those name every state. */
  readonly order?: readonly string[];
};
export type DocumentInfo = Component<DocumentProps>;
export type WorkflowInfo = Component<WorkflowProps>;
export type LayoutInfo = Component<LayoutProps>;
export type ScreenInfo = Component<ScreenProps>;
export type ReportInfo = Component<ReportProps>;
export type NavigationInfo = Component<NavigationProps>;

/** Where a value comes from, in words people use. */
export function layerName(layer: string | undefined): string {
  if (layer === undefined || layer === 'platform') return 'Built in';
  if (layer === 'tenant') return 'This workspace';
  return layer.startsWith('module:') ? `Module ${layer.slice('module:'.length)}` : layer;
}

/** A key as words, for a state with no label: "paidMpesa" → "Paid mpesa". */
function humanise(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_-]+/g, ' ')
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * A flow's states in the order a record usually meets them: that of the status field's choices, as on
 * the board. Without choices for them all: from the initial state, following transitions, then any
 * others. Stored key order cannot be trusted (JSON objects in Postgres are reordered), so this is the
 * order every screen uses.
 */
export function flowStates(flow: FlowInfo): { key: string; label: string; color?: string; final: boolean }[] {
  const states = flow.props.states;
  const seen: string[] = [];
  const queue = [flow.props.initial];
  while (queue.length > 0) {
    const k = queue.shift() ?? '';
    if (seen.includes(k) || !(k in states)) continue;
    seen.push(k);
    for (const t of Object.values(states[k]?.on ?? {})) queue.push(t.target);
  }
  // Where a record ends comes after every stage on the way: nothing follows it, so nobody passes it.
  const ends = seen.filter((k) => states[k]?.type === 'final');
  const inOrder = flow.order ?? [
    ...seen.filter((k) => !ends.includes(k)),
    ...ends,
    ...Object.keys(states).filter((k) => !seen.includes(k)),
  ];
  return inOrder.map((k) => {
    const st = states[k];
    return {
      key: k,
      label: st?.label ?? humanise(k),
      ...(st?.color !== undefined ? { color: st.color } : {}),
      final: st?.type === 'final',
    };
  });
}

/**
 * The moves out of a stage: onward first, the nearest stage before a later one, then back. Only for a
 * flow the workspace made: a module's comes from its files, in the order it was written.
 */
export function movesInOrder<M extends { readonly from: string; readonly to: string }>(
  flow: FlowInfo | undefined,
  moves: readonly M[],
): M[] {
  if (flow?.definedBy !== 'tenant') return [...moves];
  const keys = flowStates(flow).map((s) => s.key);
  const place = (m: M): number => {
    const step = keys.indexOf(m.to) - keys.indexOf(m.from);
    return step > 0 ? step : keys.length - step;
  };
  return [...moves].sort((a, b) => place(a) - place(b));
}

/** The stages worth showing of a record: not the ways to end that it can no longer take. */
export function stagesOf(flow: FlowInfo, current: unknown): ReturnType<typeof flowStates> {
  const ahead = new Set<string>();
  const queue = typeof current === 'string' && current in flow.props.states ? [current] : [flow.props.initial];
  for (let k = queue.pop(); k !== undefined; k = queue.pop()) {
    if (ahead.has(k)) continue;
    ahead.add(k);
    queue.push(...Object.values(flow.props.states[k]?.on ?? {}).map((t) => t.target));
  }
  return flowStates(flow).filter((s) => !s.final || ahead.has(s.key));
}

/** Field types that are figures: they line up at the end of a column. */
export const NUMERIC: ReadonlySet<string> = new Set(['integer', 'decimal', 'money']);

/** Fields whose values move only through status transitions, or that people never type. */
const NOT_TYPED: ReadonlySet<string> = new Set(['status']);

/**
 * The workspace's metadata, read for drawing screens. Everything here comes from data: there is
 * no object, field or label the app knows in advance.
 */
export class WorkspaceMeta {
  private readonly byId: ReadonlyMap<string, Component>;

  constructor(readonly resolved: ResolvedMetadata) {
    // A status field's choices are the states of its flow, labelled there.
    // A flow state without a label or colour takes them from its status field's option, if any.
    const statusOptions = (f: Component): readonly { id: string; label?: string; color?: string }[] => {
      const field = resolved.components.find(
        (c) => c.type === 'field' && c.props['object'] === f.props['object'] && c.props['key'] === (f.props['field'] ?? 'status'),
      );
      const opts: unknown = field?.props['options'];
      return Array.isArray(opts) ? (opts as { id: string; label?: string; color?: string }[]) : [];
    };
    const labelled = resolved.components.map((c) => {
      if (c.type !== 'flow') return c;
      const opts = statusOptions(c);
      if (opts.length === 0) return c;
      const states = c.props['states'] as Record<string, { label?: string; color?: string }>;
      const filled = Object.fromEntries(
        Object.entries(states).map(([k, st]) => {
          const o = opts.find((x) => x.id === k);
          return [
            k,
            {
              ...st,
              ...(st.label === undefined && o?.label !== undefined ? { label: o.label } : {}),
              ...(st.color === undefined && o?.color !== undefined ? { color: o.color } : {}),
            },
          ];
        }),
      );
      const order = opts.map((o) => o.id).filter((k) => k in states);
      return { ...c, props: { ...c.props, states: filled }, ...(order.length === Object.keys(states).length ? { order } : {}) };
    });
    const flows = labelled.filter((c) => c.type === 'flow') as unknown as FlowInfo[];
    const withStates = labelled.map((c) => {
      if (c.type !== 'field' || c.props['type'] !== 'status' || c.props['options'] !== undefined) return c;
      const flow = flows.find((f) => f.props.object === c.props['object'] && (f.props.field ?? 'status') === c.props['key']);
      if (!flow) return c;
      const options = flowStates(flow).map((st) => ({
        id: st.key,
        label: st.label,
        // Without a colour, a state is marked by its place in the flow.
        color: st.color ?? (st.final ? 'final' : st.key === flow.props.initial ? 'initial' : 'thread'),
      }));
      return { ...c, props: { ...c.props, options } };
    });
    // The base amount of a converted money field is the platform's to calculate (ADR 0026).
    const converted = new Set(
      withStates
        .filter((c) => c.type === 'field' && c.props['type'] === 'money' && c.props['convert'] !== undefined)
        .map((c) => `field:${String(c.props['object'])}.${String(c.props['key'])}Base`),
    );
    const final = withStates.map((c) => (converted.has(c.id) ? { ...c, props: { ...c.props, readOnly: true } } : c));
    this.byId = new Map(final.map((c) => [c.id, c]));
    this.components = final;
  }

  private readonly components: readonly Component[];
  private parts: ReadonlySet<string> | undefined;

  get version(): number {
    return this.resolved.version;
  }

  component(id: string): Component | undefined {
    return this.byId.get(id);
  }

  private ofType<P>(type: Component['type']): Component<P>[] {
    return this.components.filter((c) => c.type === type) as unknown as Component<P>[];
  }

  /** Every object, hidden ones too (for the builder), by plural label. */
  allObjects(): ObjectInfo[] {
    return this.ofType<ObjectProps>('object').sort((a, b) => a.props.labelPlural.localeCompare(b.props.labelPlural));
  }

  /** Objects people can open. */
  objects(): ObjectInfo[] {
    return this.allObjects().filter((o) => o.props.hidden !== true);
  }

  object(key: string): ObjectInfo | undefined {
    return this.byId.get(`object:${key}`) as ObjectInfo | undefined;
  }

  /** Every field of an object, in the order the layers defined them. */
  allFields(objectKey: string): FieldInfo[] {
    return this.ofType<FieldProps>('field').filter((f) => f.props.object === objectKey);
  }

  fields(objectKey: string): FieldInfo[] {
    return this.allFields(objectKey).filter((f) => f.props.hidden !== true);
  }

  field(objectKey: string, key: string): FieldInfo | undefined {
    return this.byId.get(`field:${objectKey}.${key}`) as FieldInfo | undefined;
  }

  views(objectKey: string, kind?: ViewProps['kind']): ViewInfo[] {
    return this.ofType<ViewProps>('view').filter(
      (v) => v.props.object === objectKey && v.props.hidden !== true && (kind === undefined || v.props.kind === kind),
    );
  }

  workflows(): WorkflowInfo[] {
    return this.ofType<WorkflowProps>('workflow').sort((a, b) => a.props.name.localeCompare(b.props.name));
  }

  /** The documents records of an object can be made into. */
  documents(objectKey?: string): DocumentInfo[] {
    return this.ofType<DocumentProps>('document')
      .filter((d) => objectKey === undefined || d.props.object === objectKey)
      .sort((a, b) => a.props.name.localeCompare(b.props.name));
  }

  /** Events of installed modules that workflows can start from. */
  events(): readonly ModuleEventContract[] {
    return this.resolved.events ?? [];
  }

  layout(id: string): LayoutInfo | undefined {
    const c = this.byId.get(id);
    return c?.type === 'layout' ? (c as unknown as LayoutInfo) : undefined;
  }

  /** Objects whose record pages use a layout. */
  layoutUsers(id: string): ObjectInfo[] {
    return this.allObjects().filter((o) => o.props.layout === id);
  }

  /** The workspace sidebar, when someone arranged it. */
  navigation(): NavigationInfo | undefined {
    const c = this.byId.get('navigation:workspace');
    return c?.type === 'navigation' ? (c as unknown as NavigationInfo) : undefined;
  }

  screens(): ScreenInfo[] {
    return this.ofType<ScreenProps>('screen').sort((a, b) => a.props.name.localeCompare(b.props.name));
  }

  reports(): ReportInfo[] {
    return this.ofType<ReportProps>('report').sort((a, b) => a.props.name.localeCompare(b.props.name));
  }

  report(id: string): ReportInfo | undefined {
    const c = this.byId.get(id);
    return c?.type === 'report' ? (c as unknown as ReportInfo) : undefined;
  }

  screen(id: string): ScreenInfo | undefined {
    const c = this.byId.get(id);
    return c?.type === 'screen' ? (c as unknown as ScreenInfo) : undefined;
  }

  /**
   * Fields of an object its calculation models fill on save (ADR 0019): shown, never typed.
   * The outputs a model names, else its values, that are fields of the object.
   */
  calculatedFields(objectKey: string): Set<string> {
    const keys = new Set(this.allFields(objectKey).map((f) => f.props.key));
    const out = new Set<string>();
    for (const m of this.ofType<ModelProps>('model')) {
      const p = m.props;
      if (p.object !== objectKey || p.purpose !== 'calculation' || p.on !== 'save' || p.enabled === false) continue;
      const names = p.outputs ?? p.elements.filter((e) => e.kind === 'value').map((e) => e.name);
      for (const n of names) if (keys.has(n)) out.add(n);
    }
    return out;
  }

  /** Calculated fields that change when other records do: sums and counts of them, and what is worked out from those. */
  figuresOfOthers(objectKey: string): Set<string> {
    const calculated = this.calculatedFields(objectKey);
    const models = this.ofType<ModelProps>('model')
      .map((m) => m.props)
      .filter((p) => p.object === objectKey && p.purpose === 'calculation' && p.on === 'save' && p.enabled !== false);
    const out = new Set<string>();
    for (let before = -1; before < out.size;) {
      before = out.size;
      for (const p of models) {
        const reads = p.elements.filter((e) => e.kind === 'input').map((e) => e.name);
        if (Object.keys(p.aggregates ?? {}).length === 0 && !reads.some((name) => out.has(name))) continue;
        for (const name of p.outputs ?? p.elements.filter((e) => e.kind === 'value').map((e) => e.name))
          if (calculated.has(name)) out.add(name);
      }
    }
    return out;
  }

  /** Objects that are part of this one (their relation to it is marked parent): lines, messages. */
  children(objectKey: string): { object: ObjectInfo; via: FieldInfo }[] {
    return this.ofType<FieldProps>('field')
      .filter((f) => f.props.type === 'relation' && f.props.target === objectKey && f.props.parent === true)
      .flatMap((f) => {
        const o = this.object(f.props.object);
        return o ? [{ object: o, via: f }] : [];
      });
  }

  /** Whether its records are kept inside another object's record: lines, messages. */
  isPart(objectKey: string): boolean {
    this.parts ??= new Set(
      this.ofType<FieldProps>('field')
        .map((f) => f.props)
        .filter((f) => f.type === 'relation' && f.parent === true && f.target !== f.object && this.object(f.target ?? '') !== undefined)
        .map((f) => f.object),
    );
    return this.parts.has(objectKey);
  }

  /** Other objects whose records link to this one (not its parts). */
  linking(objectKey: string): { object: ObjectInfo; via: FieldInfo }[] {
    return this.ofType<FieldProps>('field')
      .filter((f) => f.props.type === 'relation' && f.props.target === objectKey && f.props.parent !== true && f.props.hidden !== true)
      .flatMap((f) => {
        const o = this.object(f.props.object);
        return o && o.props.hidden !== true ? [{ object: o, via: f }] : [];
      });
  }

  flows(objectKey: string): FlowInfo[] {
    return this.ofType<FlowProps>('flow').filter((f) => f.props.object === objectKey);
  }

  /** The field that names a record: the object's title field, else its first text field. */
  titleField(objectKey: string): FieldInfo | undefined {
    const o = this.object(objectKey);
    const explicit = o?.props.titleField !== undefined ? this.field(objectKey, o.props.titleField) : undefined;
    return explicit ?? this.fields(objectKey).find((f) => f.props.type === 'text');
  }

  /** Columns of a list: the object's first table view, else the title and the next few fields. */
  listColumns(objectKey: string, view?: ViewInfo): FieldInfo[] {
    const v = view ?? this.views(objectKey, 'table')[0];
    if (v) {
      return [...v.props.elements]
        .filter((e) => e.hidden !== true && e.field !== undefined)
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
        .map((e) => this.field(objectKey, e.field ?? ''))
        .filter((f): f is FieldInfo => f !== undefined && f.props.hidden !== true);
    }
    const title = this.titleField(objectKey);
    const rest = this.fields(objectKey).filter(
      (f) => f.id !== title?.id && f.props.type !== 'json' && f.props.type !== 'longText' && f.props.type !== 'file',
    );
    return [...(title ? [title] : []), ...rest].slice(0, 6);
  }

  /** Fields people fill in on a form: the object's first form view, else every typed field. */
  formFields(objectKey: string): FieldInfo[] {
    const v = this.views(objectKey, 'form')[0];
    const calculated = this.calculatedFields(objectKey);
    const pick = (f: FieldInfo | undefined): f is FieldInfo =>
      f !== undefined &&
      f.props.hidden !== true &&
      !filledByPlatform(f.props) &&
      !NOT_TYPED.has(f.props.type) &&
      !calculated.has(f.props.key);
    if (v) {
      return [...v.props.elements]
        .filter((e) => e.hidden !== true)
        .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
        .map((e) => this.field(objectKey, e.field ?? ''))
        .filter(pick);
    }
    return this.fields(objectKey).filter(pick);
  }
}

/** Whether the platform fills a field in, such as a number, so that nobody types it. Calculated fields are known by their models. */
export const filledByPlatform = (f: Pick<FieldProps, 'readOnly' | 'sequence'>): boolean => f.readOnly === true || f.sequence !== undefined;

/** How an option is marked: a tone, and a shape that says where a status stands in its flow. */
export interface OptionMark {
  readonly tone: 'neutral' | 'thread' | 'settled' | 'attention' | 'refused' | 'info';
  readonly shape: 'ring' | 'dot' | 'square';
}

/** Colour names metadata may use, and the tone each is shown in. */
const TONES: Readonly<Record<string, OptionMark['tone']>> = {
  neutral: 'neutral',
  grey: 'neutral',
  gray: 'neutral',
  thread: 'attention',
  attention: 'attention',
  amber: 'attention',
  yellow: 'attention',
  orange: 'attention',
  settled: 'settled',
  green: 'settled',
  refused: 'refused',
  red: 'refused',
  info: 'info',
  blue: 'info',
};

/** The mark of an option from its metadata colour; unknown colours are neutral dots. */
export function optionMark(color: string | undefined): OptionMark {
  if (color === 'initial') return { tone: 'neutral', shape: 'ring' };
  if (color === 'final') return { tone: 'neutral', shape: 'square' };
  return { tone: (color !== undefined ? TONES[color] : undefined) ?? 'neutral', shape: 'dot' };
}
