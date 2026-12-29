import { z } from 'zod';
import { interfaceManifestSchema, type InterfaceManifest } from '@ew/shared/contracts';
import { digestOf, sealShape, type SignedPackage } from './packages';

/** Signed interface packages (ADR 0051): the manifest and the built script and styles, signed as modules are. */
export const INTERFACE_PACKAGE_FORMAT = 'ewui/1';
export const MAX_INTERFACE_PACKAGE_BYTES = 2 * 1024 * 1024;

const contentsSchema = z
  .object({
    format: z.literal(INTERFACE_PACKAGE_FORMAT),
    manifest: interfaceManifestSchema,
    script: z.string().min(1),
    styles: z.string(),
  })
  .strict();
export type InterfacePackageContents = z.infer<typeof contentsSchema>;
export type SignedInterfacePackage = SignedPackage<InterfacePackageContents>;

const schema = z.object({ package: contentsSchema, ...sealShape }).strict();
const problems = (e: z.ZodError): string => e.issues.map((i) => `${i.path.join('.') || '(package)'} ${i.message}`).join('; ');

/** Pack a built interface, with the digest over its contents and no signatures yet. */
export function packInterface(manifest: unknown, built: { readonly script: string; readonly styles: string }): SignedInterfacePackage {
  const m = interfaceManifestSchema.safeParse(manifest);
  if (!m.success) throw new Error(`The manifest does not check: ${problems(m.error)}`);
  const contents: InterfacePackageContents = { format: INTERFACE_PACKAGE_FORMAT, manifest: m.data satisfies InterfaceManifest, ...built };
  return { package: contents, digest: digestOf(contents), signatures: [] };
}

/** Read an interface package, checking its shape and size; signatures are checked by verifyPackage. */
export function parseInterfacePackage(text: string): SignedInterfacePackage {
  if (Buffer.byteLength(text) > MAX_INTERFACE_PACKAGE_BYTES) throw new Error('An interface package is at most 2 MB');
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('The package is not valid JSON');
  }
  const r = schema.safeParse(raw);
  if (!r.success) throw new Error(`Not an interface package: ${problems(r.error)}`);
  return r.data;
}
