/**
 * Public API of @ew/runtime/server: the platform wired once for the API and the worker.
 */
export { createPlatform } from './platform';
export type { Platform, PlatformParams, PlatformServices, WorkspaceView } from './composition/types';
export {
  checkPlatformEnvironment,
  checkSchemaEnvironment,
  platformEnvironment,
  platformParams,
  schemaEnvironment,
  schemaParams,
} from './composition/environment';
export { ownSchemaWork, remoteSchemaWork } from './schema/schema-work';
export type { SchemaWork } from './schema/schema-work';
export { schemaService } from './schema/schema-service';
export { fileStorage } from './composition/file-storage';
export { ALL_MIGRATIONS } from './composition/migrations';
export { exportFiles } from './workspace/file-export';
export type { RecalculationStatus } from './saving/recalculations';
