import { z } from 'zod';
import {
  calculationId,
  calculationModel,
  FIELD_ENGINE_TYPE,
  MAX_FORMULA,
  MAX_SUMS,
  namesIn,
  resultFieldType,
  wholeField,
  type Calculation,
  type FieldProps,
  type ModelProps,
} from '@ew/shared/contracts';
import type { ObjectModel, RecordContext, RecordJson, RecordRepository } from '@ew/platform/data';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';
import { plainProblem, roundingMistakes, type FormulaProblem, type Named } from '../../domain/plain-formula';
import { objectKey } from './schemas';

const name = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/);
const calculationSchema = z
  .object({
    field: name,
    formula: z.string().trim().min(1).max(MAX_FORMULA),
    sums: z
      .record(
        name,
        z
          .object({
            measure: z.enum(['count', 'sum']),
            object: objectKey,
            via: name,
            field: name.optional(),
            only: z
              .object({ field: name, values: z.array(z.string().max(200)).min(1).max(20) })
              .strict()
              .optional(),
          })
          .strict(),
      )
      .refine((s) => Object.keys(s).length <= MAX_SUMS, `At most ${String(MAX_SUMS)} sums`),
    empty: z.enum(['blank', 'zero']),
    round: z.boolean(),
  })
  .strict();

/** What the engine makes of a model that is not saved yet. */
export interface DraftCheck {
  readonly type?: unknown;
  readonly problems: readonly { readonly message: string; readonly span?: readonly [number, number] | undefined }[];
}

export interface CalculationsPort {
  check(model: ModelProps, output: string): DraftCheck;
  /** Circles the calculation would close, in words. */
  circles(tenantId: string, id: string, model: ModelProps, field: FieldProps): Promise<readonly string[]>;
  /** The result for one record and the values it used, or why there is none. */
  example(
    ctx: CommandContext,
    m: ObjectModel,
    record: RecordJson,
    model: ModelProps,
    field: FieldProps,
  ): Promise<{ readonly result: unknown; readonly used: Readonly<Record<string, unknown>> } | { readonly problem: string }>;
  status(tenantId: string): Promise<readonly { readonly object: string; readonly error: string | null }[]>;
}

/** Calculated fields made in the Builder (ADR 0048). */
export function calculationCommands(deps: {
  calculations: CalculationsPort;
  repo: Pick<RecordRepository, 'get' | 'titles'>;
  models: (tenantId: string) => Promise<ReadonlyMap<string, ObjectModel>>;
}): AnyCommand[] {
  return [
    defineCommand({
      name: 'calculations.try',
      title: 'Try a calculation',
      description:
        'Check a formula for a calculated field without saving it: what is wrong with it in plain words, the kind of field it fills, its result for one record, and the change that would add it (for metadata.apply).',
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      surfaces: { ui: 'Settings > Builder > an object > New calculated field', ai: true },
      input: z.object({
        object: objectKey,
        label: z.string().trim().min(1).max(120),
        calculation: calculationSchema,
        id: z.uuid().optional(),
      }),
      handler: async (ctx, i) => {
        const models = await deps.models(ctx.tenantId);
        const m = models.get(i.object);
        if (!m) throw new DomainError('NOT_FOUND', `This workspace has no object "${i.object}"`);
        const fieldsOf = (object: string): readonly FieldProps[] => models.get(object)?.fields ?? [];
        const c: Calculation = i.calculation;
        const names: Named[] = [
          ...m.fields.filter((f) => f.key !== c.field).map((f) => ({ name: f.key, label: f.label })),
          ...Object.keys(c.sums).map((s) => ({ name: s, label: s })),
          ...wholeNames(m.fields, fieldsOf),
        ];
        // Checked as typed first: only a number or an amount can be rounded.
        const typed = deps.calculations.check(calculationModel({ ...c, round: false }, i.object, i.label, fieldsOf), c.field);
        const type = resultFieldType(typed.type);
        const existing = m.fields.find((f) => f.key === c.field);
        const links = linkProblems(c.formula, i.object, fieldsOf);
        const problems: FormulaProblem[] = [
          ...links,
          ...(links.length > 0 ? [] : typed.problems).map((p) => ({
            ...plainProblem(p.message, names),
            start: p.span?.[0],
            end: p.span?.[1],
          })),
          ...roundingMistakes(c.formula),
          ...sumProblems(c, i.object, fieldsOf),
        ];
        if (typed.problems.length === 0 && type === undefined)
          problems.push({ message: 'The result must be one amount, number, text, date or yes/no' });
        if (type !== undefined && existing && FIELD_ENGINE_TYPE[existing.type] !== FIELD_ENGINE_TYPE[type])
          problems.push({ message: `“${existing.label}” cannot hold this kind of result. Make a new field for it` });
        if (type === undefined || problems.length > 0) return { problems };
        const field: FieldProps = existing ?? {
          object: i.object,
          key: c.field,
          label: i.label,
          type,
          ...(type === 'money' ? currencyOf(c, i.object, fieldsOf) : {}),
        };
        const round = c.round && (type === 'money' || type === 'decimal');
        const model = calculationModel({ ...c, round }, i.object, i.label, fieldsOf);
        const id = calculationId(i.object, c.field);
        const circles = await deps.calculations.circles(ctx.tenantId, id, model, field);
        if (circles.length > 0) return { problems: circles.map((message) => ({ message })) };
        return {
          problems,
          type,
          field,
          model: { id, props: model },
          ...(i.id !== undefined ? { example: await example(ctx, m, i.id, model, field, names) } : {}),
        };
      },
    }),
    defineCommand({
      name: 'calculations.status',
      title: 'Records being worked out',
      description: 'After a calculation was added or changed: how far its existing records are, and why some could not be worked out.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Builder > an object', ai: true },
      input: z.object({}),
      handler: async (ctx) => ({
        objects: (await deps.calculations.status(ctx.tenantId)).map((o) => ({
          ...o,
          error: o.error === null ? null : plainProblem(o.error, []).message,
        })),
      }),
    }),
  ];

  async function example(ctx: CommandContext, m: ObjectModel, id: string, model: ModelProps, field: FieldProps, names: readonly Named[]) {
    const rc: RecordContext = { tenantId: ctx.tenantId, actor: ctx.actor };
    const record = await deps.repo.get(rc, m, id);
    if (!record) throw new DomainError('NOT_FOUND', `No ${m.object.labelSingular.toLowerCase()} ${id}`);
    await ctx.access.assertRecord(m.object.key, record, 'read');
    const made = await deps.calculations.example(ctx, m, record, model, field);
    return 'problem' in made ? { problem: plainProblem(made.problem, names).message } : made;
  }
}

