/**
 * Public API of @ew/platform/layering: layer resolution, ownership and upgrade merge.
 */
export { resolveLayers, mergeElements, ownershipOf, STRUCTURAL_PROPS, ELEMENT_PROP } from './domain/resolve';
export type { ResolvedComponent, Resolution, ResolutionIssue, ResolutionIssueKind } from './domain/resolve';
export { mergeUpgrade, conflictKey } from './domain/upgrade-merge';
export type { UpgradeConflict, UpgradeNotice, UpgradeNoticeKind, UpgradeMergeResult, Resolutions } from './domain/upgrade-merge';
