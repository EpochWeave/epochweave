import { parse as parseYaml } from 'yaml';
import { DomainError } from '@ew/shared/utils';
import { importOpenApi, ImportError, type ImportResult } from '../domain/openapi-import';
import { safeRequest, type NetworkOptions } from './safe-http';

const MAX_DOCUMENT = 5_000_000;

/**
 * Import an API description given as text (JSON or YAML) or fetched from an https address through
 * the network guard.
 */
export async function importApiDescription(
  source: { readonly text: string } | { readonly url: string },
  opts: NetworkOptions & { readonly select?: readonly string[] } = {},
): Promise<ImportResult> {
  let text: string;
  if ('url' in source) {
    const res = await safeRequest(
      {
        url: source.url,
        method: 'GET',
        headers: { accept: 'application/json, application/yaml, text/yaml, */*' },
        timeoutMs: 15_000,
        maxResponseBytes: MAX_DOCUMENT,
      },
      opts,
    );
    if (res.status < 200 || res.status >= 300) throw new DomainError('UPSTREAM_FAILED', `The address answered ${String(res.status)}`);
    text = res.body.toString('utf8');
  } else text = source.text;
  if (text.length > MAX_DOCUMENT) throw new DomainError('VALIDATION_FAILED', 'The description is larger than 5 MB');
  let doc: unknown;
  try {
    doc = /^\s*[{[]/.test(text) ? JSON.parse(text) : parseYaml(text, { maxAliasCount: 100 });
  } catch (e) {
    throw new DomainError('VALIDATION_FAILED', `This is not JSON or YAML: ${e instanceof Error ? (e.message.split('\n')[0] ?? '') : ''}`);
  }
  try {
    return importOpenApi(doc, opts.select ? { select: opts.select } : {});
  } catch (e) {
    if (e instanceof ImportError) throw new DomainError('VALIDATION_FAILED', e.message);
    throw e;
  }
}
