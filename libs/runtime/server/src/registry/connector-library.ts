import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, normalize } from 'node:path';
import type { ConnectorRegistry } from './connector-registry';

/** Largest logo file the library accepts. */
export const LIBRARY_LOGO_MAX_BYTES = 20_000;

/**
 * Check a library logo and return it as a data URI. Only SVG, small, and drawn by itself: no
 * scripts, event handlers, embedded documents or outside references (images show them inertly,
 * but the library keeps them out anyway).
 */
export function libraryLogo(dir: string, path: string): string {
  const rel = normalize(path);
  if (!/^logos\/[a-z0-9-]+\.svg$/.test(rel)) throw new Error(`Library logo ${path} must be logos/<name>.svg`);
  const file = join(dir, rel);
  if (statSync(file).size > LIBRARY_LOGO_MAX_BYTES) throw new Error(`Library logo ${path} is over ${String(LIBRARY_LOGO_MAX_BYTES)} bytes`);
  const svg = readFileSync(file, 'utf8');
  if (!/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/.test(svg)) throw new Error(`Library logo ${path} is not an SVG`);
  if (/<script|<foreignObject|<iframe|<image|\son[a-z]+\s*=|javascript:|(?:xlink:)?href\s*=\s*["'](?!#)/i.test(svg))
    throw new Error(`Library logo ${path} has scripts or outside references`);
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

/**
 * The connector library's definitions, sorted by file name, with logo files built in as data
 * URIs; none if the folder is missing.
 */
export function readConnectorLibrary(dir: string): unknown[] {
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  return files.sort().map((f) => {
    let definition: unknown;
    try {
      definition = JSON.parse(readFileSync(join(dir, f), 'utf8')) as unknown;
    } catch (e) {
      throw new Error(`Connector library file ${f} is not JSON: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
    if (definition !== null && typeof definition === 'object' && 'logo' in definition) {
      const logo = definition.logo;
      if (typeof logo === 'string' && !logo.startsWith('data:') && !logo.startsWith('https:'))
        return { ...definition, logo: libraryLogo(dir, logo) };
    }
    return definition;
  });
}

/** Add the connector library in a folder to the console as drafts (ADR 0042). */
export function seedConnectorLibrary(registry: ConnectorRegistry, dir: string): Promise<{ added: string[]; refreshed: string[] }> {
  return registry.seedLibrary(readConnectorLibrary(dir));
}