/** The one currency of all amounts it uses, so that a total over nothing reads as 0 of it. */
function currencyOf(c: Calculation, object: string, fieldsOf: (object: string) => readonly FieldProps[]): { currency?: string } {
  const own = fieldsOf(object).filter((f) => namesIn(c.formula).includes(f.key));
  const summed = Object.values(c.sums).flatMap((s) => fieldsOf(s.object).filter((f) => f.key === s.field));
  const whole = namesIn(c.formula).flatMap((name) => wholeField(name, object, fieldsOf)?.field ?? []);
  const amounts = [...own, ...summed, ...whole].filter((f) => f.type === 'money');
  const [currency, ...others] = new Set(amounts.map((f) => f.currency));
  return currency !== undefined && others.length === 0 ? { currency } : {};
}

/** The fields of the record that one is part of, as a formula names them. */
const wholeNames = (fields: readonly FieldProps[], fieldsOf: (object: string) => readonly FieldProps[]): Named[] =>
  fields
    .filter((f) => f.type === 'relation' && f.parent === true)
    .flatMap((link) => fieldsOf(link.target ?? '').map((f) => ({ name: `${link.key}.${f.key}`, label: `${link.label}: ${f.label}` })));

/** Names with a dot that a formula cannot read: only the record it is part of follows when it changes. */
function linkProblems(formula: string, object: string, fieldsOf: (object: string) => readonly FieldProps[]): FormulaProblem[] {
  const fields = fieldsOf(object);
  return namesIn(formula).flatMap((name): FormulaProblem[] => {
    const link = fields.find((f) => f.key === name.split('.')[0]);
    if (!name.includes('.') || link?.type !== 'relation' || wholeField(name, object, fieldsOf)) return [];
    const start = formula.indexOf(name);
    const at = { start, end: start + name.length };
    if (link.parent === true) return [{ ...plainProblem(`unknown name "${name}"`, wholeNames(fields, fieldsOf)), ...at }];
    return [{ message: `“${name}” is on another record. Give this record a field that is copied from it, and use that`, ...at }];
  });
}

/** Sums that name records, links or fields that are not there. */
function sumProblems(c: Calculation, object: string, fieldsOf: (object: string) => readonly FieldProps[]): FormulaProblem[] {
  return Object.entries(c.sums).flatMap(([name, s]) => {
    const fields = fieldsOf(s.object);
    const link = fields.find((f) => f.key === s.via);
    const summed = fields.find((f) => f.key === s.field);
    if (link?.type !== 'relation' || link.target !== object) return [{ message: `${name} adds up records that do not link to this one` }];
    if (s.measure === 'sum' && !['money', 'decimal', 'integer'].includes(summed?.type ?? ''))
      return [{ message: `${name} needs an amount or a number to add up` }];
    if (s.only && !fields.some((f) => f.key === s.only?.field)) return [{ message: `${name} looks at a field that is not there` }];
    return [];
  });
}
