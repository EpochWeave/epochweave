import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';
import { z } from 'zod';
import { moduleManifestSchema, type LayerEntry, type ModuleManifest } from '@ew/shared/contracts';
import { stableStringify } from '@ew/shared/utils';
import type { ModulePackage, ModuleSource } from '../application/module-source';
import { validateModule } from '../domain/validate-module';

/**
 * Signed module packages (ADR 0030): one canonical JSON document per module version, with
 * Ed25519 signatures beside it. A publisher signs every upload; the registry signs a version when
 * it is approved. The platform installs only packages the registry signed.
 */

export const PACKAGE_FORMAT = 'ewpkg/1';
export const SIGNER_ROLES = ['publisher', 'registry'] as const;
export type SignerRole = (typeof SIGNER_ROLES)[number];

/** What a package holds: the module, and its WebAssembly files by path (base64). */
export interface PackageContents {
  readonly format: typeof PACKAGE_FORMAT;
  readonly manifest: ModuleManifest;
  readonly layer: readonly LayerEntry[];
  readonly files: Readonly<Record<string, string>>;
}

export interface PackageSignature {
  readonly role: SignerRole;
  readonly keyId: string;
  readonly signature: string;
}

/**
 * The file a publisher uploads: the contents, their digest and the signatures over it. Module
 * packages hold a module; connector packages (ADR 0039) hold a connector definition.
 */
export interface SignedPackage<C extends object = PackageContents> {
  readonly package: C;
  readonly digest: string;
  readonly signatures: readonly PackageSignature[];
}

const filePath = /^[a-zA-Z0-9_-]+(\/[a-zA-Z0-9_-]+)*\.wasm$/;
const base64 = /^[A-Za-z0-9+/]*={0,2}$/;
/** A package larger than this is refused (the API's request limit): a module is data and small WebAssembly. */
export const MAX_PACKAGE_BYTES = 2 * 1024 * 1024;

/** What seals a package of any kind: the digest of its contents and who signed that. */
export const sealShape = {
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
};

const signedPackageSchema = z
  .object({
    package: z
      .object({
        format: z.literal(PACKAGE_FORMAT),
        manifest: z.unknown(),
        layer: z.array(z.unknown()),
        files: z.record(z.string().regex(filePath), z.string().regex(base64)),
      })
      .strict(),
    ...sealShape,
  })
  .strict();

/** The digest of a package's contents: SHA-256 over their canonical JSON. */
export function digestOf(contents: object): string {
  return `sha256:${createHash('sha256').update(stableStringify(contents)).digest('hex')}`;
}

/** A key's id: the first 16 hex characters of the SHA-256 of its public key (DER). */
export function keyIdOf(publicKeyPem: string): string {
  const der = createPublicKey(publicKeyPem).export({ type: 'spki', format: 'der' });
  return createHash('sha256').update(der).digest('hex').slice(0, 16);
}

/** A new Ed25519 key pair, as PEM text. Keep the private key out of any repository. */
export function generateSigningKey(): { privateKey: string; publicKey: string; keyId: string } {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const pub = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  return { privateKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), publicKey: pub, keyId: keyIdOf(pub) };
}

/** The public key of a private key, as PEM text. */
export function publicKeyOf(privateKeyPem: string): string {
  return createPublicKey(createPrivateKey(privateKeyPem)).export({ type: 'spki', format: 'pem' }).toString();
}

/**
 * Pack a module: validated as the host validates it, with the WebAssembly file its manifest names.
 * Modules with server code are refused: trusted server code ships with the platform, not in packages.
 */
export function packModule(mod: ModulePackage, readFile: (path: string) => Uint8Array): SignedPackage {
  if (mod.server !== undefined) throw new Error('This module has server code; packages carry data and WebAssembly only');
  const { manifest, layer } = validateModule({ manifest: mod.manifest, layer: mod.layer, hasServer: false });
  if (JSON.stringify(layer).includes('"$file":'))
    throw new Error('A package cannot carry sample files: take the "$file" values out of its samples first');
  const files: Record<string, string> = {};
  const wasm = manifest.extensions?.file;
  if (wasm !== undefined) {
    const bytes = readFile(wasm);
    const sha = createHash('sha256').update(bytes).digest('hex');
    if (sha !== manifest.extensions?.sha256) throw new Error(`${wasm} does not match the sha256 in the manifest (it is ${sha})`);
    files[wasm] = Buffer.from(bytes).toString('base64');
  }
  const contents: PackageContents = { format: PACKAGE_FORMAT, manifest, layer, files };
  return { package: contents, digest: digestOf(contents), signatures: [] };
}

/** Add (or replace) the signature of a role, with that role's private key. */
export function signPackage<C extends object>(pkg: SignedPackage<C>, role: SignerRole, privateKeyPem: string): SignedPackage<C> {
  const actual = digestOf(pkg.package);
  if (actual !== pkg.digest) throw new Error('The package does not match its digest; it was changed after packing');
  const key = createPrivateKey(privateKeyPem);
  const keyId = keyIdOf(publicKeyOf(privateKeyPem));
  const signature = sign(null, Buffer.from(pkg.digest), key).toString('base64');
  return { ...pkg, signatures: [...pkg.signatures.filter((s) => s.role !== role), { role, keyId, signature }] };
}

