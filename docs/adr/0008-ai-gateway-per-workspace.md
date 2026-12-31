# 0008. Model-agnostic AI gateway, configured per workspace

Date: 2026-12-20. Status: accepted.

## Decision

The AI composer, chat and agents call models only through @ew/platform/ai-gateway. Each workspace
owner configures provider, model and API key, and can change them at any time; keys are stored
encrypted and never logged. A deterministic fake provider is used in tests and evals. No feature
depends on one vendor.

## Consequences

- Prompts and tool schemas are written provider-neutrally; provider adapters translate.
- Cost and rate limits are tracked per workspace.
- How it is used is in ADR 0016. The key lives in a workspace connection; the fake provider is a scripted model.
