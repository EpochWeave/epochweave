/**
 * Public API of @ew/platform/layering: layer resolution, ownership and upgrade merge.
 */
export { resolveLayers, mergeElements } from './domain/resolve';
export type { ResolvedComponent, ResolutionIssue } from './domain/resolve';
export { mergeUpgrade, conflictKey } from './domain/upgrade-merge';
