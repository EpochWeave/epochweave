import {
  fieldPropsSchema,
  flowPropsSchema,
  modelPropsSchema,
  sampleDaySchema,
  sampleFileSchema,
  samplePropsSchema,
  sampleRefSchema,
  sampleSteps,
  type FieldProps,
  type FlowProps,
  type SampleElement,
} from '@ew/shared/contracts';
import type { ResolvedComponent } from '@ew/platform/layering';
import type { Issue } from './report';

type Components = ReadonlyMap<string, ResolvedComponent>;

/** A workspace's samples together (ADR 0045). */
const MAX_SAMPLE_RECORDS = 2000;

/** Domains nobody can receive mail at (RFC 2606), so a demo never writes to a real person. */
const RESERVED_EMAIL = /@(?:[a-z0-9-]+\.)*(?:example\.(?:com|net|org)|example|test|invalid)$/i;

interface Setup {
  readonly fields: ReadonlyMap<string, FieldProps>;
  readonly flows: readonly FlowProps[];
  readonly calculated: ReadonlySet<string>;
}

/** The record an element made, as far as the check follows it: its object and where each flow stands. */
interface Made {
  readonly object: string;
  readonly states: Map<string, string>;
}

/** Samples refer to objects, fields, choices, status changes and earlier elements that exist. */
export function sampleIssues(components: Components): Issue[] {
  const out: Issue[] = [];
  const setups = new Map<string, Setup | undefined>();
  const setupOf = (object: string): Setup | undefined => {
    if (!setups.has(object)) setups.set(object, readSetup(components, object));
    return setups.get(object);
  };
  let records = 0;
  for (const c of components.values()) {
    if (c.type !== 'sample') continue;
    const parsed = samplePropsSchema.safeParse(c.props);
    if (!parsed.success) continue; // propsIssues reports it
    const made = new Map<string, Made>();
    for (const el of sampleSteps(parsed.data.elements)) {
      const bad = (message: string): void => {
        out.push({
          severity: 'error',
          code: 'INVALID_PROPS',
          componentId: c.id,
          element: el.id,
          message: `${c.id}: "${el.id}" ${message}`,
        });
      };
      const earlier = el.change !== undefined ? made.get(el.change) : undefined;
      if (el.change !== undefined && !earlier) {
        bad(`changes "${el.change}", which no earlier element makes`);
        continue;
      }
      const object = earlier?.object ?? el.object ?? '';
      const setup = setupOf(object);
      if (!setup) {
        bad(`is a record of "${object}", which does not exist`);
        continue;
      }
      const record = earlier ?? { object, states: new Map(setup.flows.map((f) => [f.field, f.initial])) };
      if (!earlier) records += 1;
      checkValues(el, setup, made, bad, earlier === undefined);
      checkEvents(el, setup, record, bad);
      made.set(el.id, record);
    }
  }
  if (records > MAX_SAMPLE_RECORDS)
    out.push({
      severity: 'error',
      code: 'INVALID_PROPS',
      message: `The samples hold ${String(records)} records together; a workspace takes at most ${String(MAX_SAMPLE_RECORDS)}`,
    });
  return out;
}

function readSetup(components: Components, object: string): Setup | undefined {
  if (components.get(`object:${object}`)?.type !== 'object') return undefined;
  const fields = new Map<string, FieldProps>();
  const flows: FlowProps[] = [];
  const calculated = new Set<string>();
  for (const c of components.values()) {
    if (c.props['object'] !== object) continue;
    if (c.type === 'field') {
      const p = fieldPropsSchema.safeParse(c.props);
      if (p.success) fields.set(p.data.key, p.data);
    } else if (c.type === 'flow') {
      const p = flowPropsSchema.safeParse(c.props);
      if (p.success) flows.push(p.data);
    } else if (c.type === 'model') {
      const p = modelPropsSchema.safeParse(c.props);
      if (!p.success || p.data.purpose !== 'calculation' || p.data.on !== 'save' || p.data.enabled === false) continue;
      for (const name of p.data.outputs ?? p.data.elements.filter((e) => e.kind === 'value').map((e) => e.name)) calculated.add(name);
    }
  }
  return { fields, flows, calculated };
}

