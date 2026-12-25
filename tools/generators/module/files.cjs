// Pure file templates for a new module package under modules/<key>. Shared by the Nx generator
// (`pnpm nx g @ew/tools:module`) and tools/scripts/new-module.mjs.
'use strict';

const TIERS = ['official', 'partner'];

function namespaceOf(key) {
  return key.replace(/-/g, '');
}

function titleOf(key) {
  return key
    .split('-')
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

/** JSON the way the repository's formatter writes it: short lists of plain values on one line. */
function json(value) {
  return (
    JSON.stringify(value, null, 2).replace(
      /\[\n\s*((?:"[^"\n]*"|[\d.]+|true|false|null)(?:,\n\s*(?:"[^"\n]*"|[\d.]+|true|false|null))*)\n\s*\]/g,
      (all, items) => {
        const line = `[${items.split(/,\n\s*/).join(', ')}]`;
        return line.length <= 100 ? line : all;
      },
    ) + '\n'
  );
}

/** A steady accent for a new module: the same key always gets the same calm colour (hue from the key, 32% saturation, 40% lightness). */
function accentFor(key) {
  let h = 0;
  for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) % 360;
  const a = 0.32 * 0.4;
  const f = (n) => {
    const k = (n + h / 30) % 12;
    return Math.round((0.4 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

/**
 * Returns the module's root and a map of relative path -> content.
 * @param {{key: string, name?: string, description: string, tier?: string, publisher?: string}} o
 */
function moduleFiles(o) {
  if (!/^[a-z][a-z0-9-]{1,39}$/.test(o.key))
    throw new Error(`Invalid module key "${o.key}": lowercase letters, digits and -, 2 to 40 long.`);
  if (o.key.startsWith('fixture-')) throw new Error('fixture-* keys are for test fixtures; name a product module after what it does.');
  const tier = o.tier ?? 'partner';
  if (!TIERS.includes(tier)) throw new Error(`Unknown tier "${tier}". Use one of ${TIERS.join(', ')}.`);
  const ns = namespaceOf(o.key);
  const name = o.name ?? titleOf(o.key);
  const root = `modules/${o.key}`;
  const files = {
    'project.json': json({
      name: `module-${o.key}`,
      $schema: '../../node_modules/nx/schemas/project-schema.json',
      sourceRoot: `${root}/src`,
      projectType: 'library',
      tags: ['scope:module', 'type:module', `tier:${tier}`],
      targets: { typecheck: {}, lint: {}, test: {} },
    }),
    'tsconfig.json': json({ extends: '../../tsconfig.base.json', include: ['src/**/*.ts', 'tests/**/*.ts', 'vitest.config.ts'] }),
    'vitest.config.ts': "import { preset } from '../../tools/vitest.preset.ts';\n\nexport default preset({ environment: 'node' });\n",
    'README.md': `# ${name}

${o.description}

A module package: installed per workspace through the change pipeline (Settings → Modules, or a
change set with \`installModule\`). Every rule is data: objects, models, flows, workflows, layouts.

## Layout

One folder per area of the business, one file per object with everything about it (fields, flow,
models, workflows, layout). \`module.ts\` holds the manifest and lists the pieces in order.

\`\`\`
src/
  module.ts         manifest and the layer, in order
  shared/build.ts   builders: object, field, define, options, f (a formula)
  items/item.ts     the first object (rename the folder after its area)
tests/
  module.test.ts    the package installs and declares what it should
  item.test.ts      a scenario on a real database: records, rules, flows, workflows
\`\`\`

Run the tests with \`pnpm nx test module-${o.key}\` (scenarios need the local stack: Postgres and
OpenFGA).
`,
    'src/shared/build.ts': `import type { LayerEntry } from '@ew/sdk';

/** Builders for the module's metadata: every component is plain data. */
export const NS = '${ns}';
export type Props = Record<string, unknown>;
export type Entry = LayerEntry & { op: 'define' };
type Kind = Entry['type'];

export const define = (id: string, type: Kind, props: Props): Entry => ({ op: 'define', id, type, props });
export const object = (key: string, singular: string, plural: string, extra: Props = {}): Entry =>
  define(\`object:\${NS}.\${key}\`, 'object', { key: \`\${NS}.\${key}\`, labelSingular: singular, labelPlural: plural, ...extra });
export const field = (obj: string, key: string, fieldType: string, label: string, extra: Props = {}): Entry =>
  define(\`field:\${NS}.\${obj}.\${key}\`, 'field', { object: \`\${NS}.\${obj}\`, key, type: fieldType, label, ...extra });
export const options = (...pairs: [string, string, string?][]): { options: Props[] } => ({
  options: pairs.map(([id, label, color]) => ({ id, label, ...(color !== undefined ? { color } : {}) })),
});
/** A formula inside a workflow step's values. */
export const f = (formula: string): { $formula: string } => ({ $formula: formula });
`,
    'src/items/item.ts': `import { define, type Entry, field, NS, object } from '../shared/build';

/** An item: everything about it in one place (fields, rules, layout). */
export const item: Entry[] = [
  object('item', 'Item', 'Items', { titleField: 'name', layout: \`layout:\${NS}.item\` }),
  field('item', 'name', 'text', 'Name', { required: true }),
  field('item', 'notes', 'longText', 'Notes'),
  define(\`layout:\${NS}.item\`, 'layout', {
    name: 'Item',
    template: 'standard',
    elements: [
      { id: 'details', kind: 'section', label: 'Item' },
      { id: 'name', kind: 'field', parent: 'details', field: 'name' },
      { id: 'notes', kind: 'field', parent: 'details', field: 'notes' },
      { id: 'historyTab', kind: 'tab', label: 'History' },
      { id: 'history', kind: 'block', parent: 'historyTab', block: 'timeline' },
    ],
  }),
];
`,
    'src/module.ts': `import { defineModule } from '@ew/sdk';
import { item } from './items/item';

/**
 * ${name}: ${o.description}
 * Every rule is data: objects, fields, flows, models, workflows, layouts and navigation.
 */
export default defineModule({
  manifest: {
    key: '${o.key}',
    name: '${name.replace(/'/g, "\\'")}',
    version: '0.1.0',
    tier: '${tier}',
    description: '${o.description.replace(/'/g, "\\'")}',
    // How it looks in Settings > Modules: a module icon (ledger, people, cart, stock, calendar,
    // briefcase, property, delivery, health, school, repairs, analytics, support, receipt, farm,
    // factory) and an accent; or a logo and banner image (PNG, JPEG or WebP data URLs).
    icon: 'briefcase',
    accent: '${accentFor(o.key)}',
    publisher: '${(o.publisher ?? 'EpochWeave').replace(/'/g, "\\'")}',
  },
  // In order: each area's objects, then reports and navigation.
  layer: [...item],
});
`,
    'tests/module.test.ts': `import { createTestWorkspace } from '@ew/sdk/testing';
import { describe, expect, it } from 'vitest';
import mod from '../src/module';

describe('${o.key}', () => {
  it('declares a valid package', () => {
    expect(mod.manifest.key).toBe('${o.key}');
  });

  it('installs through the module host', async () => {
    const ws = await createTestWorkspace({ install: ['${o.key}'] });
    expect(ws.installed().map((m) => m.manifest.key)).toEqual(['${o.key}']);
    const entries = ws.layers.flatMap((l) => l.entries);
    expect(entries.some((e) => e.id === 'object:${ns}.item')).toBe(true);
  });
});
`,
    'tests/item.test.ts': `import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createScenario, type Scenario } from '@ew/sdk/testing';

/** A scenario: the module installed in a real workspace, with people in roles. */
let s: Scenario;
beforeAll(async () => {
  s = await createScenario({ install: ['${o.key}'], people: { viewer: 'viewer' } });
}, 180_000);
afterAll(async () => {
  await s.close();
});

describe('items', () => {
  it('keeps an item with its name, and refuses one without', async () => {
    const made = await s.create('${ns}.item', { name: 'First' });
    expect(made.values['name']).toBe('First');
    expect((await s.refusal(s.create('${ns}.item', { notes: 'No name' }))).code).toBe('VALIDATION_FAILED');
  });

  it('lets a viewer read but not add', async () => {
    expect((await s.list('${ns}.item', [], 'viewer')).length).toBeGreaterThan(0);
    expect((await s.refusal(s.create('${ns}.item', { name: 'Nope' }, 'viewer'))).code).toBe('FORBIDDEN');
  });
});
`,
  };
  return { root, files, namespace: ns };
}

module.exports = { moduleFiles, namespaceOf, TIERS };
