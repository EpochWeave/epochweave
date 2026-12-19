// Nx generator: `pnpm nx g @ew/tools:wp --id=WP-32 --title="..." --dependsOn=WP-05,WP-06`.
'use strict';

/**
 * @param {import('@nx/devkit').Tree} tree
 * @param {{id: string, title: string, dependsOn?: string, test?: string}} o
 */
async function wpGenerator(tree, o) {
  if (!/^WP-\d{2,}$/.test(o.id)) throw new Error('id must look like WP-32');
  const specPath = `specs/${o.id}.md`;
  if (tree.exists(specPath)) throw new Error(`${specPath} already exists`);
  const deps = (o.dependsOn || '').split(',').map((s) => s.trim()).filter(Boolean);
  tree.write(
    specPath,
    `# ${o.id}: ${o.title}\n\nStatus: draft (pending human review)\n\n## Goal\n\n## Reference notes to read\n\n## Design\n\n## Acceptance tests\n\n## Out of scope\n`,
  );
  const wp = JSON.parse(tree.read('work-packages.json', 'utf-8'));
  wp.packages.push({ id: o.id, title: o.title, status: 'todo', dependsOn: deps, test: o.test || '', spec: specPath, review: 'pending' });
  tree.write('work-packages.json', JSON.stringify(wp, null, 2) + '\n');
}

module.exports = wpGenerator;
module.exports.default = wpGenerator;
