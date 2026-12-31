/**
 * Public API of @ew/composer/scenario-gen: scenario tests from a blueprint's examples and from the
 * metadata itself (ADR 0016).
 */
export { misplaced, stale, unmet, unproven } from './domain/proof';
export { compileScenarios, generatedScenarios } from './domain/scenarios';
