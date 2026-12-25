// node --test: the module generator's file plan.
const test = require('node:test');
const assert = require('node:assert/strict');
const { moduleFiles, namespaceOf } = require('../module/files.cjs');

test('a module gets a package with a manifest, a first object and install tests', () => {
  const { root, files, namespace } = moduleFiles({ key: 'field-service', description: 'Jobs and visits', tier: 'partner' });
  assert.equal(root, 'modules/field-service');
  assert.equal(namespace, 'fieldservice');
  for (const f of [
    'project.json',
    'tsconfig.json',
    'vitest.config.ts',
    'README.md',
    'src/module.ts',
    'src/shared/build.ts',
    'src/items/item.ts',
    'tests/module.test.ts',
    'tests/item.test.ts',
  ])
    assert.ok(f in files, `missing ${f}`);
  const project = JSON.parse(files['project.json']);
  assert.equal(project.name, 'module-field-service');
  assert.deepEqual(project.tags, ['scope:module', 'type:module', 'tier:partner']);
  assert.match(files['src/module.ts'], /key: 'field-service'/);
  assert.match(files['src/module.ts'], /from '@ew\/sdk'/);
  assert.match(files['tests/module.test.ts'], /createTestWorkspace\(\{ install: \['field-service'\] \}\)/);
  // The house layout: builders in shared/, one folder per area, one file per object, scenarios.
  assert.match(files['src/module.ts'], /import \{ item \} from '\.\/items\/item'/);
  assert.match(files['src/shared/build.ts'], /export const NS = 'fieldservice'/);
  assert.match(files['tests/item.test.ts'], /createScenario\(\{ install: \['field-service'\]/);
});

test('keys, tiers and fixtures are checked', () => {
  assert.equal(namespaceOf('a-b-c'), 'abc');
  assert.throws(() => moduleFiles({ key: 'Bad', description: 'x' }), /Invalid module key/);
  assert.throws(() => moduleFiles({ key: 'fixture-x', description: 'x' }), /test fixtures/);
  assert.throws(() => moduleFiles({ key: 'stock', description: 'x', tier: 'system' }), /Unknown tier/);
  assert.equal(
    JSON.parse(moduleFiles({ key: 'stock', description: 'x', tier: 'official' }).files['project.json']).tags[2],
    'tier:official',
  );
});

test('quotes in names and descriptions stay inside their strings', () => {
  const { files } = moduleFiles({ key: 'shop', name: "Mama's shop", description: "It's a shop" });
  assert.match(files['src/module.ts'], /name: 'Mama\\'s shop'/);
});
