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
    'project.json':
      JSON.stringify(
        {
          name: `module-${o.key}`,
          $schema: '../../node_modules/nx/schemas/project-schema.json',
          sourceRoot: `${root}/src`,
          projectType: 'library',
          tags: ['scope:module', 'type:module', `tier:${tier}`],
          targets: { typecheck: {}, lint: {}, test: {} },
        },
        null,
        2,
      ) + '\n',
    'tsconfig.json':
      JSON.stringify({ extends: '../../tsconfig.base.json', include: ['src/**/*.ts', 'tests/**/*.ts', 'vitest.config.ts'] }, null, 2) +
      '\n',
    'vitest.config.ts': "import { preset } from '../../tools/vitest.preset.ts';\n\nexport default preset({ environment: 'node' });\n",
    'README.md': `# ${name}\n\n${o.description}\n\nA module package: installed per workspace through the change pipeline (Settings → Modules, or a\nchange set with \`installModule\`). Its rules are data in \`src/module.ts\`. Test it through the install\npath (\`createTestWorkspace\` from \`@ew/sdk/testing\`).\n`,
    'src/module.ts': `import { defineModule, type LayerEntry } from '@ew/sdk';

/**
 * ${name}: ${o.description}
 * Every rule is data: objects, fields, flows, models, workflows, layouts and navigation.
 */
const NS = '${ns}';

const layer: LayerEntry[] = [
  {
    op: 'define',
    id: \`object:\${NS}.item\`,
    type: 'object',
    props: { key: \`\${NS}.item\`, labelSingular: 'Item', labelPlural: 'Items', titleField: 'name' },
  },
  {
    op: 'define',
    id: \`field:\${NS}.item.name\`,
    type: 'field',
    props: { object: \`\${NS}.item\`, key: 'name', type: 'text', label: 'Name', required: true },
  },
];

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
  layer,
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
  };
  return { root, files, namespace: ns };
}

module.exports = { moduleFiles, namespaceOf, TIERS };
