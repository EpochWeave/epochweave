import type { WorkflowProps, WorkflowStep, WorkflowTrigger, WorkflowValue } from '@ew/shared/contracts';
import type { BlueprintWorkflow, BlueprintWorkflowStep } from './blueprint';
import { compileFilters, filterFormula } from './filters';
import { keyOf, sameName } from './keys';
import { literal, type RuleField } from './rules';
import type { FoundField, NamedObject, Setup } from './setup';

/** A role of the workspace, for work that names one. */
export interface NamedRole {
  readonly key: string;
  readonly label: string;
}

const EVERY = { day: '* * *', weekday: '* * 1-5', week: '* * 1', month: '1 * *' } as const;
const PLACE = /\{([^{}]+)\}/g;
const ONLY_PLACE = /^\{([^{}]+)\}$/;
const THIS_RECORD = /^this record$/i;
/** Choices written out in a text; beyond this the formula gets too long to read. */
const MOST_CHOICES = 40;
/** More records than this in one scheduled run are left for the next, so that nobody is flooded. */
const MOST_AT_ONCE = 100;

const text = (s: string): string => JSON.stringify(s);

/** A value of the record as people read it: a choice by its words, a linked record by its name. */
function shown(found: FoundField, at: string, setup: Setup): string | undefined {
  const { field } = found;
  switch (field.type) {
    case 'text':
    case 'longText':
    case 'email':
    case 'phone':
    case 'url':
    case 'datetime':
      return at;
    case 'integer':
    case 'decimal':
    case 'money':
    case 'date':
      return `TEXT(${at})`;
    case 'boolean':
      return `IF(ISBLANK(${at}), "No", IF(${at}, "Yes", "No"))`;
    case 'select':
    case 'status':
      return field.options
        .slice(0, MOST_CHOICES)
        .reduceRight((rest, o) => `IF(COALESCE(${at}, "") = ${text(o.id)}, ${text(o.label)}, ${rest})`, '""');
    case 'relation': {
      const title = setup.byKey(field.target)?.titleField;
      return title !== undefined ? `${at}.${title}` : undefined;
    }
    default:
      return undefined;
  }
}

export function compileWorkflow(w: BlueprintWorkflow, roles: readonly NamedRole[], setup: Setup): WorkflowProps | undefined {
  const where = `Workflow "${w.name}"`;
  const { when } = w;
  const o = when.object !== undefined ? setup.object(when.object, where) : undefined;
  if (when.object !== undefined && !o) return undefined;
  if (!o && when.event !== 'schedule') {
    setup.problem(where, 'say which object it is about');
    return undefined;
  }
  const scheduled = when.event === 'schedule';
  const record = scheduled ? 'item' : 'record';
  const filters = o ? compileFilters(w.only, o, setup, where) : [];
  const trigger = triggerOf(w, o, filterFormula(filters, record), setup, where);
  if (!trigger) return undefined;

  const steps = new StepWriter(o, record, roles, setup, where).write(w.steps);
  if (steps.length === 0) return undefined;
  const wrapped = (): WorkflowStep[] => {
    if (!o) return steps;
    if (scheduled)
      return [
        {
          id: 'found',
          type: 'recordFind',
          object: o.key,
          filter: filters.map(({ path, op, value }) => ({
            field: path,
            op,
            value: typeof value === 'object' && !Array.isArray(value) ? { $formula: `ADDDAYS(today, ${String(value.days)})` } : value,
          })),
          limit: MOST_AT_ONCE,
        },
        { id: 'each', type: 'iterator', over: { $formula: 'found' }, steps },
      ];
    const guard = when.event === 'button' ? filterFormula(filters, record) : undefined;
    return guard === undefined ? steps : [{ id: 'fits', type: 'onlyIf', when: guard }, ...steps];
  };
  if (scheduled && filters.some((f) => f.path.includes('.'))) {
    setup.problem(where, 'on a schedule, records are found by their own fields only, not by those of linked records');
    return undefined;
  }
  return { name: w.name, trigger, steps: wrapped(), enabled: true };
}

