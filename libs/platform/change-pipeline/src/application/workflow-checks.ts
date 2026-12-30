import type { Engine, ModelDefinition } from '@ew/kernel';
import type { ResolvedComponent } from '@ew/platform/layering';
import {
  APPROVAL_OUTPUT_TYPE,
  expressionModel,
  FIELD_ENGINE_TYPE,
  flowPropsSchema,
  FORM_FIELD_ENGINE_TYPE,
  groupsOutputType,
  linkedReads,
  type GroupsStepShape,
  recordEngineType,
  sameEngineType,
  SHARE_OUTPUT_TYPE,
  UNAVAILABLE_STEP_TYPES,
  UNAVAILABLE_TRIGGERS,
  workflowPropsSchema,
  type EngineType,
  type FieldProps,
  type WorkflowStep,
  type WorkflowValue,
  eventEngineType,
  parseModuleEventRef,
  type ModuleEventContract,
} from '@ew/shared/contracts';
import { Cron } from 'croner';
import { isTimeZone } from '@ew/platform/tenancy';
import type { Issue } from '../domain/report';

type Components = ReadonlyMap<string, ResolvedComponent>;
/** What formulas can see at a place: the type of each variable, and the object of those that are records or lists of them. */
interface Scope {
  readonly types: Record<string, EngineType>;
  readonly objects: Record<string, string>;
}
const copyOf = (s: Scope): Scope => ({ types: { ...s.types }, objects: { ...s.objects } });

function fieldsOf(components: Components, object: string): FieldProps[] {
  return [...components.values()]
    .filter((c) => c.type === 'field' && c.props['object'] === object)
    .map((c) => c.props as unknown as FieldProps);
}

interface Asked {
  readonly field: string;
  readonly value?: WorkflowValue;
}
/** Every condition of a step's filters, those after "or" too. */
const eachCondition = (filter: unknown): readonly Asked[] =>
  ((filter as (Asked & { readonly or?: readonly Asked[] })[] | undefined) ?? []).flatMap((f) => [f, ...(f.or ?? [])]);

/**
 * Workflows: triggers and steps refer to existing objects and fields, every formula type-checks
 * against what it can see (the trigger record, earlier steps' outputs, the iterator item), step ids
 * are unique, and steps or triggers that later packages provide are refused for now.
 */
