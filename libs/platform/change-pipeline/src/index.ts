/**
 * Public API of @ew/platform/change-pipeline: the single path for every metadata change.
 * Checks a change set against the whole workspace (schemas, layering, references, calculation
 * models and their examples, data loss), stores it as a new version, and rolls back.
 */
export { ChangePipeline } from './application/pipeline';
export type { MetadataStore, MetadataVersion, ModuleLayers, PlannedModule } from './application/ports';
export type { ChangeReport } from './domain/report';
export { MemoryMetadataStore } from './infrastructure/memory-store';
export { PgMetadataStore } from './infrastructure/pg-store';
export { circleIssues } from './domain/calculation-checks';
export { documentSetup } from './domain/document-checks';
export { promotionPlan } from './domain/promotion';
export type { MetadataSide } from './domain/promotion';