function triggerOf(
  { when }: BlueprintWorkflow,
  o: NamedObject | undefined,
  condition: string | undefined,
  setup: Setup,
  where: string,
): WorkflowTrigger | undefined {
  if (when.event === 'schedule') {
    const [hour = '8', minute = '0'] = (when.at ?? '08:00').split(':').map((n) => String(Number(n)));
    return { type: 'schedule', cron: `${minute} ${hour} ${EVERY[when.every ?? 'day']}` };
  }
  if (!o) return undefined;
  if (when.event === 'button') return { type: 'manual', object: o.key };
  const about = { type: 'recordEvent' as const, object: o.key, ...(condition !== undefined ? { condition } : {}) };
  if (when.event === 'created') return { ...about, event: 'created' };
  if (when.event === 'changed') {
    const fields = (when.fields ?? []).flatMap((name) => setup.field(o, name, where, 0)?.path ?? []);
    return { ...about, event: 'updated', ...(fields.length > 0 ? { fields } : {}) };
  }
  const stages = o.fields.find((f) => f.type === 'status')?.options ?? [];
  const to = stages.find((s) => sameName(s.label, when.to ?? '') || s.id === when.to);
  if (stages.length === 0 || (when.to !== undefined && !to)) {
    setup.problem(where, stages.length === 0 ? `${o.name} has no stages to move through` : `${o.name} has no stage "${when.to ?? ''}"`);
    return undefined;
  }
  return { ...about, event: 'transitioned', ...(to ? { toState: to.id } : {}) };
}

class StepWriter {
  private count = 0;

  constructor(
    private readonly o: NamedObject | undefined,
    private readonly record: string,
    private readonly roles: readonly NamedRole[],
    private readonly setup: Setup,
    private readonly where: string,
  ) {}

  write(steps: readonly BlueprintWorkflowStep[]): WorkflowStep[] {
    return steps.flatMap((s) => this.step(s));
  }

  private id(kind: string): string {
    this.count += 1;
    return `${kind}${String(this.count)}`;
  }

  private refuse(what: string): [] {
    this.setup.problem(this.where, what);
    return [];
  }

  private get recordId(): { $formula: string } {
    return { $formula: `${this.record}.id` };
  }

  private step(s: BlueprintWorkflowStep): WorkflowStep[] {
    const { o } = this;
    if (s.do === 'notify') return this.notify(s);
    if (s.do === 'create') {
      const target = this.setup.object(s.object, this.where);
      return target ? [{ id: this.id('create'), type: 'recordCreate', object: target.key, values: this.values(target, s.values) }] : [];
    }
    if (s.do === 'approve') {
      const roles = this.rolesNamed(s.roles);
      if (roles.length === 0) return [];
      const id = this.id('approval');
      return [
        { id, type: 'approval', title: s.title, assignees: { roles } },
        { id: this.id('approved'), type: 'onlyIf', when: `${id}.decision = "approved"` },
      ];
    }
    if (s.do === 'wait') {
      if (s.until === undefined)
        return s.hours === undefined ? this.refuse('say how long to wait') : [{ id: this.id('wait'), type: 'delay', for: hours(s.hours) }];
      const until = o && this.setup.field(o, s.until, this.where, 0);
      if (until && until.field.type !== 'date' && until.field.type !== 'datetime')
        return this.refuse(`"${s.until}" is not a date to wait for`);
      return until ? [{ id: this.id('wait'), type: 'delay', until: { $formula: `${this.record}.${until.path}` } }] : [];
    }
    if (!o) return this.refuse('there is no record to change; say which object it is about');
    if (s.do === 'update')
      return [{ id: this.id('update'), type: 'recordUpdate', object: o.key, record: this.recordId, values: this.values(o, s.values) }];
    const move = o.moves.find((m) => sameName(m.name, s.move) || m.event === s.move);
    if (!move) return this.refuse(`${o.name} has no move "${s.move}"`);
    return [{ id: this.id('move'), type: 'recordTransition', object: o.key, record: this.recordId, event: move.event }];
  }

  private notify(s: Extract<BlueprintWorkflowStep, { do: 'notify' }>): WorkflowStep[] {
    const roles = this.rolesNamed(s.roles ?? []);
    const person = s.person !== undefined && this.o ? this.setup.field(this.o, s.person, this.where) : undefined;
    if (person && person.field.type !== 'person') return this.refuse(`"${s.person ?? ''}" does not name a person of the workspace`);
    if (roles.length === 0 && !person) return this.refuse('say who is told: roles, or a person field of the record');
    return [
      {
        id: this.id('tell'),
        type: 'notify',
        to: {
          ...(roles.length > 0 ? { roles } : {}),
          ...(person ? { people: [{ $formula: `${this.record}.${person.path}` }] } : {}),
        },
        title: this.text(s.title),
        ...(s.text !== undefined ? { text: this.text(s.text) } : {}),
        ...(this.o && this.record === 'item' ? { opens: { object: this.o.key, record: this.recordId } } : {}),
      },
    ];
  }