/** Read a package file, checking its shape and size; the signatures are checked by verifyPackage. */
export function parsePackage(text: string): SignedPackage {
  if (Buffer.byteLength(text) > MAX_PACKAGE_BYTES) throw new Error(`A package is at most ${MAX_PACKAGE_BYTES / 1024 / 1024} MB`);
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('The package is not valid JSON');
  }
  const r = signedPackageSchema.safeParse(raw);
  if (!r.success)
    throw new Error(`Not a module package: ${r.error.issues.map((i) => `${i.path.join('.') || '(package)'} ${i.message}`).join('; ')}`);
  const manifest = moduleManifestSchema.safeParse(r.data.package.manifest);
  if (!manifest.success)
    throw new Error(
      `The package's manifest is not valid: ${manifest.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`,
    );
  return r.data as SignedPackage;
}

export interface Verification {
  readonly ok: boolean;
  readonly problems: string[];
  /** Key ids whose signatures verified, by role. */
  readonly signedBy: Partial<Record<SignerRole, string>>;
}

/**
 * Check a package: its digest matches its contents, and each required role has a valid signature
 * from one of the keys trusted for that role.
 */
export function verifyPackage<C extends object>(
  pkg: SignedPackage<C>,
  trust: Partial<Record<SignerRole, readonly string[]>>,
  require: readonly SignerRole[],
): Verification {
  const problems: string[] = [];
  const signedBy: Partial<Record<SignerRole, string>> = {};
  if (digestOf(pkg.package) !== pkg.digest) problems.push('The package does not match its digest; it was changed after it was signed');
  else {
    for (const role of require) {
      const keys = new Map((trust[role] ?? []).map((pem) => [keyIdOf(pem), pem]));
      const sig = pkg.signatures.find((s) => s.role === role);
      if (!sig) {
        problems.push(`No ${role} signature`);
        continue;
      }
      const pem = keys.get(sig.keyId);
      if (pem === undefined) {
        problems.push(`The ${role} signature is from a key that is not trusted (${sig.keyId})`);
        continue;
      }
      if (!verify(null, Buffer.from(pkg.digest), createPublicKey(pem), Buffer.from(sig.signature, 'base64'))) {
        problems.push(`The ${role} signature does not verify`);
        continue;
      }
      signedBy[role] = sig.keyId;
    }
  }
  return { ok: problems.length === 0, problems, signedBy };
}

/** The module a package holds, as the host loads it. */
export function packageModule(pkg: SignedPackage): ModulePackage {
  return {
    manifest: pkg.package.manifest,
    layer: pkg.package.layer,
    files: Object.fromEntries(Object.entries(pkg.package.files).map(([path, b64]) => [path, new Uint8Array(Buffer.from(b64, 'base64'))])),
  };
}

/**
 * Modules from signed packages (the registry): each package is checked against the registry's keys
 * every time it is loaded, so a changed or unsigned package never reaches a workspace.
 */
export class SignedPackageSource implements ModuleSource {
  constructor(
    private readonly packages: () => Promise<readonly SignedPackage[]>,
    private readonly registryKeys: () => readonly string[],
  ) {}

  private async verified(): Promise<SignedPackage[]> {
    const keys = this.registryKeys();
    return (await this.packages()).filter((p) => verifyPackage(p, { registry: keys }, ['registry']).ok);
  }

  async available(): Promise<ModuleManifest[]> {
    return (await this.verified()).map((p) => p.package.manifest);
  }

  async load(key: string, version: string): Promise<ModulePackage> {
    const pkg = (await this.verified()).find((p) => p.package.manifest.key === key && p.package.manifest.version === version);
    if (!pkg) throw new Error(`Module ${key}@${version} is not available as a signed package`);
    return packageModule(pkg);
  }

  async readFile(key: string, version: string, file: string): Promise<Uint8Array> {
    const bytes = (await this.load(key, version)).files?.[file];
    if (!bytes) throw new Error(`Module ${key}@${version} has no file ${file}`);
    return bytes;
  }
}

/** Several sources as one: the first that has a module version wins (platform modules first). */
export class CombinedModuleSource implements ModuleSource {
  constructor(private readonly sources: readonly ModuleSource[]) {}

  async available(): Promise<ModuleManifest[]> {
    const seen = new Set<string>();
    const out: ModuleManifest[] = [];
    for (const s of this.sources)
      for (const m of await s.available()) {
        const id = `${m.key}@${m.version}`;
        if (seen.has(id)) continue;
        seen.add(id);
        out.push(m);
      }
    return out;
  }

  private async owner(key: string, version: string): Promise<ModuleSource> {
    for (const s of this.sources) if ((await s.available()).some((m) => m.key === key && m.version === version)) return s;
    throw new Error(`Module ${key}@${version} is not available`);
  }

  async load(key: string, version: string): Promise<ModulePackage> {
    return (await this.owner(key, version)).load(key, version);
  }

  async readFile(key: string, version: string, file: string): Promise<Uint8Array> {
    return (await this.owner(key, version)).readFile(key, version, file);
  }
}
