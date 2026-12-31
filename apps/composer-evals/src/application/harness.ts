import { randomBytes } from 'node:crypto';
import { blueprintSchema, type Blueprint } from '@ew/composer/blueprint';
import type { Interview } from '@ew/composer/interview';
import type { CommandContext } from '@ew/platform/commands';
import type { Platform } from '@ew/runtime/server';
import type { ScenarioResult } from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import type { EvalCase } from '../domain/cases';
import { scoreDesign, type CaseResult, type DesignScore, type Stage } from '../domain/score';

/** The model to evaluate, set up in each eval workspace the way people set it up in Settings > AI. */
export interface EvalModel {
  readonly provider: 'anthropic' | 'openai';
  readonly model: string;
  readonly baseUrl: string;
  /** Read from the environment by the caller; stored only in the eval workspace's sealed connection. */
  readonly apiKey: string;
  readonly monthlyTokenLimit?: number;
}

export interface HarnessOptions {
  /** Without a model, the platform's direct model answers (tests use a scripted one). */
  readonly model?: EvalModel;
  /** Builds the design when the preview passes, like a person pressing "Build it". */
  readonly build?: boolean;
}

const CONNECTION = 'evalModel';

/** One case, start to finish: a new workspace, the interview, a draft, a preview, then the build. */
export async function runCase(p: Platform, c: EvalCase, opts: HarnessOptions = {}): Promise<CaseResult> {
  const started = Date.now();
  const ctx = await evalWorkspace(p, c.id);
  // The descriptions are of businesses in Kenya.
  await p.bus.execute(ctx, 'workspace.update', { locale: { baseCurrency: 'KES', timeZone: 'Africa/Nairobi' } });
  if (opts.model) await setUpModel(p, ctx, opts.model);
  const run = (name: string, input: unknown): Promise<unknown> => p.bus.execute(ctx, name, input);

  let reached: Stage | undefined;
  let questions = 0;
  let design: DesignScore | undefined;
  let drafted: Blueprint | undefined;
  let asked: CaseResult['asked'];
  let problems: readonly string[] = [];
  let remarks: readonly string[] = [];
  let results: readonly ScenarioResult[] = [];
  let previewPassed = false;
  let built = false;
  let error: CaseResult['error'];
  let stage: Stage = 'interview';
  try {
    const interview = (await run('composer.interview', { description: c.description })) as Interview;
    questions = interview.questions.length;
    reached = 'interview';
    // A person who accepts every suggested answer.
    const answers = interview.questions
      .slice(0, 10)
      .map((q) => ({ question: q.question, answer: q.suggestedAnswer || 'Do what is usual.' }));

    asked = answers;

    stage = 'draft';
    const draft = (await run('composer.draft', { description: c.description, answers })) as { blueprint: Blueprint };
    const blueprint = blueprintSchema.parse(draft.blueprint);
    drafted = blueprint;
    design = scoreDesign(c, blueprint);
    reached = 'draft';

    stage = 'preview';
    const preview = (await run('composer.preview', { blueprint })) as {
      problems: string[];
      remarks: string[];
      results: ScenarioResult[];
      passed: boolean;
      metadataVersion: number;
    };
    problems = preview.problems;
    remarks = preview.remarks;
    results = preview.results;
    previewPassed = preview.passed;
    reached = 'preview';

    if (previewPassed && opts.build !== false) {
      stage = 'build';
      await run('composer.apply', { blueprint, expectedVersion: preview.metadataVersion });
      built = true;
      reached = 'build';
    }
  } catch (e) {
    error = { stage, ...describe(e) };
  }
  const failed = results.filter((r) => !r.ok);
  return {
    id: c.id,
    industry: c.industry,
    lang: c.lang,
    reached,
    ...(error ? { error } : {}),
    questions,
    ...(asked ? { asked } : {}),
    ...(design ? { design } : {}),
    ...(drafted ? { blueprint: drafted } : {}),
    problems,
    remarks,
    scenarios: {
      passed: results.length - failed.length,
      failed: failed.length,
      failedNames: failed.map((r) => r.name),
      failures: failed.map((r) => {
        const step = r.steps.find((x) => !x.ok);
        return { name: r.name, origin: r.origin, step: step?.index ?? -1, message: step?.message ?? 'failed' };
      }),
    },
    previewPassed,
    built,
    tokens: await usage(p, ctx),
    ms: Date.now() - started,
  };
}

/** Run cases a few at a time; results come back in the order of the cases. */
export async function runAll(
  p: Platform,
  cases: readonly EvalCase[],
  opts: HarnessOptions & { concurrency?: number; onResult?: (r: CaseResult, done: number) => void } = {},
): Promise<CaseResult[]> {
  const out: CaseResult[] = new Array<CaseResult>(cases.length);
  let next = 0;
  let done = 0;
  const worker = async (): Promise<void> => {
    while (next < cases.length) {
      const i = next++;
      const c = cases[i];
      if (c === undefined) continue;
      const r = await runCase(p, c, opts);
      out[i] = r;
      done += 1;
      opts.onResult?.(r, done);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 4, cases.length)) }, worker));
  return out;
}

export async function evalWorkspace(p: Platform, id: string): Promise<CommandContext> {
  const r = await p.identity.signUp({
    email: `eval-${id}-${randomBytes(4).toString('hex')}@evals.invalid`,
    password: randomBytes(24).toString('base64url'),
    displayName: 'Eval runner',
    workspaceName: `Eval ${id}`,
  });
  await settled(p);
  const actor = { type: 'user' as const, id: r.session.user.id };
  return { tenantId: r.tenantId, actor, access: p.access.for(r.tenantId, actor) };
}

/** The new owner's grants must reach the relationship store before the first command. */
async function settled(p: Platform): Promise<void> {
  const r = await p.access.settle(15_000);
  if (r.pending !== 0)
    throw new Error(
      `Access changes did not reach the relationship store (${String(r.pending)} pending${r.error !== undefined ? `: ${r.error}` : ''})`,
    );
}

export async function setUpModel(p: Platform, ctx: CommandContext, m: EvalModel): Promise<void> {
  const anthropic = m.provider === 'anthropic';
  await p.bus.execute(ctx, 'connections.define', {
    connection: {
      key: CONNECTION,
      kind: 'http',
      name: 'Model under evaluation',
      config: { baseUrl: m.baseUrl, auth: anthropic ? { scheme: 'header', header: 'x-api-key' } : { scheme: 'bearer' }, timeoutMs: 30_000 },
      secrets: anthropic ? { value: m.apiKey } : { token: m.apiKey },
    },
  });
  await p.bus.execute(ctx, 'ai.configure', {
    settings: {
      provider: m.provider,
      model: m.model,
      connection: CONNECTION,
      ...(m.monthlyTokenLimit !== undefined ? { monthlyTokenLimit: m.monthlyTokenLimit } : {}),
    },
  });
}

async function usage(p: Platform, ctx: CommandContext): Promise<CaseResult['tokens']> {
  try {
    const r = (await p.bus.execute(ctx, 'ai.settings', {})) as { usage: { inputTokens: number; outputTokens: number; calls: number } };
    return { input: r.usage.inputTokens, output: r.usage.outputTokens, calls: r.usage.calls };
  } catch {
    return { input: 0, output: 0, calls: 0 };
  }
}

function describe(e: unknown): { code: string; message: string } {
  if (e instanceof DomainError) return { code: e.code, message: e.message };
  return { code: 'ERROR', message: e instanceof Error ? e.message : String(e) };
}