function checkValues(
  el: SampleElement,
  setup: Setup,
  made: ReadonlyMap<string, Made>,
  bad: (message: string) => void,
  creates: boolean,
): void {
  for (const [key, value] of Object.entries(el.values)) {
    const field = setup.fields.get(key);
    if (!field) bad(`fills "${key}", which the object does not have`);
    else if (setup.calculated.has(key)) bad(`fills "${key}", which is calculated`);
    else if (field.sequence !== undefined) bad(`fills "${key}", which the platform numbers`);
    else if (field.type === 'status') bad(`sets "${key}"; use "events" for status changes`);
    else {
      const problem = valueProblem(field, value, made);
      if (problem !== undefined) bad(`${problem} in "${key}"`);
    }
  }
  if (!creates) return;
  for (const f of setup.fields.values()) {
    const filledElsewhere = f.defaultValue !== undefined || f.sequence !== undefined || f.type === 'status' || setup.calculated.has(f.key);
    if (f.required === true && !filledElsewhere && (el.values[f.key] === undefined || el.values[f.key] === null)) bad(`needs "${f.key}"`);
  }
}

/** What is wrong with one value, or undefined. The record commands check the rest when it loads. */
function valueProblem(field: FieldProps, value: unknown, made: ReadonlyMap<string, Made>): string | undefined {
  if (value === null) return undefined;
  if (field.type === 'relation') {
    const ref = sampleRefSchema.safeParse(value);
    if (!ref.success) return 'needs a reference to an earlier element ({ "$ref": "…" })';
    const target = made.get(ref.data.$ref);
    if (!target) return `refers to "${ref.data.$ref}", which no earlier element makes`;
    return target.object === field.target ? undefined : `refers to a record of ${target.object}, not ${field.target ?? 'its target'}`;
  }
  if (field.type === 'file' || field.type === 'image') {
    const files: unknown[] = Array.isArray(value) ? value : [value];
    return files.every((v) => sampleFileSchema.safeParse(v).success) ? undefined : 'needs files of the module ({ "$file": "samples/…" })';
  }
  if (typeof value === 'object' && '$ref' in value) return 'has a reference, but it is not a link';
  if (typeof value === 'object' && '$day' in value) {
    if (field.type !== 'date' && field.type !== 'datetime') return 'has a day, but it is not a date';
    const day = sampleDaySchema.safeParse(value);
    if (!day.success) return 'needs a whole number of days and a time as HH:MM';
    if (field.type === 'date') return day.data.$time === undefined ? undefined : 'has a time, but it is only a date';
    return day.data.$time === undefined ? 'needs a time of day ("$time")' : undefined;
  }
  if (field.type === 'email')
    return typeof value === 'string' && RESERVED_EMAIL.test(value) ? undefined : 'needs an address at example.com';
  if (field.type === 'select' || field.type === 'multiSelect') {
    const chosen: unknown[] = Array.isArray(value) ? value : [value];
    const unknown = chosen.find((v) => !(field.options ?? []).some((o) => o.id === v));
    return unknown === undefined ? undefined : `chooses ${JSON.stringify(unknown)}, which is not an option`;
  }
  return undefined;
}

function checkEvents(el: SampleElement, setup: Setup, record: Made, bad: (message: string) => void): void {
  for (const event of el.events) {
    const flow = setup.flows.find((f) => f.states[record.states.get(f.field) ?? '']?.on?.[event] !== undefined);
    const move = flow?.states[record.states.get(flow.field) ?? '']?.on?.[event];
    if (!flow || !move) {
      bad(`makes the status change "${event}", which is not possible from ${[...record.states.values()].join(', ') || 'no status'}`);
      return;
    }
    record.states.set(flow.field, move.target);
  }
}
