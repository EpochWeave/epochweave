/**
 * Public API of @ew/platform/ai-gateway: the one way the platform calls a model (ADR 0008, 0016).
 */
export { aiSettingsSchema } from './domain/settings';
export type { AiSettings } from './domain/settings';
export type { ChatMessage, ProviderCall, Usage } from './domain/request';
export { AiGateway, scriptedModel } from './application/gateway';
export type { DirectModel, GatewayStore } from './application/gateway';
export { PROVIDERS, providerError } from './infrastructure/providers';
export { AiStore, AI_MIGRATIONS } from './infrastructure/ai-store';
