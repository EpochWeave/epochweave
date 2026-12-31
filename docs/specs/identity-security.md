# Accounts: profile, password reset, two-factor sign-in, single sign-on

Decision: [ADR 0027](../adr/0027-identity-security.md). Code: `libs/platform/identity`.

## What people can do

- **Profile** (Your profile): change their name; change their password (the current one is asked;
  every other session ends); see where they are signed in and end any other session.
- **Forgot password**: ask for a reset link by email. The answer is the same whether or not the
  email has an account. The link works once, for one hour, and ends every session when used.
- **Two-factor sign-in** (TOTP, RFC 6238, any authenticator app): set up with a QR code or the key,
  confirmed with a code; ten recovery codes are shown once, each works once. Signing in then asks for
  a code after the password. Turning it off asks for the password and a code.
- **Single sign-on** (OpenID Connect): the operator lists providers (Google, Microsoft Entra, Okta,
  any OIDC issuer). "Continue with ..." on the sign-in page signs in the account with the provider's
  verified email, or creates the account; a person without a workspace creates one.

## Rules

- Tokens (sessions, resets, two-factor challenges, sign-on states) are random, returned once and
  stored only as SHA-256 hashes. Passwords are Argon2id. Two-factor secrets are sealed with the
  platform's secret keys; without keys two-factor cannot be turned on.
- A code is accepted for the current 30-second step and one step either side, never twice.
- Five wrong codes end a two-factor challenge; the person signs in again.
- Sign-on uses the authorization code flow with PKCE, a state and a nonce; the ID token's signature
  (from the provider's published keys), issuer, audience, expiry and nonce are checked. Only a
  verified email links to an existing account, and only on first use; afterwards the provider's
  subject identifies the person, even if the email changes.
- A person signed in by a provider only (no password) can set a password from their profile by
  asking for a reset link.
- Password reset, sign-in and two-factor steps are rate limited per address and per email.
- Emails go through the platform's mail transport (`SMTP_URL`); without it, development logs them.

## Endpoints (all under /v1/auth)

`sign-in` (may answer `{ mfaRequired, challenge }`), `sign-in/mfa`, `password-reset/request`,
`password-reset/complete`, `account` (read, change name), `account/password`, `sessions` (list),
`sessions/:id/end`, `sessions/end-others`, `mfa/setup`, `mfa/enable`, `mfa/disable`,
`oidc/providers`, `oidc/:provider/start`, `oidc/:provider/callback`, `workspaces` (create).

These are the person's own security, so they are not workspace commands and not open to agents or
the AI.

## Acceptance

1. A reset link signs nobody in, works once, expires, and ends other sessions; an unknown email
   gets the same answer.
2. With two-factor on, a password alone does not sign in; a code or a recovery code does, a used
   code or recovery code does not, and five wrong codes end the challenge.
3. Changing the password needs the current one and ends other sessions; the name changes.
4. Sign-on with a test provider signs in or creates the account; a wrong state, nonce, audience or
   signature is refused; an unverified email does not take over an account.
