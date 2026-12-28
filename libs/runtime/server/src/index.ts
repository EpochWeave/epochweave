/**
 * Public API of @ew/runtime/server: the platform wired once for the API and the worker.
 */
export { createPlatform } from './platform';
export type { Platform, PlatformParams, PlatformServices, WorkspaceView } from './composition/types';
export { checkPlatformEnvironment, platformEnvironment, platformParams } from './composition/environment';
export { fileStorage } from './composition/file-storage';
export { ALL_MIGRATIONS } from './composition/migrations';
export { exportFiles } from './workspace/file-export';
export type { RecalculationStatus } from './saving/recalculations';
