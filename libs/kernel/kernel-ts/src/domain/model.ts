/**
 * Calculation models as data: the shapes the logic engine accepts and returns.
 * The engine holds no business logic; modules, tenants and the AI write these models.
 */

/** Declared type of an input, parameter or value. */
export type TypeSpec = 'number' | 'money' | 'bool' | 'text' | 'date' | { list: TypeSpec } | { record: Record<string, TypeSpec> };

/** Money at the boundary. A zero may have no currency yet (the sum of an empty list). */
export interface MoneyJson {
  amount: string;
  currency: string | null;
}

/**
 * Values cross the boundary as JSON: numbers as exact decimal strings ("12.5", "1/3"), money as
 * {amount, currency}, dates as "YYYY-MM-DD". JSON floats are refused by the engine.
 */
export type ValueJson = null | string | boolean | MoneyJson | ValueJson[] | { [key: string]: ValueJson };

interface ElementBase {
  /** Stable id used by the layering engine to merge patches element by element. */
  id?: string;
  name: string;
  label?: string;
  description?: string;
  /** Explicit position for display order after layer merges. */
  position?: number;
}

export interface InputElement extends ElementBase {
  kind: 'input';
  type: TypeSpec;
}

export interface ValueElement extends ElementBase {
  kind: 'value';
  formula: string;
  /** Compute once per item of this input list of records. */
  collection?: string;
  /** Declared type: the shape other layers can rely on. */
  type?: TypeSpec;
  /** Ordered "unless" rules: the first whose condition holds replaces the formula. */
  exceptions?: { when: string; then: string; label?: string }[];
}

export interface ParameterElement extends ElementBase {
  kind: 'parameter';
  type: TypeSpec;
  /** Dated versions; the version in force on the calculation's asOf date applies. */
  versions: { from: string; value: ValueJson }[];
}

export interface TableElement extends ElementBase {
  kind: 'table';
  parameters: { name: string; type: TypeSpec }[];
  hitPolicy?: 'first' | 'collect';
  outputs: string[];
  /** `when`: one unary test per parameter ("-", "> 100", "[1..5]", "\"A\", \"B\""). `then`: formulas. */
  rows: { when?: string[]; then: Record<string, string> }[];
}

export interface FunctionElement extends ElementBase {
  kind: 'function';
  parameters: { name: string; type: TypeSpec }[];
  formula: string;
}

export interface CheckElement extends ElementBase {
  kind: 'check';
  formula: string;
  collection?: string;
  message?: string;
}

export interface ExampleElement extends ElementBase {
  kind: 'example';
  asOf?: string;
  input: Record<string, ValueJson>;
  expect?: Record<string, ValueJson>;
  /** Expect the calculation to fail with a message containing this text. */
  error?: string;
}

export type ModelElement = InputElement | ValueElement | ParameterElement | TableElement | FunctionElement | CheckElement | ExampleElement;

export interface ModelDefinition {
  description?: string;
  inputs?: Record<string, TypeSpec>;
  /** Names returned by evaluate; defaults to every value and collection. */
  outputs?: string[];
  elements: ModelElement[];
}

export interface EvaluateOptions {
  /** Date that selects parameter versions ("YYYY-MM-DD"). */
  asOf?: string;
  /** Return every value with the formula's result, for "how was this calculated". */
  trace?: boolean;
  /** Step budget; the calculation stops with a LIMIT error beyond it. */
  maxSteps?: number;
  /** List every failed check in `failedChecks` (and keep the outputs) instead of stopping at the first. */
  allChecks?: boolean;
}

export type EngineErrorCode = 'BAD_REQUEST' | 'INVALID_MODEL' | 'INVALID_INPUT' | 'EVALUATION' | 'CHECK_FAILED' | 'LIMIT' | 'INTERNAL';

export interface Diagnostic {
  code: EngineErrorCode;
  message: string;
  element?: string;
  /** Character range [start, end) inside the element's formula. */
  span?: [number, number];
  /** Zero-based collection item. */
  item?: number;
}

export interface TraceEntry {
  element: string;
  collection?: string;
  value?: ValueJson;
  items?: { value: ValueJson; exception?: string }[];
  exception?: string;
}

export interface Evaluation {
  outputs: Record<string, ValueJson>;
  steps: number;
  trace?: TraceEntry[];
  /** Present when evaluated with `allChecks`. */
  failedChecks?: Diagnostic[];
}

export interface CheckResult {
  valid: boolean;
  diagnostics: Diagnostic[];
  types?: Record<string, unknown>;
}

export interface ExampleResult {
  name: string;
  passed: boolean;
  error?: Diagnostic;
  differences?: { output: string; expected?: ValueJson; actual?: ValueJson; message?: string }[];
}

export interface TestRun {
  passed: boolean;
  results: ExampleResult[];
}

/** Engine operations and encodings change together with this number. */
export const ENGINE_ABI = 3;

export function money(amount: string, currency: string): MoneyJson {
  return { amount, currency };
}

export function isMoney(v: ValueJson | undefined): v is MoneyJson {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && typeof v['amount'] === 'string' && 'currency' in v;
}
