// Pure file templates for a standard library. Shared by the Nx generator and tools/scripts/new-lib.mjs.
'use strict';

const SCOPES = ['platform', 'runtime', 'kernel', 'contracts', 'composer', 'ui', 'sdk', 'shared'];

const TAG_FOR_SCOPE = {
  platform: 'scope:platform',
  runtime: 'scope:runtime',
  kernel: 'scope:kernel',
  contracts: 'scope:contracts',
  composer: 'scope:composer',
  ui: 'scope:ui',
  sdk: 'scope:sdk',
  shared: 'scope:shared',
};

function libRoot(scope, name) {
  return scope === 'sdk' ? 'libs/sdk' : `libs/${scope}/${name}`;
}

function projectName(scope, name) {
  if (scope === 'sdk') return 'sdk';
  if (scope === 'kernel') return name;
  return `${scope}-${name}`;
}

function importPath(scope, name) {
  if (scope === 'sdk') return '@ew/sdk';
  if (scope === 'kernel') return '@ew/kernel';
  return `@ew/${scope}/${name}`;
}

/**
 * Returns a map of relative path -> file content for a new library.
 * @param {{scope: string, name: string, description: string, owner?: string, extraTags?: string[], environment?: 'node'|'jsdom'}} o
 */
function libraryFiles(o) {
  if (!SCOPES.includes(o.scope)) throw new Error(`Unknown scope "${o.scope}". Use one of ${SCOPES.join(', ')}.`);
  if (!/^[a-z][a-z0-9-]*$/.test(o.name)) throw new Error(`Invalid lib name "${o.name}" (kebab-case).`);
  const root = libRoot(o.scope, o.name);
  const depth = root.split('/').length;
  const up = '../'.repeat(depth);
  const tags = [TAG_FOR_SCOPE[o.scope], 'type:lib', ...(o.extraTags || [])];
  const env = o.environment || 'node';
  const files = {};
  files['project.json'] =
    JSON.stringify(
      {
        name: projectName(o.scope, o.name),
        $schema: `${up}node_modules/nx/schemas/project-schema.json`,
        sourceRoot: `${root}/src`,
        projectType: 'library',
        tags,
        targets: { typecheck: {}, lint: {}, test: {} },
      },
      null,
      2,
    ) + '\n';
  files['tsconfig.json'] =
    JSON.stringify(
      {
        extends: `${up}tsconfig.base.json`,
        include: ['src/**/*.ts', 'src/**/*.tsx', 'tests/**/*.ts', 'tests/**/*.tsx', 'vitest.config.ts'],
      },
      null,
      2,
    ) + '\n';
  files['vitest.config.ts'] =
    `import { preset } from '${up}tools/vitest.preset.ts';\n\nexport default preset({ environment: '${env}' });\n`;
  files['src/index.ts'] = `/**\n * Public API of ${importPath(o.scope, o.name)}. Everything not exported here is private.\n */\nexport {};\n`;
  files['src/domain/.gitkeep'] = '';
  files['src/application/.gitkeep'] = '';
  files['src/infrastructure/.gitkeep'] = '';
  files['tests/unit/.gitkeep'] = '';
  files['tests/integration/.gitkeep'] = '';
  files['README.md'] =
    `# ${importPath(o.scope, o.name)}\n\n${o.description}\n\n` +
    `- **Owner:** ${o.owner || 'platform team'}\n- **Tags:** ${tags.join(', ')}\n\n` +
    `## Layout\n\n- \`src/domain\`: entities, value objects, rules (no framework, no I/O)\n` +
    `- \`src/application\`: use cases and ports\n- \`src/infrastructure\`: adapters\n` +
    `- \`src/index.ts\`: the only public API\n\n## Public API\n\nSee \`src/index.ts\`.\n`;
  return { root, files, project: projectName(o.scope, o.name), importPath: importPath(o.scope, o.name) };
}

module.exports = { libraryFiles, SCOPES, libRoot, projectName, importPath };
