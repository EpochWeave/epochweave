/**
 * The fixed tables' TypeScript types, generated from the migrations (ADR 0035).
 *
 *   pnpm db:types            write libs/platform/tenancy/src/infrastructure/db-types.ts
 *   pnpm db:types --verify   fail if the committed file differs (CI)
 *
 * Migrates a scratch database with every platform migration, reads the `ew` schema with
 * kysely-codegen, and drops the database. Workspace schemas (customer tables) are never typed.
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createTestDatabase } from '@ew/platform/tenancy';
import { ALL_MIGRATIONS } from '@ew/runtime/server';

const OUT = fileURLToPath(new URL('../../libs/platform/tenancy/src/infrastructure/db-types.ts', import.meta.url));
const verify = process.argv.includes('--verify');

const t = await createTestDatabase();
try {
  await t.schemas.migrate(ALL_MIGRATIONS);
  const url = (t.owner.options as { connectionString: string }).connectionString;
  execFileSync(
    'pnpm',
    [
      'exec',
      'kysely-codegen',
      '--dialect=postgres',
      `--url=${url}`,
      '--include-pattern=ew.*',
      '--date-parser=string',
      '--numeric-parser=string',
      `--out-file=${OUT}`,
      '--log-level=warn',
      ...(verify ? ['--verify'] : []),
    ],
    { stdio: 'inherit' },
  );
} finally {
  await t.drop();
}
