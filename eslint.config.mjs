// Root ESLint flat config. Module boundaries follow docs/architecture.md and AGENTS.md.
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import nx from '@nx/eslint-plugin';
import prettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';

const allowedByScope = [
  { sourceTag: 'scope:shared', onlyDependOnLibsWithTags: ['scope:shared'] },
  { sourceTag: 'scope:kernel', onlyDependOnLibsWithTags: ['scope:kernel'] },
  {
    sourceTag: 'scope:platform',
    onlyDependOnLibsWithTags: ['scope:platform', 'scope:kernel', 'scope:shared'],
  },
  {
    sourceTag: 'scope:runtime',
    onlyDependOnLibsWithTags: ['scope:platform', 'scope:runtime', 'scope:kernel', 'scope:shared'],
  },
  {
    sourceTag: 'scope:sdk',
    onlyDependOnLibsWithTags: ['scope:platform', 'scope:runtime', 'scope:kernel', 'scope:shared'],
  },
  { sourceTag: 'scope:contracts', onlyDependOnLibsWithTags: ['scope:contracts', 'scope:shared'] },
  // Modules (top-level modules/) use only the public SDK, contracts and shared code.
  // Kernel calculations reach them through the SDK's host context, never by import.
  { sourceTag: 'scope:module', onlyDependOnLibsWithTags: ['scope:sdk', 'scope:contracts', 'scope:shared'] },
  {
    sourceTag: 'scope:composer',
    onlyDependOnLibsWithTags: ['scope:composer', 'scope:sdk', 'expose:composer', 'scope:shared'],
  },
  // Interfaces (top-level interfaces/) are React packages: the shared components and nothing of the app.
  { sourceTag: 'scope:interface', onlyDependOnLibsWithTags: ['scope:ui', 'scope:shared'] },
  { sourceTag: 'scope:ui', onlyDependOnLibsWithTags: ['scope:ui', 'scope:shared'] },
  { sourceTag: 'type:app', notDependOnLibsWithTags: ['type:app'] },
];

