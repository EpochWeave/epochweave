/**
 * Public API of @ew/composer/interview: Weaver, the AI composer, as commands (ADR 0016).
 */
export { composerCommands } from './application/composer-commands';
export type { ComposerServices } from './application/composer-commands';
export { existingObjects } from './domain/existing';
export { interviewSchema, PROMPT_VERSION } from './domain/prompts';
export type { Interview } from './domain/prompts';
