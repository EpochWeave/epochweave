/**
 * Public API of @ew/platform/identity: accounts, workspaces, memberships and roles, invitations,
 * sessions. Passwords are Argon2id hashes; tokens are random and stored only as hashes.
 */
export { IdentityService, AGENT_TOKEN_PREFIX } from './infrastructure/identity-service';
export type { User, Session, Membership, IdentityHooks, Agent } from './infrastructure/identity-service';
export { OWNER_ROLE, normalizeEmail, checkPassword } from './domain/policy';
export type { Role } from './domain/policy';
export { IDENTITY_MIGRATIONS } from './infrastructure/identity-migrations';
export { UserPreferencesStore } from './infrastructure/user-preferences';
export { verifyTotp, hotp, totpStep, totpUri, newTotpSecret, base32Decode, base32Encode, TOTP_STEP } from './domain/totp';
export { logMailer, passwordResetMail, smtpMailer } from './infrastructure/mailer';
export type { AccountMail, Mailer } from './infrastructure/mailer';
export { OidcSignOn, oidcProvidersSchema } from './infrastructure/oidc';
export type { OidcProvider, OidcIdentity } from './infrastructure/oidc';
