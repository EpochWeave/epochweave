import { z } from 'zod';
import { checkConnectorDefinition } from '@ew/platform/connections';
import type { ConnectorDefinition } from '@ew/shared/contracts';
import { digestOf, SIGNER_ROLES, type SignedPackage } from './packages';

/**
 * Signed connector packages (ADR 0039): a connector definition with its digest and Ed25519
 * signatures, signed the way module packages are (a publisher signs uploads, the registry signs
 * what staff published or approved).
 */

export const CONNECTOR_PACKAGE_FORMAT = 'ewconn/1';
/** A connector is data and an optional small logo; anything larger is refused. */
export const MAX_CONNECTOR_PACKAGE_BYTES = 1024 * 1024;

export interface ConnectorPackageContents {
  readonly format: typeof CONNECTOR_PACKAGE_FORMAT;
  readonly definition: ConnectorDefinition;
}
export type SignedConnectorPackage = SignedPackage<ConnectorPackageContents>;

const base64 = /^[A-Za-z0-9+/]*={0,2}$/;
const schema = z
  .object({
    package: z.object({ format: z.literal(CONNECTOR_PACKAGE_FORMAT), definition: z.unknown() }).strict(),
    digest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
    signatures: z
      .array(
        z
          .object({
            role: z.enum(SIGNER_ROLES),
            keyId: z.string().regex(/^[0-9a-f]{16}$/),
            signature: z.string().regex(base64).max(200),
          })
          .strict(),
      )
      .max(10),
  })
  .strict();

/** Pack a definition: fully checked, with the digest over its canonical JSON and no signatures yet. */
export function packConnector(definition: unknown): SignedConnectorPackage {
  const r = checkConnectorDefinition(definition);
  if (!r.definition) throw new Error(`The connector does not check: ${r.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  const contents: ConnectorPackageContents = { format: CONNECTOR_PACKAGE_FORMAT, definition: r.definition };
  return { package: contents, digest: digestOf(contents), signatures: [] };
}

/** Read a connector package, checking its shape, size and definition; signatures are checked by verifyPackage. */
export function parseConnectorPackage(text: string): SignedConnectorPackage {
  if (Buffer.byteLength(text) > MAX_CONNECTOR_PACKAGE_BYTES) throw new Error('A connector package is at most 1 MB');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('The package is not valid JSON');
  }
  const r = schema.safeParse(raw);
  if (!r.success)
    throw new Error(`Not a connector package: ${r.error.issues.map((i) => `${i.path.join('.') || '(package)'} ${i.message}`).join('; ')}`);
  const checked = checkConnectorDefinition(r.data.package.definition);
  if (!checked.definition)
    throw new Error(`The connector does not check: ${checked.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
  return r.data as SignedConnectorPackage;
}
