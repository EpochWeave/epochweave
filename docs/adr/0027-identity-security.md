# 0027. Account security: password reset, TOTP two-factor sign-in, OpenID Connect

Date: 2026-12-25. Status: accepted (owner's standing direction to finish WP-04). Security: needs
human review before merge.

## Decision

- Password reset by emailed single-use link (one hour), the same answer for unknown emails.
- Two-factor sign-in with TOTP (RFC 6238, SHA-1, six digits, 30 seconds), our own small
  implementation on Node's crypto; secrets sealed with the platform's SecretBox; ten single-use
  recovery codes stored as hashes. Sign-in becomes two steps when it is on.
- Single sign-on with OpenID Connect, providers configured by the operator (`OIDC_PROVIDERS`).
  Authorization code with PKCE, state and nonce; ID tokens verified with `jose` (MIT). Accounts are
  linked by the provider's subject; a verified email links on first use only.
- Account endpoints are the person's own and stay outside the command registry (no AI or agent
  access).

## Consequences

- One new dependency (`jose`, MIT) and one in the web app for QR codes (`qrcode`, MIT).
- Per-workspace "require single sign-on" and SAML are later work.
