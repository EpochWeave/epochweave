import type { z } from 'zod';

export interface ChatMessage {
  readonly role: 'user' | 'assistant';
  readonly content: string;
}

/** Ask for one structured answer matching `schema`. */
export interface StructuredRequest<T> {
  /** What the call is for, for usage reports (e.g. "composer.blueprint"). */
  readonly purpose: string;
  readonly system: string;
  readonly messages: readonly ChatMessage[];
  readonly schema: z.ZodType<T>;
  /** A short name for the answer's shape, sent to the provider. */
  readonly schemaName: string;
  readonly maxTokens?: number;
}

export interface Usage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/** One answer from a model: the JSON it produced and what it cost. */
export interface ModelAnswer {
  readonly json: unknown;
  readonly usage: Usage;
}

/** A provider call: the gateway turns a request into this, the provider into an answer. */
export interface ProviderCall {
  readonly model: string;
  readonly system: string;
  readonly messages: readonly ChatMessage[];
  readonly schemaName: string;
  readonly jsonSchema: Record<string, unknown>;
  readonly maxTokens: number;
}
