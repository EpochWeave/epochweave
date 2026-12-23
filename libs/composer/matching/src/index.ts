/**
 * Public API of @ew/composer/matching: suggestions to reuse existing objects instead of creating
 * duplicates (ADR 0016).
 */
export { suggestMatches } from './domain/match';
export type { MatchCandidate, MatchSuggestion } from './domain/match';
