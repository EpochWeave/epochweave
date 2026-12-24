/**
 * Public API of @ew/platform/ai-gateway: the one way the platform calls a model (ADR 0008, 0016).
 */
export { AI_PROVIDERS, aiSettingsSchema } from './domain/settings';
export type { AiProvider, AiSettings } from './domain/settings';
export type { ChatMessage, ModelAnswer, ProviderCall, StructuredRequest, Usage } from './domain/request';
export { AiGateway, scriptedModel } from './application/gateway';
export type { ConnectionHttp, DirectModel, GatewayStore, ScriptedAnswer } from './application/gateway';
export { PROVIDERS, providerError } from './infrastructure/providers';
export { AiStore, AI_MIGRATIONS } from './infrastructure/ai-store';
export type { UsageSummary } from './infrastructure/ai-store';
