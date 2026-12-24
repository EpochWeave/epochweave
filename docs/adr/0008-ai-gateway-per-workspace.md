# 0008. Model-agnostic AI gateway, configured per workspace

Status: Accepted, approved by the owner on 2026-12-24 (owner decision, 2026-12-20). Date: 2026-12-20.

## Decision

The AI composer, chat and agents call models only through @ew/platform/ai-gateway. Each workspace
owner configures provider, model and API key, and can change them at any time; keys are stored
encrypted and never logged. A deterministic fake provider is used in tests and evals. No feature
depends on one vendor.

## Consequences

- Prompts and tool schemas are written provider-neutrally; provider adapters translate.
- Cost and rate limits are tracked per workspace.
- Implemented in WP-26 (ADR 0016): the key lives in a workspace connection; the fake provider is a scripted model.
