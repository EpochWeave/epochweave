import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  generateSigningKey,
  packModule,
  parsePackage,
  publicKeyOf,
  signPackage,
  verifyPackage,
  type ModulePackage,
  type SignedPackage,
} from '@ew/runtime/module-host';

/**
 * The `ew-module` commands (ADR 0030): what a developer runs to make, test, pack, sign, check and
 * publish a module. Each returns the lines to print; failures throw with a message to show.
 */

/** Make a publisher key pair in `dir`: the private key readable only by you, the public key to register. */
export function keygen(dir: string): string[] {
  mkdirSync(dir, { recursive: true });
  const priv = join(dir, 'publisher.key');
  const pub = join(dir, 'publisher.pub');
  if (existsSync(priv)) throw new Error(`${priv} exists already; keep using it, or move it away first`);
  const k = generateSigningKey();
  writeFileSync(priv, k.privateKey, { mode: 0o600 });
  chmodSync(priv, 0o600);
  writeFileSync(pub, k.publicKey);
  return [
    `Private key: ${priv} (keep it secret, never commit it)`,
    `Public key:  ${pub} (register it with your publisher account)`,
    `Key id:      ${k.keyId}`,
  ];
}

async function loadModule(dir: string): Promise<ModulePackage> {
  const entry = join(resolve(dir), 'src', 'module.ts');
  if (!existsSync(entry)) throw new Error(`No module here: ${entry} is missing`);
  const mod: unknown = await import(pathToFileURL(entry).href);
  const pkg = typeof mod === 'object' && mod !== null && 'default' in mod ? mod.default : undefined;
  if (typeof pkg !== 'object' || pkg === null || !('manifest' in pkg) || !('layer' in pkg))
    throw new Error(`${entry} must default-export a module made with defineModule`);
  return pkg as ModulePackage;
}

/** Pack the module in `dir` into `<dir>/dist/<key>-<version>.ewpkg` (not signed yet). */
export async function pack(dir: string, outDir?: string): Promise<{ file: string; lines: string[] }> {
  const root = resolve(dir);
  const out = outDir ?? join(root, 'dist');
  const pkg = packModule(await loadModule(root), (path) => new Uint8Array(readFileSync(join(root, path))));
  const m = pkg.package.manifest;
  mkdirSync(out, { recursive: true });
  const file = join(out, `${m.key}-${m.version}.ewpkg`);
  writeFileSync(file, `${JSON.stringify(pkg, null, 1)}\n`);
  return {
    file,
    lines: [
      `Packed ${m.key} ${m.version}: ${pkg.package.layer.length} components${Object.keys(pkg.package.files).length > 0 ? `, ${Object.keys(pkg.package.files).join(', ')}` : ''}`,
      `File:   ${file}`,
      `Digest: ${pkg.digest}`,
    ],
  };
}

function readPackage(file: string): SignedPackage {
  return parsePackage(readFileSync(file, 'utf8'));
}

/** Sign a packed module with your publisher key. */
export function signFile(file: string, keyFile: string): string[] {
  const signed = signPackage(readPackage(file), 'publisher', readFileSync(keyFile, 'utf8'));
  writeFileSync(file, `${JSON.stringify(signed, null, 1)}\n`);
  const sig = signed.signatures.find((s) => s.role === 'publisher');
  return [`Signed ${file} with key ${sig?.keyId ?? '?'}`];
}

/** Check a package against public keys: yours (publisher) and, once approved, the registry's. */
export function verifyFile(file: string, keys: { publisher?: string; registry?: string }): { ok: boolean; lines: string[] } {
  const pkg = readPackage(file);
  const trust = {
    ...(keys.publisher !== undefined ? { publisher: [readFileSync(keys.publisher, 'utf8')] } : {}),
    ...(keys.registry !== undefined ? { registry: [readFileSync(keys.registry, 'utf8')] } : {}),
  };
  const roles = (['publisher', 'registry'] as const).filter((r) => trust[r] !== undefined);
  if (roles.length === 0) throw new Error('Give --publisher-key or --registry-key (a public key file)');
  const v = verifyPackage(pkg, trust, roles);
  const m = pkg.package.manifest;
  return {
    ok: v.ok,
    lines: v.ok
      ? [
          `${m.key} ${m.version}: the digest matches, and ${roles.map((r) => `the ${r} signature (${v.signedBy[r] ?? '?'})`).join(' and ')} ${roles.length > 1 ? 'verify' : 'verifies'}`,
        ]
      : [`${m.key} ${m.version} does not verify:`, ...v.problems.map((p) => `  - ${p}`)],
  };
}

/** Run the module's tests (models, and scenarios on the local stack). */
export function test(dir: string): number {
  const r = spawnSync('npx', ['vitest', 'run'], { cwd: resolve(dir), stdio: 'inherit' });
  return r.status ?? 1;
}

/** Upload a signed package to the registry with your publishing token. */
export async function publish(file: string, registry: string, token: string, fetchFn: typeof fetch = fetch): Promise<string[]> {
  const text = readFileSync(file, 'utf8');
  const pkg = parsePackage(text);
  if (!pkg.signatures.some((s) => s.role === 'publisher'))
    throw new Error('Sign the package first: ew-module sign <file> --key <publisher.key>');
  const res = await fetchFn(`${registry.replace(/\/$/, '')}/v1/registry/packages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: text,
  });
  const body = (await res.json().catch(() => ({}))) as {
    code?: string;
    message?: string;
    details?: { problems?: string[] };
    status?: string;
  };
  if (!res.ok) {
    const problems = body.details?.problems ?? [];
    throw new Error([`The registry refused it: ${body.message ?? res.statusText}`, ...problems.map((p) => `  - ${p}`)].join('\n'));
  }
  const m = pkg.package.manifest;
  return [`Published ${m.key} ${m.version}: ${body.status === 'approved' ? 'approved' : 'waiting for review'}`];
}

/** Every command's own public key, for registering it: printed from the private key. */
export function publicKey(keyFile: string): string[] {
  return [publicKeyOf(readFileSync(keyFile, 'utf8')).trim()];
}
