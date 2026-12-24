/**
 * Public API of @ew/runtime/flows: status flows (statecharts as data, XState-compatible) and the
 * validation models that run on records, on save and on transitions.
 */
export { compileFlow, transitionsFrom, toXStateConfig } from './domain/flow';
export type { Flow, Transition } from './domain/flow';
export { RecordRules, dayIn, sameValue } from './application/record-rules';
export { sequenceFormat } from './domain/sequence';
export type { RuleFailure, TransitionOption, TransitionResult, RoleCheck, LinkedRecords, RuleAggregate } from './application/record-rules';
export { ScenarioRunner } from './application/scenario-runner';
export { settingReader } from './domain/settings';