export function workflowIssues(
  engine: Engine,
  components: Components,
  c: ResolvedComponent,
  events: readonly ModuleEventContract[] = [],
): Issue[] {
  const out: Issue[] = [];
  const parsed = workflowPropsSchema.safeParse(c.props);
  if (!parsed.success) return out; // propsIssues reports it
  const w = parsed.data;
  const err = (message: string, element?: string, code: Issue['code'] = 'WORKFLOW_INVALID'): void => {
    out.push({ severity: 'error', code, componentId: c.id, message: `${c.id}: ${message}`, ...(element !== undefined ? { element } : {}) });
  };
  const objectType = (object: string, where: string): EngineType | undefined => {
    if (!components.has(`object:${object}`)) {
      err(`${where} refers to object "${object}", which does not exist`, undefined, 'BROKEN_REFERENCE');
      return undefined;
    }
    return recordEngineType(fieldsOf(components, object));
  };
  /** Type of a formula, or undefined after reporting why it does not check. */
  const typeOf = (formula: string, scope: Scope, where: string): EngineType | undefined => {
    const records = Object.fromEntries(
      Object.entries(scope.objects).filter(([name]) => {
        const type = scope.types[name];
        return typeof type === 'object' && 'record' in type;
      }),
    );
    // A linked record is a variable of its own, as when the workflow runs.
    const linked = linkedReads(formula, records, (object) => fieldsOf(components, object));
    const { model, output } = expressionModel(linked.formula, {
      ...scope.types,
      ...Object.fromEntries(linked.reads.map((r) => [r.name, recordEngineType(fieldsOf(components, r.object))])),
    });
    const r = engine.check(model as unknown as ModelDefinition);
    if (!r.valid) {
      err(`${where}: ${r.diagnostics.map((d) => d.message).join('; ')}`, where, 'WORKFLOW_FORMULA');
      return undefined;
    }
    return r.types?.[output] as EngineType | undefined;
  };
  const expect = (formula: string, scope: Scope, where: string, want: EngineType, wantName: string): void => {
    const t = typeOf(formula, scope, where);
    if (t !== undefined && !sameEngineType(t, want))
      err(`${where} must give ${wantName}, but gives ${JSON.stringify(t)}`, where, 'WORKFLOW_FORMULA');
  };
  const values = (v: WorkflowValue | undefined, scope: Scope, where: string): void => {
    if (v === null || v === undefined || typeof v !== 'object') return;
    if (!Array.isArray(v) && typeof v['$formula'] === 'string' && Object.keys(v).length === 1) {
      typeOf(v['$formula'], scope, where);
      return;
    }
    if (Array.isArray(v)) {
      v.forEach((x, i) => {
        values(x, scope, `${where}[${i}]`);
      });
    } else for (const [k, x] of Object.entries(v)) values(x, scope, `${where}.${k}`);
  };
  const fieldValues = (object: string, vals: Record<string, WorkflowValue>, scope: Scope, where: string): void => {
    const fields = fieldsOf(components, object);
    for (const [key, v] of Object.entries(vals)) {
      const f = fields.find((x) => x.key === key);
      if (!f) {
        err(`${where} sets "${key}", which ${object} does not have`, where, 'BROKEN_REFERENCE');
        continue;
      }
      const want = FIELD_ENGINE_TYPE[f.type] as EngineType | undefined;
      if (v !== null && typeof v === 'object' && !Array.isArray(v) && typeof v['$formula'] === 'string') {
        if (want === undefined) typeOf(v['$formula'], scope, `${where}.${key}`);
        else expect(v['$formula'], scope, `${where}.${key}`, want, JSON.stringify(want));
      } else values(v, scope, `${where}.${key}`);
    }
  };

  // The trigger decides what the first step can see.
  const t = w.trigger;
  // `today` is the date a step runs; it is kept in the run's journal, so replays see the same date.
  const base: Scope = { types: { today: 'date', startedBy: 'text' }, objects: {} };
  if (t.type === 'schedule') {
    base.types['scheduledAt'] = 'text';
    if (t.cron.trim().split(/\s+/).length !== 5) err('the schedule needs five cron fields: minute hour day month weekday', 'trigger.cron');
    else {
      try {
        new Cron(t.cron, { paused: true, ...(t.timeZone !== undefined && isTimeZone(t.timeZone) ? { timezone: t.timeZone } : {}) }).stop();
      } catch (e) {
        err(`the schedule "${t.cron}" is not valid cron: ${e instanceof Error ? e.message : String(e)}`, 'trigger.cron');
      }
    }
    if (t.timeZone !== undefined && !isTimeZone(t.timeZone)) err(`"${t.timeZone}" is not a time zone`, 'trigger.timeZone');
  }
  if (t.type === 'webhook') {
    base.types['payload'] = { record: Object.fromEntries(Object.entries(t.fields).map(([k, ty]) => [k, FORM_FIELD_ENGINE_TYPE[ty]])) };
    for (const other of components.values()) {
      if (other.id === c.id || other.type !== 'workflow') continue;
      const o = workflowPropsSchema.safeParse(other.props);
      if (o.success && o.data.trigger.type === 'webhook' && o.data.trigger.path === t.path)
        err(`the webhook path "${t.path}" is also used by ${other.id}`, 'trigger.path');
    }
  }
  if (t.type === 'connector') {
    base.types['payload'] = { record: Object.fromEntries(Object.entries(t.fields).map(([k, ty]) => [k, FORM_FIELD_ENGINE_TYPE[ty]])) };
    if (t.condition !== undefined) expect(t.condition, base, 'trigger.condition', 'bool', 'true or false');
  }
  if (t.type in UNAVAILABLE_TRIGGERS) err(`"${t.type}" triggers are not available yet (${String(UNAVAILABLE_TRIGGERS[t.type])})`);
  const contractOf = (ref: string): ModuleEventContract | undefined => {
    const r = parseModuleEventRef(ref);
    return r ? events.find((e) => e.type === r.type && e.version === r.version) : undefined;
  };
  if (t.type === 'moduleEvent') {
    const contract = contractOf(t.event);
    if (!contract) err(`the trigger listens to "${t.event}", which no installed module publishes`, 'trigger.event', 'BROKEN_REFERENCE');
    else {
      base.types['event'] = eventEngineType(contract.payload);
      if (t.condition !== undefined) expect(t.condition, base, 'trigger.condition', 'bool', 'true or false');
    }
  }
  if (t.type === 'manual' && t.whileNone !== undefined) objectType(t.whileNone, 'The trigger');
  if (t.type === 'recordEvent' || (t.type === 'manual' && t.object !== undefined)) {
    const rt = objectType(t.object as string, 'The trigger');
    if (rt !== undefined) {
      const name = t.type === 'manual' && t.many === true ? 'records' : 'record';
      base.types[name] = name === 'records' ? { list: rt } : rt;
      base.objects[name] = t.object as string;
      if (t.type === 'recordEvent' && t.event === 'updated') {
        base.types['before'] = rt;
        base.objects['before'] = t.object;
      }
      for (const key of t.type === 'recordEvent' ? (t.fields ?? []) : [])
        if (!fieldsOf(components, t.object as string).some((f) => f.key === key))
          err(`the trigger watches "${key}", which ${t.object as string} does not have`, 'trigger.fields', 'BROKEN_REFERENCE');
      if (t.type === 'recordEvent' && t.condition !== undefined) expect(t.condition, base, 'trigger.condition', 'bool', 'true or false');
      if (t.type === 'recordEvent' && t.toState !== undefined) {
        const states = [...components.values()]
          .filter((x) => x.type === 'flow' && x.props['object'] === t.object)
          .flatMap((x) => Object.keys(flowPropsSchema.safeParse(x.props).data?.states ?? {}));
        if (!states.includes(t.toState))
          err(`the trigger waits for state "${t.toState}", which no flow of ${t.object} has`, 'trigger.toState');
      }
    }
  }

  const ids = new Set<string>();
  const walk = (steps: readonly WorkflowStep[], scope: Scope): void => {
    const local = copyOf(scope);
    const gives = (id: string, type: EngineType, object?: string): void => {
      local.types[id] = type;
      if (object === undefined) Reflect.deleteProperty(local.objects, id);
      else local.objects[id] = object;
    };
    for (const s of steps) {
      const at = `step ${s.id}`;
      if (ids.has(s.id)) err(`two steps are called "${s.id}"; step ids must be unique`, s.id);
      ids.add(s.id);
      if (s.id in local.types && !ids.has(s.id)) err(`step id "${s.id}" hides a variable`, s.id);
      if (s.type in UNAVAILABLE_STEP_TYPES) {
        err(
          `${at}: "${s.type}" steps are not available yet (${UNAVAILABLE_STEP_TYPES[s.type as keyof typeof UNAVAILABLE_STEP_TYPES]})`,
          s.id,
        );
        continue;
      }
      const st = s as Record<string, unknown> & WorkflowStep;
      switch (s.type) {
        case 'recordCreate':
        case 'recordUpdate':
        case 'recordTransition': {
          const object = st['object'] as string;
          const rt = objectType(object, at);
          if (s.type !== 'recordCreate')
            expect((st['record'] as { $formula: string }).$formula, local, `${at}.record`, 'text', 'a record id (text)');
          if (s.type !== 'recordTransition' && rt !== undefined)
            fieldValues(object, st['values'] as Record<string, WorkflowValue>, local, at);
          if (rt !== undefined) gives(s.id, rt, object);
          break;
        }
        case 'recordDelete':
        case 'recordUpsert': {
          const object = st['object'] as string;
          const rt = objectType(object, at);
          if (rt === undefined) break;
          if (s.type === 'recordDelete')
            expect((st['record'] as { $formula: string }).$formula, local, `${at}.record`, 'text', 'a record id (text)');
          else {
            const vals = st['values'] as Record<string, WorkflowValue>;
            fieldValues(object, vals, local, at);
            const by = fieldsOf(components, object).find((f) => f.key === st['match']);
            if (!by) err(`${at} finds the record by "${String(st['match'])}", which ${object} does not have`, s.id, 'BROKEN_REFERENCE');
            else if (typeof FIELD_ENGINE_TYPE[by.type] !== 'string') err(`${at} cannot find a record by ${by.label}`, s.id);
            else if (!(by.key in vals)) err(`${at} finds the record by ${by.label}, so it needs a value for it`, s.id);
          }
          gives(s.id, rt, object);
          break;
        }
        case 'onlyIf':
          expect(st['when'] as string, local, `${at}.when`, 'bool', 'true or false');
          break;
        case 'recordFind': {
          const rt = objectType(st['object'] as string, at);
          for (const [i, f] of eachCondition(st['filter']).entries()) {
            // Every record can be found by its id.
            if (f.field !== 'id' && !fieldsOf(components, st['object'] as string).some((x) => x.key === f.field))
              err(`${at} filters on "${f.field}", which does not exist`, s.id, 'BROKEN_REFERENCE');
            values(f.value, local, `${at}.filter[${i}]`);
          }
          for (const by of (st['sort'] as { field: string }[] | undefined) ?? [])
            if (!fieldsOf(components, st['object'] as string).some((x) => x.key === by.field))
              err(`${at} sorts by "${by.field}", which does not exist`, s.id, 'BROKEN_REFERENCE');
          if (rt !== undefined) gives(s.id, { list: rt }, st['object'] as string);
          break;
        }
        case 'recordGroups': {
          const object = st['object'] as string;
          if (objectType(object, at) === undefined) break;
          const shape = st as unknown as GroupsStepShape;
          const out = groupsOutputType((o) => fieldsOf(components, o), shape);
          for (const p of out.problems) err(`${at} ${p}`, s.id, 'BROKEN_REFERENCE');
          for (const [i, f] of eachCondition(st['filter']).entries()) {
            const probe = groupsOutputType((o) => fieldsOf(components, o), {
              object,
              groupBy: [{ field: f.field, as: 'probe' }],
              sums: [],
            });
            // Every record can be filtered by its id.
            if (f.field !== 'id' && probe.problems.length > 0)
              err(`${at} filters on "${f.field}", which does not exist`, s.id, 'BROKEN_REFERENCE');
            values(f.value, local, `${at}.filter[${i}]`);
          }
          if (out.type !== undefined) gives(s.id, out.type);
          break;
        }
        case 'share': {
          const among = st['among'] as { role?: string; list?: { $formula: string } };
          let type: EngineType | undefined = SHARE_OUTPUT_TYPE;
          let of: string | undefined;
          if (among.list) {
            const list = typeOf(among.list.$formula, local, `${at}.among`);
            type = list !== undefined && typeof list === 'object' && 'list' in list ? list.list : undefined;
            of = local.objects[among.list.$formula.trim()];
            if (list !== undefined && of === undefined) err(`${at} shares out among found records, and this is not a list of them`, s.id);
          }
          const load = st['load'] as { object: string; field: string; filter?: unknown } | undefined;
          if (load && objectType(load.object, at) !== undefined) {
            const its = fieldsOf(components, load.object);
            const whose = its.find((f) => f.key === load.field);
            const fits = among.list ? whose?.type === 'relation' && whose.target === of : whose?.type === 'person';
            if (!whose) err(`${at} counts by "${load.field}", which ${load.object} does not have`, s.id, 'BROKEN_REFERENCE');
            else if (!fits) err(`${at} counts by ${whose.label}, which does not say whose a record is`, s.id);
            for (const [i, f] of eachCondition(load.filter).entries()) {
              if (!its.some((x) => x.key === f.field)) err(`${at} filters on "${f.field}", which does not exist`, s.id, 'BROKEN_REFERENCE');
              values(f.value, local, `${at}.load.filter[${String(i)}]`);
            }
          }
          if (type !== undefined) gives(s.id, type, of);
          break;
        }
        case 'command':
          values(st['input'] as WorkflowValue, local, `${at}.input`);
          break;
        case 'httpRequest': {
          for (const k of ['path', 'query', 'headers', 'body'] as const) values(st[k] as WorkflowValue | undefined, local, `${at}.${k}`);
          const outputs = (st['outputs'] as Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE> | undefined) ?? {};
          gives(s.id, {
            record: {
              status: 'number',
              ok: 'bool',
              ...Object.fromEntries(Object.entries(outputs).map(([k, t]) => [k, FORM_FIELD_ENGINE_TYPE[t]])),
            },
          });
          break;
        }
        case 'connectorAction': {
          for (const [k, v] of Object.entries((st['input'] as Record<string, WorkflowValue> | undefined) ?? {}))
            values(v, local, `${at}.input.${k}`);
          const outputs = (st['outputs'] as Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE> | undefined) ?? {};
          gives(s.id, {
            record: {
              status: 'number',
              ok: 'bool',
              ...Object.fromEntries(Object.entries(outputs).map(([k, t]) => [k, FORM_FIELD_ENGINE_TYPE[t]])),
            },
          });
          break;
        }
        case 'aiAgent':
          values(st['instructions'] as WorkflowValue, local, `${at}.instructions`);
          values(st['input'] as WorkflowValue | undefined, local, `${at}.input`);
          gives(s.id, { record: { text: 'text' } });
          break;
        case 'notify': {
          const to = st['to'] as { people?: WorkflowValue[] };
          for (const [i, p] of (to.people ?? []).entries()) values(p, local, `${at}.to.people[${String(i)}]`);
          values(st['title'] as WorkflowValue, local, `${at}.title`);
          values(st['text'] as WorkflowValue | undefined, local, `${at}.text`);
          const opens = st['opens'] as { object: string; record: WorkflowValue } | undefined;
          if (opens) {
            objectType(opens.object, at);
            values(opens.record, local, `${at}.opens.record`);
          }
          break;
        }
        case 'sendEmail':
          for (const k of ['to', 'cc', 'subject', 'text', 'html'] as const) values(st[k] as WorkflowValue | undefined, local, `${at}.${k}`);
          for (const [i, a] of ((st['attachments'] as { document: string; record: WorkflowValue }[] | undefined) ?? []).entries()) {
            if (components.get(a.document)?.type !== 'document')
              err(`${at} attaches "${a.document}", which does not exist`, s.id, 'BROKEN_REFERENCE');
            values(a.record, local, `${at}.attachments.${String(i)}.record`);
          }
          gives(s.id, { record: { messageId: 'text' } });
          break;
        case 'code':
        case 'extension': {
          values(st['input'] as WorkflowValue | undefined, local, `${at}.input`);
          const outputs = st['outputs'] as Record<string, keyof typeof FORM_FIELD_ENGINE_TYPE> | undefined;
          if (outputs) gives(s.id, { record: Object.fromEntries(Object.entries(outputs).map(([k, t]) => [k, FORM_FIELD_ENGINE_TYPE[t]])) });
          break;
        }
        case 'publishEvent': {
          const ref = st['event'] as string;
          const contract = contractOf(ref);
          const owner = c.definedBy.startsWith('module:') ? c.definedBy.slice('module:'.length) : undefined;
          if (!contract) err(`${at} publishes "${ref}", which no installed module declares`, s.id, 'BROKEN_REFERENCE');
          else if (contract.module !== owner)
            err(`${at} publishes "${ref}": only workflows of ${contract.module} may publish its events`, s.id);
          else {
            const payload = st['payload'] as Record<string, WorkflowValue>;
            for (const k of Object.keys(payload)) if (!(k in contract.payload)) err(`${at}.payload.${k} is not a field of ${ref}`, s.id);
            for (const [k, v] of Object.entries(payload)) {
              const want = eventEngineType(contract.payload).record[k];
              const f = v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as { $formula?: unknown }).$formula : undefined;
              if (want !== undefined && typeof f === 'string') expect(f, local, `${at}.payload.${k}`, want, want);
              else values(v, local, `${at}.payload.${k}`);
            }
          }
          break;
        }
        case 'branch':
          for (const [i, b] of (st['branches'] as { when: string; steps: WorkflowStep[] }[]).entries()) {
            expect(b.when, local, `${at}.branches[${i}].when`, 'bool', 'true or false');
            walk(b.steps, local);
          }
          walk((st['otherwise'] as WorkflowStep[] | undefined) ?? [], local);
          break;
        case 'iterator': {
          const over = typeOf((st['over'] as { $formula: string }).$formula, local, `${at}.over`);
          if (over !== undefined && (typeof over !== 'object' || !('list' in over)))
            err(`${at}.over must give a list`, s.id, 'WORKFLOW_FORMULA');
          const item = over !== undefined && typeof over === 'object' && 'list' in over ? over.list : undefined;
          const inside = copyOf(local);
          if (item !== undefined) {
            inside.types['item'] = item;
            const object = local.objects[(st['over'] as { $formula: string }).$formula.trim()];
            if (object === undefined) Reflect.deleteProperty(inside.objects, 'item');
            else inside.objects['item'] = object;
          }
          walk(st['steps'] as WorkflowStep[], inside);
          break;
        }
        case 'fail':
          values(st['message'] as WorkflowValue, local, `${at}.message`);
          break;
        case 'delay':
          if (st['until'] !== undefined) expect((st['until'] as { $formula: string }).$formula, local, `${at}.until`, 'date', 'a date');
          break;
        case 'approval':
        case 'form': {
          const a = st['assignees'] as { users?: { $formula: string }[] };
          for (const [i, u] of (a.users ?? []).entries())
            expect(u.$formula, local, `${at}.assignees.users[${i}]`, 'text', 'a user id (text)');
          values(st['description'] as WorkflowValue | undefined, local, `${at}.description`);
          if (s.type === 'approval') gives(s.id, APPROVAL_OUTPUT_TYPE);
          else {
            const record: Record<string, EngineType> = { submittedBy: 'text' };
            for (const f of st['fields'] as { key: string; type: keyof typeof FORM_FIELD_ENGINE_TYPE }[])
              record[f.key] = FORM_FIELD_ENGINE_TYPE[f.type];
            gives(s.id, { record });
          }
          break;
        }
      }
    }
  };
  walk(w.steps, base);
  return out;
}
