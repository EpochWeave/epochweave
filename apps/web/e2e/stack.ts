/** The schema service, the API, the worker and the built web app on a database of their own, for the browser tests: `stack.ts <port>`. */
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { preview } from 'vite';
import { S3Store } from '@ew/platform/files';
import { createTestDatabase } from '@ew/platform/tenancy';

const port = Number(process.argv[2]);
const api = port + 1;
const health = port + 2;
const schema = port + 3;
const root = fileURLToPath(new URL('../../../', import.meta.url));

const t = await createTestDatabase();
const files = {
  endpoint: process.env['EW_TEST_S3_URL'] ?? 'http://localhost:58333',
  bucket: 'ew-test',
  region: 'auto',
  accessKeyId: 'ew_dev',
  secretAccessKey: 'ew_dev_secret',
};
// A browser asks before it sends, and only a bucket that is there answers.
await new S3Store(files).write('ready', Buffer.from('ready'), 'text/plain');

const env = {
  ...process.env,
  // As in production: only the schema service signs in as the owner of the tables.
  SCHEMA_URL: `http://localhost:${String(schema)}`,
  SCHEMA_TOKEN: randomBytes(24).toString('hex'),
  DATABASE_SYSTEM_URL: t.urls.systemUrl,
  DATABASE_APP_URL: t.urls.appUrl,
  OPENFGA_URL: process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
  OPENFGA_STORE: t.name,
  MODULE_REGISTRY: 'modules',
  SECRETS_KEYS: `k1:${randomBytes(32).toString('base64')}`,
  FX_FETCH: 'off',
  COOKIE_SECURE: 'false',
  LOG_LEVEL: 'warn',
  ACCESS_LOG: 'off',
  AUTH_RATE_LIMIT: '10000',
  COMMAND_READ_RATE_LIMIT: '1000000',
  COMMAND_WRITE_RATE_LIMIT: '1000000',
  WORKSPACE_RATE_LIMIT: '1000000',
  WEB_URL: `http://localhost:${String(port)}`,
  FILES_ENDPOINT: files.endpoint,
  FILES_BUCKET: files.bucket,
  FILES_REGION: files.region,
  FILES_ACCESS_KEY_ID: files.accessKeyId,
  FILES_SECRET_ACCESS_KEY: files.secretAccessKey,
};
const children: ChildProcess[] = [];
let stopping = false;
async function stop(code: number): Promise<void> {
  if (stopping) return;
  stopping = true;
  for (const c of children) c.kill('SIGTERM');
  const running = children
    .filter((c) => c.exitCode === null)
    .map(
      (c) =>
        new Promise<void>((r) =>
          c.once('exit', () => {
            r();
          }),
        ),
    );
  await Promise.race([Promise.all(running), sleep(10_000)]);
  await t.drop();
  process.exit(code);
}
function start(app: string, more: Record<string, string>): void {
  const child = spawn(process.execPath, ['--import', 'tsx', `apps/${app}/src/main.ts`], {
    cwd: root,
    env: { ...env, TSX_TSCONFIG_PATH: 'tsconfig.base.json', ...more },
    stdio: 'inherit',
  });
  child.once('exit', (code) => {
    if (stopping) return;
    process.stderr.write(`The ${app} stopped (${String(code)})\n`);
    void stop(1);
  });
  children.push(child);
}
async function ready(at: number): Promise<void> {
  for (let i = 0; i < 240; i += 1) {
    const r = await fetch(`http://localhost:${String(at)}/health/ready`).catch(() => undefined);
    if (r?.ok === true) return;
    await sleep(500);
  }
  throw new Error(`Nothing is ready on port ${String(at)}`);
}

const tidyUp = (): void => {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.removeAllListeners(signal);
    process.on(signal, () => void stop(0));
  }
};
tidyUp();
start('schema', { PORT: String(schema), DATABASE_OWNER_URL: t.urls.ownerUrl });
start('api', { PORT: String(api) });
await ready(api);
start('worker', { HEALTH_PORT: String(health) });
await ready(health);
await preview({
  configFile: fileURLToPath(new URL('../vite.config.ts', import.meta.url)),
  preview: { port, strictPort: true, proxy: { '/v1': `http://localhost:${String(api)}` } },
});
// The preview server ends the process itself when told to stop, before the database is dropped.
tidyUp();
