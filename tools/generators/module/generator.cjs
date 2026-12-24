// Nx generator: `pnpm nx g @ew/tools:module --key=stock --description="..." [--tier=official]`.
'use strict';

const { moduleFiles } = require('./files.cjs');

/**
 * @param {import('@nx/devkit').Tree} tree
 * @param {{key: string, name?: string, description?: string, tier?: string, publisher?: string}} options
 */
async function moduleGenerator(tree, options) {
  const { root, files } = moduleFiles({ ...options, description: options.description || 'TODO: describe this module.' });
  if (tree.exists(`${root}/project.json`)) throw new Error(`${root} already exists.`);
  for (const [rel, content] of Object.entries(files)) tree.write(`${root}/${rel}`, content);
}

module.exports = moduleGenerator;
module.exports.default = moduleGenerator;
