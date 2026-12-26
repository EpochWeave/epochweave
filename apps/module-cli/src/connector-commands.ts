import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { ConnectorEngine, checkConnectorDefinition, type TrialRun, type TrialSettings } from '@ew/platform/connections';
import { packConnector, parseConnectorPackage, signPackage } from '@ew/runtime/module-host';
import type { ConnectorDefinition } from '@ew/shared/contracts';

/**
 * `ew-module connector …` (ADR 0039): what a developer runs to check, try, pack and publish a
 * connector file. Each returns the lines to print; failures throw with a message to show.
 */

function readDefinition(file: string): ConnectorDefinition {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error(`${file} is not JSON`);
  }
  const r = checkConnectorDefinition(raw);
  if (!r.definition) throw new Error([`${file} does not check:`, ...r.issues.map((i) => `  - ${i.path}: ${i.message}`)].join('\n'));
  return r.definition;
}

/** Check a connector file: every problem with where it is. */
export function validate(file: string): { ok: boolean; lines: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return { ok: false, lines: [`${file} is not JSON`] };
  }
  const r = checkConnectorDefinition(raw);
  if (!r.definition)
    return {
      ok: false,
      lines: [`${file} has ${String(r.issues.length)} problem(s):`, ...r.issues.map((i) => `  - ${i.path}: ${i.message}`)],
    };
  const d = r.definition;
  return {
    ok: true,
    lines: [`${d.key} ${d.version}: checks, with ${String(d.actions.length)} action(s) and ${String(d.triggers?.length ?? 0)} trigger(s)`],
  };
}

/**
 * Try a connector against the real service: its test request, or one action. Settings come from a
 * JSON file of { fields, secrets, accessToken, environment } that stays on your machine.
 */
export async function trial(
  file: string,
  opts: { settings?: string; action?: string; input?: string; allowPrivate?: boolean },
): Promise<{ ok: boolean; lines: string[] }> {
  const d = readDefinition(file);
  const settings = opts.settings !== undefined ? (JSON.parse(readFileSync(opts.settings, 'utf8')) as TrialSettings) : {};
  const run: TrialRun =
    opts.action !== undefined
      ? { kind: 'action', action: opts.action, input: opts.input !== undefined ? (JSON.parse(opts.input) as Record<string, unknown>) : {} }
      : { kind: 'test' };
  const engine = new ConnectorEngine({
    redirectUri: 'http://localhost/oauth/callback',
    ...(opts.allowPrivate ? { allowPrivateNetworks: true } : {}),
  });
  const r = await engine.trial(d, settings, run);
  const what = run.kind === 'test' ? 'The test' : `The action ${run.kind === 'action' ? run.action : ''}`;
  return {
    ok: r.ok,
    lines: [`${what} ${r.ok ? 'passed' : 'failed'}: ${r.detail}`, ...(r.data !== undefined ? [JSON.stringify(r.data, null, 2)] : [])],
  };
}

/** Pack a connector file into `<out>/<key>-<version>.ewconn`, signed with your publisher key. */
export function packSigned(file: string, keyFile: string, outDir?: string): { file: string; lines: string[] } {
  const signed = signPackage(packConnector(readDefinition(file)), 'publisher', readFileSync(keyFile, 'utf8'));
  const d = signed.package.definition;
  const out = outDir ?? join(dirname(resolve(file)), 'dist');
  mkdirSync(out, { recursive: true });
  const target = join(out, `${d.key}-${d.version}.ewconn`);
  writeFileSync(target, `${JSON.stringify(signed, null, 1)}\n`);
  return { file: target, lines: [`Packed and signed ${d.key} ${d.version}`, `File:   ${target}`, `Digest: ${signed.digest}`] };
}

/** Upload a signed connector package for review, with your publishing token. */
export async function publishConnector(file: string, registry: string, token: string, fetchFn: typeof fetch = fetch): Promise<string[]> {
  const text = readFileSync(file, 'utf8');
  const pkg = parseConnectorPackage(text);
  if (!pkg.signatures.some((s) => s.role === 'publisher'))
    throw new Error('Pack it with your key first: ew-module connector pack <file> --key <publisher.key>');
  const res = await fetchFn(`${registry.replace(/\/$/, '')}/v1/registry/connectors`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: text,
  });
  const body = (await res.json().catch(() => ({}))) as { message?: string; details?: { problems?: string[] }; status?: string };
  if (!res.ok)
    throw new Error(
      [`The registry refused it: ${body.message ?? res.statusText}`, ...(body.details?.problems ?? []).map((p) => `  - ${p}`)].join('\n'),
    );
  const d = pkg.package.definition;
  return [`Published ${d.key} ${d.version}: waiting for review. Staff test it against the service before it is listed.`];
}
