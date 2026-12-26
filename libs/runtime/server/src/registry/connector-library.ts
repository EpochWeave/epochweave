import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConnectorRegistry } from './connector-registry';

/** The connector library's definitions as written, sorted by file name; none if the folder is missing. */
export function readConnectorLibrary(dir: string): unknown[] {
  let files: string[];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch {
    return [];
  }
  return files.sort().map((f) => {
    try {
      return JSON.parse(readFileSync(join(dir, f), 'utf8')) as unknown;
    } catch (e) {
      throw new Error(`Connector library file ${f} is not JSON: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
    }
  });
}

/** Add the connector library in a folder to the console as drafts (ADR 0042). */
export function seedConnectorLibrary(registry: ConnectorRegistry, dir: string): Promise<{ added: string[]; refreshed: string[] }> {
  return registry.seedLibrary(readConnectorLibrary(dir));
}