const noModuleImports = {
  regex: '(^|/)modules/|^@ew/modules',
  message: 'Never import a module. Install it through the module registry; share types via @ew/contracts/*.',
};
const noInterfaceImports = {
  regex: '(^|\\.\\./)interfaces/[a-z-]+/src',
  message: 'Never import an interface. It is published and loaded at run time (ADR 0051).',
};

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/tmp/**',
      '**/.nx/**',
      '**/target/**',
      '**/coverage/**',
      '**/*.d.ts',
      '**/pkg/**',
      'tools/provenance/fixtures/**',
      'apps/mobile/**',
      '**/playwright-report/**',
      '**/test-results/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  // React code follows the rules of hooks (and the React Compiler's checks).
  {
    files: ['libs/ui/**/*.{ts,tsx}', 'apps/web/**/*.{ts,tsx}', 'interfaces/**/*.{ts,tsx}'],
    ...reactHooks.configs.flat['recommended-latest'],
  },
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    plugins: { '@nx': nx },
    rules: {
      '@nx/enforce-module-boundaries': [
        'error',
        { enforceBuildableLibDependency: false, allow: [], depConstraints: allowedByScope, banTransitiveDependencies: false },
      ],
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-non-null-assertion': 'error',
      '@typescript-eslint/consistent-type-assertions': ['error', { assertionStyle: 'as', objectLiteralTypeAssertions: 'never' }],
      '@typescript-eslint/restrict-template-expressions': ['error', { allowNumber: true, allowBoolean: true }],
      '@typescript-eslint/no-extraneous-class': 'off',
      '@typescript-eslint/no-unnecessary-condition': 'off',
      '@typescript-eslint/no-unnecessary-type-parameters': 'off',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      'no-console': 'error',
    },
  },
  {
    // Nothing imports a module's code. Modules are installed per workspace and loaded at runtime
    // from the module registry. Only a module's own files (and its tests) reach into modules/<name>.
    files: ['apps/**/*.{ts,tsx}', 'libs/**/*.{ts,tsx}', 'tools/**/*.ts', 'templates/**/*.ts', 'evals/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [noModuleImports, noInterfaceImports],
        },
      ],
    },
  },
  {
    // The browser app cannot load Node-only code: @ew/shared/utils uses node:crypto.
    files: ['apps/web/src/**/*.{ts,tsx}', 'libs/ui/*/src/**/*.{ts,tsx}', 'interfaces/*/src/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            noModuleImports,
            noInterfaceImports,
            { group: ['@ew/shared/utils', 'node:*'], message: 'Node-only code does not load in the browser; write a browser-safe helper.' },
          ],
        },
      ],
    },
  },
  {
    // Domain and application layers stay framework-free.
    files: ['**/src/domain/**/*.ts', '**/src/application/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['@nestjs/*'], message: 'domain/ and application/ never import NestJS.' },
            { group: ['pg', 'ioredis', 'fastify'], message: 'I/O belongs in infrastructure/.' },
            noModuleImports,
          ],
        },
      ],
    },
  },
  {
    // Fixed tables are queried through the typed builder (ADR 0035). Raw SQL text stays where the
    // schema itself is the variable: customer tables, schema changes and transaction plumbing.
    files: ['apps/**/src/**/*.ts', 'libs/**/src/**/*.ts'],
    ignores: [
      'libs/platform/tenancy/src/infrastructure/database.ts',
      'libs/platform/tenancy/src/infrastructure/schema-owner.ts',
      'libs/platform/tenancy/src/infrastructure/test-database.ts',
      'libs/platform/data/src/infrastructure/record-repository.ts',
      'libs/platform/data/src/infrastructure/schema-sync.ts',
    ],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "CallExpression[callee.property.name='query'][arguments.0.type=/^(Literal|TemplateLiteral)$/]",
          message: 'Query fixed tables with the typed builder (db.tx, db.systemDb, db.appDb; ADR 0035), not SQL text.',
        },
      ],
    },
  },
  {
    files: ['**/*.mjs', '**/*.js', '**/*.cjs'],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: { globals: { console: 'readonly', process: 'readonly', URL: 'readonly' } },
    rules: { 'no-console': 'off' },
  },
  {
    files: ['tools/**/*.ts', '**/tests/**/*.ts', '**/*.test.ts', '**/*.test.tsx', '**/vitest.config.ts', 'apps/**/src/main.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    // Test configs import the shared preset from the workspace root.
    files: ['**/vitest.config.ts', '**/vite.config.ts', '**/playwright.config.ts'],
    rules: { '@nx/enforce-module-boundaries': 'off' },
  },
  prettier,
  // shadcn/ui components are installed by the shadcn CLI and never edited (MIT, see the folder's LICENSE.md) so
  // updates stay easy; their CSS-variable style objects use type assertions.
  // They import each other through the library's own alias, as the shadcn CLI writes them.
  {
    files: ['libs/ui/components/src/shadcn/**'],
    rules: {
      '@typescript-eslint/consistent-type-assertions': 'off',
      // The chart wraps Recharts, whose tooltip payloads are typed loosely upstream.
      '@typescript-eslint/no-unsafe-assignment': 'off',
      '@typescript-eslint/no-unsafe-member-access': 'off',
      '@typescript-eslint/no-unsafe-argument': 'off',
      '@typescript-eslint/restrict-template-expressions': 'off',
      '@typescript-eslint/no-unnecessary-type-assertion': 'off',
      '@nx/enforce-module-boundaries': [
        'error',
        {
          enforceBuildableLibDependency: false,
          allow: [],
          depConstraints: allowedByScope,
          banTransitiveDependencies: false,
          allowCircularSelfDependency: true,
        },
      ],
    },
  },
);
