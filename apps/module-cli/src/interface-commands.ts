import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { build, type Rolldown } from 'vite';
import { packInterface, parseInterfacePackage, signPackage } from '@ew/runtime/module-host';

/** `ew-module interface …` (ADR 0051): build, pack, sign and publish a React interface. */

/** One script and one stylesheet, with everything they use inside: the page they run in loads nothing. */
async function bundle(dir: string): Promise<{ script: string; styles: string }> {
  const out = await build({
    root: dir,
    configFile: false,
    logLevel: 'warn',
    plugins: [react(), tailwindcss()],
    resolve: { tsconfigPaths: true, dedupe: ['react', 'react-dom'] },
    define: { 'process.env.NODE_ENV': '"production"' },
    build: {
      write: false,
      cssCodeSplit: false,
      assetsInlineLimit: Number.MAX_SAFE_INTEGER,
      lib: { entry: join(dir, 'src/main.tsx'), name: 'ewInterface', formats: ['iife'], fileName: 'interface' },
    },
  });
  const files = (Array.isArray(out) ? out : [out as Rolldown.RolldownOutput]).flatMap((o) => o.output);
  const script = files.find((f) => f.type === 'chunk');
  const styles = files.find((f) => f.type === 'asset' && f.fileName.endsWith('.css'));
  if (script?.type !== 'chunk') throw new Error('The interface built no script');
  return { script: script.code, styles: styles?.type === 'asset' ? styles.source.toString() : '' };
}

/** Build an interface folder into `<out>/<key>-<version>.ewui`, signed with your publisher key. */
export async function packInterfaceDir(dir: string, keyFile: string, outDir?: string): Promise<{ file: string; lines: string[] }> {
  const root = resolve(dir);
  const loaded = (await import(pathToFileURL(join(root, 'src/manifest.ts')).href)) as { default?: unknown };
  if (loaded.default === undefined) throw new Error(`${dir}/src/manifest.ts has no default export`);
  const signed = signPackage(packInterface(loaded.default, await bundle(root)), 'publisher', readFileSync(keyFile, 'utf8'));
  const { manifest, script, styles } = signed.package;
  const out = outDir ?? join(root, 'dist');
  mkdirSync(out, { recursive: true });
  const file = join(out, `${manifest.key}-${manifest.version}.ewui`);
  const text = JSON.stringify(signed);
  parseInterfacePackage(text);
  writeFileSync(file, `${text}\n`);
  return {
    file,
    lines: [
      `Packed and signed ${manifest.key} ${manifest.version}`,
      `Needs:  ${Object.values(manifest.needs)
        .map((n) => n.label + (n.optional === true ? ' (optional)' : ''))
        .join(', ')}`,
      `Size:   ${String(Math.round((script.length + styles.length) / 1024))} KB`,
      `File:   ${file}`,
      `Digest: ${signed.digest}`,
    ],
  };
}

/** Upload a signed interface package for review, with your publishing token. */
export async function publishInterface(file: string, registry: string, token: string, fetchFn: typeof fetch = fetch): Promise<string[]> {
  const text = readFileSync(file, 'utf8');
  const { manifest } = parseInterfacePackage(text).package;
  const res = await fetchFn(`${registry.replace(/\/$/, '')}/v1/registry/interfaces`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: text,
  });
  const body = (await res.json().catch(() => ({}))) as { message?: string; details?: { problems?: string[] } };
  if (!res.ok)
    throw new Error(
      [`The registry refused it: ${body.message ?? res.statusText}`, ...(body.details?.problems ?? []).map((p) => `  - ${p}`)].join('\n'),
    );
  return [`Published ${manifest.key} ${manifest.version}: waiting for review.`];
}
