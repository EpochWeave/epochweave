/** Every connector library file checks, is keyed uniquely, has its logo and carries no secret values (ADR 0042). */
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkConnectorDefinition } from '@ew/platform/connections';
import { libraryLogo, readConnectorLibrary } from '../../src/infrastructure/connector-library';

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

  it("builds each connector's own SVG logo in", () => {
    for (const d of library as unknown as { key: string; logo?: string }[]) {
      expect(d.logo, d.key).toMatch(/^data:image\/svg\+xml;base64,/);
      const svg = Buffer.from((d.logo ?? '').split(',')[1] ?? '', 'base64').toString('utf8');
      expect(svg, d.key).toMatch(/^\s*(<\?xml[^>]*>\s*)?<svg[\s>]/);
    }
  });

  it('refuses logos with scripts, outside references, too many bytes or another folder', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ew-library-'));
    mkdirSync(join(dir, 'logos'));
    const put = (name: string, svg: string): string => {
      writeFileSync(join(dir, 'logos', name), svg);
      return `logos/${name}`;
    };
    expect(libraryLogo(dir, put('ok.svg', '<svg xmlns="http://www.w3.org/2000/svg"><use href="#a"/></svg>'))).toMatch(
      /^data:image\/svg\+xml;base64,/,
    );
    expect(() => libraryLogo(dir, put('script.svg', '<svg><script>alert(1)</script></svg>'))).toThrow(/scripts or outside/);
    expect(() => libraryLogo(dir, put('handler.svg', '<svg onload="x()"></svg>'))).toThrow(/scripts or outside/);
    expect(() => libraryLogo(dir, put('outside.svg', '<svg><image href="https://tracker.test/p.png"/></svg>'))).toThrow(
      /scripts or outside/,
    );
    expect(() => libraryLogo(dir, put('big.svg', `<svg>${' '.repeat(20_001)}</svg>`))).toThrow(/over 20000 bytes/);
    expect(() => libraryLogo(dir, put('png.svg', 'not an svg'))).toThrow(/not an SVG/);
    expect(() => libraryLogo(dir, '../secrets.svg')).toThrow(/must be logos/);
  });

  it('reads nothing from a folder that is not there', () => {
    expect(readConnectorLibrary('/nonexistent/connector-library')).toEqual([]);
  });
});
