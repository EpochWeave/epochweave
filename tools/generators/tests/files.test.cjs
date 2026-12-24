// node --test: the library generator's file plan.
const test = require('node:test');
const assert = require('node:assert/strict');
const { libraryFiles, projectName, importPath, SCOPES } = require('../lib/files.cjs');

test('every library gets the standard layout', () => {
  const { root, files } = libraryFiles({ scope: 'platform', name: 'events', description: 'Outbox', extraTags: [], environment: 'node' });
  assert.equal(root, 'libs/platform/events');
  for (const f of ['project.json', 'tsconfig.json', 'vitest.config.ts', 'README.md', 'src/index.ts', 'src/domain/.gitkeep', 'src/application/.gitkeep', 'src/infrastructure/.gitkeep', 'tests/unit/.gitkeep', 'tests/integration/.gitkeep']) {
    assert.ok(f in files, `missing ${f}`);
  }
  const project = JSON.parse(files['project.json']);
  assert.equal(project.name, 'platform-events');
  assert.deepEqual(project.tags, ['scope:platform', 'type:lib']);
});

test('names and import paths follow the conventions', () => {
  assert.equal(projectName('runtime', 'rules'), 'runtime-rules');
  assert.equal(projectName('kernel', 'kernel-ts'), 'kernel-ts');
  assert.equal(importPath('contracts', 'payroll'), '@ew/contracts/payroll');
});

test('extra tags are added and unknown scopes refused', () => {
  const { files } = libraryFiles({ scope: 'platform', name: 'ai-gateway', description: 'x', extraTags: ['expose:composer'], environment: 'node' });
  assert.ok(JSON.parse(files['project.json']).tags.includes('expose:composer'));
  assert.ok(!SCOPES.includes('modules'), 'modules are packages under modules/, not libraries');
  assert.throws(() => libraryFiles({ scope: 'modules', name: 'x', description: 'x', extraTags: [], environment: 'node' }), /Unknown scope/);
});
