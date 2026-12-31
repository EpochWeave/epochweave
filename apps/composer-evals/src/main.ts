/**
 * Composer evals: run the AI composer over business descriptions with a real model, score
 * the designs, and compare with a baseline. See apps/composer-evals/README.md.
 *
 *   EW_EVAL_PROVIDER=anthropic EW_EVAL_MODEL=... EW_EVAL_API_KEY=... pnpm nx run composer-evals:eval -- --limit 10
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { assistantCommands, composerCommands, PROMPT_VERSION } from '@ew/composer/interview';
import { SecretBox } from '@ew/platform/secrets';
import { createTestDatabase } from '@ew/platform/tenancy';
import { createPlatform } from '@ew/runtime/server';
import { everyday, type EverydayResult } from './application/everyday';
import { runAll, type EvalModel } from './application/harness';
import { evalSetSchema } from './domain/cases';
import { markdownReport } from './domain/report';
import { compare, summarize, type CaseResult } from './domain/score';

const here = fileURLToPath(new URL('.', import.meta.url));
const DEFAULT_CASES = resolve(here, '../cases/business-descriptions.json');
const BASE_URLS = { anthropic: 'https://api.anthropic.com', openai: 'https://api.openai.com/v1' } as const;

function modelFromEnv(env: NodeJS.ProcessEnv): EvalModel {
  const provider = env['EW_EVAL_PROVIDER'];
  if (provider !== 'anthropic' && provider !== 'openai') throw new Error('Set EW_EVAL_PROVIDER to anthropic or openai');
  const model = env['EW_EVAL_MODEL'];
  const apiKey = env['EW_EVAL_API_KEY']?.trim();
  if (!model) throw new Error('Set EW_EVAL_MODEL to the model to evaluate');
  if (!apiKey) throw new Error('Set EW_EVAL_API_KEY (never pass keys on the command line)');
  const limit = env['EW_EVAL_TOKEN_LIMIT'];
  return {
    provider,
    model,
    apiKey,
    baseUrl: env['EW_EVAL_BASE_URL'] || BASE_URLS[provider],
    ...(limit ? { monthlyTokenLimit: Number(limit) } : {}),
  };
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      cases: { type: 'string', default: DEFAULT_CASES },
      only: { type: 'string' },
      'failed-in': { type: 'string' },
      limit: { type: 'string' },
      concurrency: { type: 'string', default: '4' },
      out: { type: 'string' },
      baseline: { type: 'string' },
      'fail-on-regression': { type: 'boolean', default: false },
      'no-build': { type: 'boolean', default: false },
      'allow-private-networks': { type: 'boolean', default: false },
    },
  });
  const model = modelFromEnv(process.env);
  const set = evalSetSchema.parse(JSON.parse(readFileSync(values.cases, 'utf8')));
  const only = values.only?.split(',').map((s) => s.trim());
  let cases = only ? set.cases.filter((c) => only.includes(c.id)) : set.cases;
  if (values['failed-in'] !== undefined) {
    // Only the cases an earlier run did not build: the cheap way to check fixes.
    const earlier = JSON.parse(readFileSync(values['failed-in'], 'utf8')) as { results: { id: string; built: boolean }[] };
    const failed = new Set(earlier.results.filter((r) => !r.built).map((r) => r.id));
    cases = cases.filter((c) => failed.has(c.id));
  }
  if (values.limit !== undefined) cases = cases.slice(0, Number(values.limit));
  const startedAt = new Date().toISOString();
  const out = resolve(values.out ?? join('dist', 'composer-evals', startedAt.replace(/[:.]/g, '-')));
  mkdirSync(out, { recursive: true });

  // A database of its own: a throwaway test database, or the one named in the environment.
  const own = process.env['DATABASE_OWNER_URL'];
  const app = process.env['DATABASE_APP_URL'];
  const test = own && app ? undefined : await createTestDatabase();
  const urls = test
    ? { schema: { ownerUrl: test.urls.ownerUrl }, systemUrl: test.urls.systemUrl, appUrl: test.urls.appUrl }
    : { schema: { ownerUrl: own ?? '' }, systemUrl: process.env['DATABASE_SYSTEM_URL'] ?? own ?? '', appUrl: app ?? '' };
  const platform = await createPlatform({
    ...urls,
    registryDir: resolve(here, '../../../modules'),
    // Keys exist only for this run.
    secrets: new SecretBox({ eval: randomBytes(32).toString('base64') }, 'eval'),
    commands: (services) => [...composerCommands(services), ...assistantCommands({ ...services, threads: services.assistantThreads })],
    onAiRefused: (purpose, reasons) => {
      process.stdout.write(`    asked again (${purpose}): ${reasons.join('; ')}\n`);
    },
    openFga: {
      apiUrl: process.env['OPENFGA_URL'] ?? process.env['EW_TEST_OPENFGA_URL'] ?? 'http://localhost:58080',
      storeName: `ew-evals-${randomBytes(6).toString('hex')}`,
    },
    ...(values['allow-private-networks'] ? { allowPrivateNetworks: true } : {}),
  });

  let results: CaseResult[];
  let others: EverydayResult[];
  try {
    process.stdout.write(`Running ${String(cases.length)} cases with ${model.provider}/${model.model}\n`);
    results = await runAll(platform, cases, {
      model,
      build: !values['no-build'],
      concurrency: Number(values.concurrency),
      onResult: (r, done) => {
        const mark = r.built ? 'built' : r.error ? `stopped at ${r.error.stage}: ${r.error.message}` : 'not built';
        process.stdout.write(`[${String(done)}/${String(cases.length)}] ${r.id}: ${mark}\n`);
        for (const f of r.scenarios.failures ?? [])
          process.stdout.write(
            `    ${f.origin === 'generated' ? 'generated' : 'model'} test "${f.name}", step ${String(f.step + 1)}: ${f.message}\n`,
          );
        for (const x of r.remarks ?? []) process.stdout.write(`    not shown: ${x}\n`);
      },
    });
    others = await everyday(platform, model).catch((e: unknown) => [
      { what: 'The assistant and AI steps', ok: false, got: e instanceof Error ? e.message : String(e) },
    ]);
    for (const o of others) process.stdout.write(`${o.ok ? 'right' : 'WRONG'}: ${o.what}: ${o.got}\n`);
  } finally {
    await platform.close();
    await test?.drop();
  }

  const summary = summarize(results);
  const baseline = values.baseline ? (JSON.parse(readFileSync(values.baseline, 'utf8')) as { results: CaseResult[] }) : undefined;
  const comparison = baseline ? compare(baseline.results, results) : undefined;
  const info = {
    startedAt,
    promptVersion: PROMPT_VERSION,
    model: `${model.provider}/${model.model}`,
    caseSet: values.cases.split('/').pop() ?? '',
  };
  writeFileSync(
    join(out, 'results.json'),
    `${JSON.stringify({ info, summary, ...(comparison ? { comparison } : {}), everyday: others, results }, null, 1)}\n`,
  );
  const report = markdownReport(info, summary, results, others, comparison);
  writeFileSync(join(out, 'report.md'), report);
  process.stdout.write(`\n${report}\nWritten to ${out}\n`);
  // No case got an answer from the model: the setup (key, model, URL) is wrong, not the designs.
  if (results.length > 0 && results.every((r) => r.reached === undefined)) {
    const reasons = [...new Set(results.map((r) => r.error?.message ?? 'unknown'))].join('; ');
    process.stderr.write(`No case got past the first model call (${reasons}). Check the key, model and base URL.\n`);
    return 3;
  }
  return values['fail-on-regression'] && comparison && comparison.regressions.length > 0 ? 1 : 0;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (e: unknown) => {
    process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 2;
  },
);
