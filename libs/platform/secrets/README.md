# @ew/platform/secrets

Encryption of secrets at rest (AES-256-GCM, named keys for rotation, context bound as
associated data). Keys come from configuration (`SECRETS_KEYS="k2:base64,k1:base64"`; the first
seals). Used for webhook signing secrets; connections (WP-32) build on it.

- **Owner:** platform team
- **Tags:** scope:platform, type:lib
