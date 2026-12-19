// Nx generator: `pnpm nx g @ew/tools:lib --scope=platform --name=foo --description="..."`.
'use strict';

const { libraryFiles } = require('./files.cjs');

/**
 * @param {import('@nx/devkit').Tree} tree
 * @param {{scope: string, name: string, description?: string, owner?: string}} options
 */
async function libGenerator(tree, options) {
  const { root, files, importPath } = libraryFiles({
    scope: options.scope,
    name: options.name,
    description: options.description || 'TODO: describe this library.',
    owner: options.owner,
  });
  if (tree.exists(`${root}/project.json`)) throw new Error(`${root} already exists.`);
  for (const [rel, content] of Object.entries(files)) tree.write(`${root}/${rel}`, content);

  const tsconfig = JSON.parse(tree.read('tsconfig.base.json', 'utf-8'));
  tsconfig.compilerOptions.paths[importPath] = [`./${root}/src/index.ts`];
  tree.write('tsconfig.base.json', JSON.stringify(tsconfig, null, 2) + '\n');
}

module.exports = libGenerator;
module.exports.default = libGenerator;
