import type { Engine } from '@ew/kernel';
import { AiGateway } from '@ew/platform/ai-gateway';
import { mcpTools } from '@ew/platform/api-gen';
import type { ChangePipeline } from '@ew/platform/change-pipeline';
import type { CommandBus, CommandRegistry } from '@ew/platform/commands';
import type { ExchangeRates } from '@ew/platform/data';
import type { TenantDatabase, WorkspaceSettingsStore } from '@ew/platform/tenancy';
import { settingReader, ScenarioRunner } from '@ew/runtime/flows';
import { validateModule } from '@ew/runtime/module-host';
import { scenarioSchema, type Actor } from '@ew/shared/contracts';
import { DomainError, uuidv7, type Clock } from '@ew/shared/utils';
import { z } from 'zod';
import { AssistantThreads } from '../workspace/assistant-threads';
import type { ModuleSources } from './module-sources';
import type { PlatformServices } from './types';

/** An AI step's text (ADR 0038): the workspace's model, as the run's person, counted like any AI call. */
export async function writeText(
  ai: AiGateway,
  tenantId: string,
  actor: Actor,
  request: { instructions: string; input: unknown; maxWords: number },
): Promise<string> {
  const answer = await ai.generate(tenantId, actor, {
    purpose: 'workflow.aiAgent',
    system:
      'You write short texts for business workflows, such as summaries and messages. Follow the instructions, use only the data given, never invent figures, and answer in plain text without markdown headings. ' +
      `Keep it under about ${String(request.maxWords)} words.`,
    messages: [
      {
        role: 'user',
        content: `Instructions:\n${request.instructions}\n\nData:\n${JSON.stringify(request.input ?? null).slice(0, 60_000)}`,
      },
    ],
    schema: z.object({ text: z.string().max(20_000) }),
    schemaName: 'workflow_text',
    maxTokens: Math.min(4000, request.maxWords * 3 + 200),
  });
  return answer.value.text;
}

interface ServicesDeps {
  readonly db: TenantDatabase;
  readonly clock: Clock;
  readonly engine: Engine;
  readonly pipeline: ChangePipeline;
  readonly ai: AiGateway;
  readonly source: ModuleSources['source'];
  readonly settings: WorkspaceSettingsStore;
  readonly rates: ExchangeRates;
  readonly execute: CommandBus['execute'];
  /** The command registry, which is made after these services. */
  readonly late: { readonly registry?: CommandRegistry };
}

/** What commands outside the platform (the composer's) build on. */
export function platformServices({
  db,
  clock,
  engine,
  pipeline,
  ai,
  source,
  settings,
  rates,
  execute,
  late,
}: ServicesDeps): PlatformServices {
  /** Commands marked for the assistant (`ai: true`), with their input schemas (built once, on first use). */
  let catalog: ReturnType<PlatformServices['commands']['catalog']> | undefined;
  return {
    pipeline,
    ai,
    commands: {
      catalog: () => {
        if (!late.registry) return [];
        if (!catalog) {
          const offered = late.registry.list().filter((c) => c.surfaces.ai);
          const tools = mcpTools(late.registry);
          catalog = offered.flatMap((c, i) =>
            c.ai
              ? [
                  {
                    name: c.name,
                    title: c.title,
                    description: c.description,
                    input: tools[i]?.inputSchema ?? {},
                    readOnly: c.readOnly,
                    destructive: c.destructive === true,
                  },
                ]
              : [],
          );
        }
        return catalog;
      },
      // Reads only, whoever asks: nothing that changes data runs through here.
      run: async (ctx, name, input) => {
        if (late.registry?.get(name)?.readOnly !== true) throw new DomainError('FORBIDDEN', `${name} is not a read-only command`);
        return execute(ctx, name, input);
      },
      check: (name, input) => {
        const c = late.registry?.get(name);
        if (!c) return `there is no command ${name}`;
        const r = c.input.safeParse(input);
        return r.success
          ? undefined
          : r.error.issues
              .slice(0, 5)
              .map((x) => `${x.path.join('.') || '(input)'}: ${x.message}`)
              .join('; ');
      },
      preview: async (ctx, name, input) => {
        const c = late.registry?.get(name);
        if (!c) throw new DomainError('NOT_FOUND', `There is no command ${name}`);
        const own = c.preview ? await c.preview(ctx, c.input.parse(input) as never) : {};
        return { title: own.title ?? c.title, destructive: own.destructive === true || c.destructive === true };
      },
      // A change the person confirmed: only commands marked for the assistant, run as that person.
      act: async (ctx, name, input) => {
        const c = late.registry?.get(name);
        if (!c?.ai || c.readOnly) throw new DomainError('FORBIDDEN', `The assistant may not run ${name}`);
        return execute(ctx, name, input);
      },
    },
    newId: () => uuidv7(),
    assistantThreads: new AssistantThreads(db),
    now: () => clock.now(),
    modules: {
      available: () => source.available(),
      load: async (key, version) => {
        const pkg = await source.load(key, version);
        return validateModule({ manifest: pkg.manifest, layer: pkg.layer, hasServer: false });
      },
    },
    scenarios: async (tenantId, changeSet, scenarios) => {
      const preview = await pipeline.preview(tenantId, changeSet);
      if (!preview.components || !(preview.report as { ok: boolean }).ok) return { report: preview.report, results: [] };
      const ws = await settings.get(tenantId);
      const known = await rates.snapshot(tenantId);
      const runner = new ScenarioRunner(preview.components, engine, clock, ws.timeZone, {
        setting: settingReader(preview.components, ws),
        baseCurrency: ws.locale.baseCurrency,
        rate: (from, to, day) => known(from, to, day),
      });
      return { report: preview.report, results: await runner.run(scenarios.map((x) => scenarioSchema.parse(x))) };
    },
  };
}
