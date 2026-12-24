import { z } from 'zod';
import { identSchema, objectKeySchema } from './metadata';

/** A record a scenario created, by the name it gave it. */
const refSchema = z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/, 'a short name such as lease1');
/**
 * Field values; a relation may point at a record of the scenario by name: { "$ref": "lease1" }.
 */
const valuesSchema = z.record(z.string(), z.unknown());

const createStep = z.object({ do: z.literal('create'), object: objectKeySchema, as: refSchema, values: valuesSchema.default({}) });
const updateStep = z.object({ do: z.literal('update'), record: refSchema, values: valuesSchema });
const transitionStep = z.object({
  do: z.literal('transition'),
  record: refSchema,
  event: z.string().regex(/^[a-z][a-zA-Z0-9_]{0,59}$/),
  field: identSchema.optional(),
});
const actionStep = z.discriminatedUnion('do', [createStep, updateStep, transitionStep]);

/**
 * One step of a scenario: an action, a check of a value, or an action that must be refused
 * (optionally with words the refusal must contain).
 */
export const scenarioStepSchema = z.discriminatedUnion('do', [
  createStep,
  updateStep,
  transitionStep,
  z.object({ do: z.literal('expect'), record: refSchema, field: identSchema, equals: z.unknown() }),
  z.object({ do: z.literal('expectRefused'), step: actionStep, because: z.string().max(200).optional() }),
]);
export type ScenarioStep = z.infer<typeof scenarioStepSchema>;

/** An example of how the system must behave, checked before a change is applied. */
export const scenarioSchema = z.object({
  name: z.string().min(1).max(200),
  /** Written for the blueprint, or generated from the metadata (flow paths, required fields). */
  origin: z.enum(['blueprint', 'generated']).default('blueprint'),
  steps: z.array(scenarioStepSchema).min(1).max(60),
});
export type Scenario = z.infer<typeof scenarioSchema>;
export type ScenarioInput = z.input<typeof scenarioSchema>;

export interface ScenarioStepResult {
  readonly index: number;
  readonly ok: boolean;
  readonly message: string;
}

export interface ScenarioResult {
  readonly name: string;
  readonly origin: 'blueprint' | 'generated';
  readonly ok: boolean;
  readonly steps: readonly ScenarioStepResult[];
}
