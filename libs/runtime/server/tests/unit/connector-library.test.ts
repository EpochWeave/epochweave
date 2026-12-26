/** Every connector library file checks, is keyed uniquely and carries no secret values (ADR 0042). */
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkConnectorDefinition } from '@ew/platform/connections';
import { readConnectorLibrary } from '../../src/registry/connector-library';

const LIBRARY = fileURLToPath(new URL('../../../../../connectors/library/', import.meta.url));
const library = readConnectorLibrary(LIBRARY) as { key: string; version: string }[];

describe('the connector library', () => {
  it('has common connectors, each checking, keyed like its file, without secrets', () => {
    expect(library.length).toBeGreaterThanOrEqual(25);
    for (const key of ['mpesa', 'slack', 'gmail', 'google-sheets', 'jira', 'whatsapp', 'stripe', 'africas-talking']) {
      expect(library.map((d) => d.key)).toContain(key);
    }
    for (const d of library) {
      const r = checkConnectorDefinition(d);
      expect(r.issues, d.key).toEqual([]);
      expect(r.definition?.version).toBe('1.0.0');
      const fields = (r.definition?.fields ?? []).filter((f) => f.type === 'secret');
      for (const f of fields) expect(f.default, `${d.key}.${f.key}`).toBeUndefined();
    }
    expect(new Set(library.map((d) => d.key)).size).toBe(library.length);
  });

  it('reads nothing from a folder that is not there', () => {
    expect(readConnectorLibrary('/nonexistent/connector-library')).toEqual([]);
  });
});