  private rolesNamed(names: readonly string[]): string[] {
    return names.flatMap((name) => {
      const hit = this.roles.find((r) => r.key === name || sameName(r.label, name) || sameName(`${r.label}s`, name));
      if (!hit) this.refuse(`there is no role "${name}"; the roles are ${this.roles.map((r) => r.label).join(', ')}`);
      return hit ? [hit.key] : [];
    });
  }

  /** Text with values of the record in it, as a formula; plain text stays text. */
  private text(template: string): WorkflowValue {
    const parts: string[] = [];
    let at = 0;
    for (const m of template.matchAll(PLACE)) {
      const found = this.o && this.setup.field(this.o, m[1] ?? '', this.where, 2);
      if (!found) {
        if (!this.o) this.refuse(`there is no record to take "${m[1] ?? ''}" from`);
        return template;
      }
      const written = shown(found, `${this.record}.${found.path}`, this.setup);
      if (written === undefined) {
        this.refuse(`"${m[1] ?? ''}" cannot be written in a text (${found.field.type})`);
        return template;
      }
      if (m.index > at) parts.push(text(template.slice(at, m.index)));
      parts.push(written);
      at = m.index + m[0].length;
    }
    if (parts.length === 0) return template;
    if (at < template.length) parts.push(text(template.slice(at)));
    // Joined with a text, so that one value alone is a text too.
    return { $formula: parts.length === 1 ? `"" & ${parts[0] ?? ''}` : parts.join(' & ') };
  }

  private values(target: NamedObject, given: Readonly<Record<string, string | number | boolean>>): Record<string, WorkflowValue> {
    const out: Record<string, WorkflowValue> = {};
    for (const [name, v] of Object.entries(given)) {
      const f = this.setup.field(target, name, this.where, 0)?.field;
      if (!f) continue;
      if (f.calculated === true || f.type === 'status')
        this.refuse(`${target.name}'s "${name}" is not filled in by hand${f.type === 'status' ? '; use a move' : ''}`);
      else {
        const value = this.value(f, v);
        if (value !== undefined) out[f.key] = value;
      }
    }
    return out;
  }

  private value(f: RuleField, v: string | number | boolean): WorkflowValue | undefined {
    const place = typeof v === 'string' ? ONLY_PLACE.exec(v.trim())?.[1] : undefined;
    if (place !== undefined && THIS_RECORD.test(place)) {
      if (f.type === 'relation' && f.target === this.o?.key) return this.recordId;
      this.refuse(`"${f.name}" does not link to ${this.o?.name ?? 'a record'}`);
      return undefined;
    }
    const isText = ['text', 'longText', 'email', 'phone', 'url'].includes(f.type);
    if (place !== undefined && this.o) {
      const from = this.setup.field(this.o, place, this.where, 2);
      if (!from) return undefined;
      if (sameKind(from.field, f)) return { $formula: `${this.record}.${from.path}` };
      if (!isText) {
        this.refuse(`"${place}" is another kind of value than "${f.name}"`);
        return undefined;
      }
    }
    if (isText) return this.text(String(v));
    if (f.type === 'date' && typeof v === 'string' && keyOf(v) === 'today') return { $formula: 'today' };
    if (f.type === 'relation' || f.type === 'person') {
      this.refuse(`"${f.name}" can only take a link of the record, such as {${f.name}}, or {this record}`);
      return undefined;
    }
    const made = literal(f, v, 'NULL');
    if ('error' in made) {
      this.refuse(made.error);
      return undefined;
    }
    if (f.type === 'money') {
      const currency = /"([A-Z]{3})"\)$/.exec(made.ok)?.[1];
      if (currency === undefined) {
        this.refuse(`say the currency of "${f.name}", such as "500 KES"`);
        return undefined;
      }
      return { amount: String(made.value), currency };
    }
    return f.type === 'multiSelect' ? [String(made.value)] : f.type === 'decimal' ? String(made.value) : made.value;
  }
}

const NUMBERS = new Set(['integer', 'decimal']);
const TEXTS = new Set(['text', 'longText', 'email', 'phone', 'url']);

function sameKind(a: RuleField, b: RuleField): boolean {
  if (a.type === 'relation') return b.type === 'relation' && a.target === b.target;
  if (a.type === 'select') return b.type === 'select' && a.options.every((x) => b.options.some((y) => y.id === x.id));
  return a.type === b.type || (NUMBERS.has(a.type) && NUMBERS.has(b.type)) || (TEXTS.has(a.type) && TEXTS.has(b.type));
}

function hours(n: number): string {
  const days = Math.floor(n / 24);
  const rest = n % 24;
  return `P${days > 0 ? `${String(days)}D` : ''}${rest > 0 ? `T${String(rest)}H` : ''}`;
}
