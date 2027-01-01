import { z } from 'zod';
import {
  blueprintChangesSchema,
  blueprintRecordsSchema,
  blueprintSchema,
  changeBlueprint,
  compileBlueprint,
  type Blueprint,
  type Decision,
} from '@ew/composer/blueprint';
import { REUSE_AT, suggestMatches, type MatchSuggestion } from '@ew/composer/matching';
import { compileScenarios, generatedScenarios, misplaced, stale, unmet, unproven, wordy } from '@ew/composer/scenario-gen';
import type { AiGateway, ChatMessage } from '@ew/platform/ai-gateway';
import { defineCommand, type AnyCommand, type CommandContext, type MetadataPipeline } from '@ew/platform/commands';
import { compareVersions, type LayerEntry, type ModuleManifest, type ScenarioInput, type ScenarioResult } from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import { existingObjects } from '../domain/existing';
import {
  blueprintPrompt,
  designGuide,
  interviewPrompt,
  interviewSchema,
  PROMPT_VERSION,
  RECORDS_FIRST,
  restRequest,
  repairRequest,
  revisePrompt,
  type WorkspaceFacts,
} from '../domain/prompts';

/** As many findings as help the model; the rest usually follow from them. */
const MOST_FOUND = 20;
/** Corrections are paid for. A second one only when something still does not work. */
const MOST_CORRECTIONS = 2;
/** Room to think a whole system through. Only what is used is paid for. */
const MOST_WRITTEN = 64_000;

const reportSchema = z.object({ ok: z.boolean(), issues: z.array(z.object({ severity: z.string(), message: z.string() })) });
const settingsSchema = z.object({ locale: z.object({ baseCurrency: z.string() }) });
const rolesSchema = z.array(z.object({ key: z.string(), label: z.string() }));

/** What the composer builds on (the platform's services; see @ew/runtime/server). */
export interface ComposerServices {
  readonly pipeline: MetadataPipeline;
  readonly ai: Pick<AiGateway, 'generate'>;
  /** Runs a reading command as the person. */
  readonly commands: { run(ctx: CommandContext, name: string, input: unknown): Promise<unknown> };
  readonly scenarios: (
    tenantId: string,
    changeSet: unknown,
    scenarios: readonly ScenarioInput[],
  ) => Promise<{ report: unknown; results: ScenarioResult[] }>;
  /** Modules on offer; without it the composer proposes none. */
  readonly modules?: {
    available(): Promise<readonly ModuleManifest[]>;
    load(key: string, version: string): Promise<{ readonly manifest: ModuleManifest; readonly layer: readonly LayerEntry[] }>;
  };
}

/** Modules a blueprint fits, found by matching its objects against each module's (no AI). */
export interface ModuleSuggestion {
  readonly key: string;
  readonly name: string;
  readonly version: string;
  readonly summary?: string;
  /** Blueprint objects this module's objects stand for: the blueprint's name, the module's object. */
  readonly covers: readonly { readonly name: string; readonly object: string; readonly label: string }[];
  /** Modules it needs that are not installed yet; they are added with it. */
  readonly requires: readonly string[];
}

const decisionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create') }),
  z.object({ action: z.literal('reuse'), object: z.string().regex(/^[a-z][a-z0-9]{0,19}\.[a-z][a-zA-Z0-9]{0,39}$/) }),
]);
const decisionsSchema = z.record(z.string().max(80), decisionSchema).optional();
const description = z.string().trim().min(10, 'Describe the system in a sentence or more').max(6000);
/** Modules to install in the same change set, by key; the ones they need come with them. */
const modulesSchema = z
  .array(z.string().regex(/^[a-z][a-z0-9-]{1,39}$/))
  .max(20)
  .default([]);

interface Preview {
  readonly title: string;
  readonly changeSet: { title: string; description: string; source: 'ai'; ops: unknown[] };
  readonly problems: readonly string[];
  readonly matches: readonly MatchSuggestion[];
  readonly decisions: Readonly<Record<string, Decision>>;
  readonly report: unknown;
  readonly results: readonly ScenarioResult[];
  /** What it says it does and no example shows. It can be built all the same. */
  readonly remarks: readonly string[];
  /** What people should settle in the workspace itself, not in the blueprint. */
  readonly notices: readonly string[];
  /** No problems, the pipeline accepts the change set, and every scenario passed. */
  readonly passed: boolean;
  readonly metadataVersion: number;
}

/**
 * The AI composer as commands (ADR 0016): interview, draft and revise a blueprint (AI), then
 * preview and apply it (plain code, the change pipeline and scenario tests). Every step is a
 * command, so people, agents and MCP clients can use or replace any of them.
 */
export function composerCommands(services: ComposerServices): AnyCommand[] {
  const existing = async (tenantId: string) => {
    const r = await services.pipeline.resolved(tenantId);
    return {
      version: r.version,
      objects: existingObjects(r.components),
      installed: installedModules(r.components),
      ids: new Set(r.components.map((c) => c.id)),
    };
  };
  const roles = async (ctx: CommandContext) => rolesSchema.parse(await services.commands.run(ctx, 'roles.list', {}));
  /** The newest version of each module on offer. */
  const newest = async (): Promise<Map<string, ModuleManifest>> => {
    const out = new Map<string, ModuleManifest>();
    for (const m of (await services.modules?.available()) ?? []) {
      const had = out.get(m.key);
      if (!had || compareVersions(m.version, had.version) > 0) out.set(m.key, m);
    }
    return out;
  };
  /**
   * The modules to install for the ones asked, with every module they need that the workspace lacks,
   * needed ones first; and the objects they add, as the composer compares and extends them.
   */
  const withModules = async (keys: readonly string[], installed: ReadonlySet<string>) => {
    if (keys.length === 0) return { install: [] as { key: string; version: string }[], objects: [] as ReturnType<typeof existingObjects> };
    const modules = services.modules;
    if (!modules) throw new DomainError('NOT_CONFIGURED', 'This platform offers no modules to install');
    const offer = await newest();
    const order: ModuleManifest[] = [];
    const visit = (key: string, trail: readonly string[]): void => {
      if (installed.has(key) || order.some((m) => m.key === key)) return;
      const m = offer.get(key);
      if (!m)
        throw new DomainError('NOT_FOUND', `No module ${key} is on offer${trail.length > 0 ? ` (needed by ${trail.join(', ')})` : ''}`);
      for (const dep of Object.keys(m.requires)) visit(dep, [...trail, m.name]);
      order.push(m);
    };
    for (const k of keys) visit(k, []);
    const layers = await Promise.all(order.map((m) => modules.load(m.key, m.version)));
    return {
      install: order.map((m) => ({ key: m.key, version: m.version })),
      objects: existingObjects(layers.flatMap((l) => l.layer.filter((e) => e.op === 'define'))),
    };
  };
  const preview = async (
    ctx: CommandContext,
    bp: Blueprint,
    given: Readonly<Record<string, Decision>> | undefined,
    moduleKeys: readonly string[] = [],
  ): Promise<Preview> => {
    const ws = await existing(ctx.tenantId);
    const { version } = ws;
    const added = await withModules(moduleKeys, ws.installed);
    // The blueprint builds on the workspace as it will be with those modules installed.
    const objects = [...ws.objects, ...added.objects];
    const installOps = added.install.map((m) => ({ op: 'installModule' as const, module: m.key, version: m.version }));
    const matches = suggestMatches(bp, objects);
    // Without decisions, the suggestions decide; people see them and can change them.
    const decisions = given ?? Object.fromEntries(matches.map((m) => [m.name, m.suggestion]));
    const compiled = compileBlueprint(bp, objects, decisions, { roles: await roles(ctx), taken: ws.ids });
    const fromBlueprint = compileScenarios(bp, compiled);
    const problems = [...compiled.problems, ...fromBlueprint.problems];
    const known = objects.flatMap((o) => [
      o.labelSingular,
      o.labelPlural,
      ...o.fields.flatMap((f) => [f.label, `${o.labelSingular}.${f.label}`]),
    ]);
    const remarks = [...misplaced(bp), ...stale(bp), ...wordy(bp), ...unmet(bp, known), ...unproven(bp)];
    const changeSet = { title: compiled.title, description: bp.summary, source: 'ai' as const, ops: [...installOps, ...compiled.ops] };
    if (changeSet.ops.length === 0)
      return {
        title: compiled.title,
        changeSet,
        problems: [...problems, 'The blueprint adds nothing to the workspace'],
        matches,
        decisions,
        report: null,
        results: [],
        remarks,
        notices: [],
        passed: false,
        metadataVersion: version,
      };
    const run = await services.scenarios(ctx.tenantId, changeSet, [...fromBlueprint.scenarios, ...generatedScenarios(compiled)]);
    const report = reportSchema.safeParse(run.report);
    const refused = report.success ? report.data.issues.filter((i) => i.severity === 'error').map((i) => i.message) : [];
    problems.push(...refused);
    const ok = report.success && report.data.ok;
    return {
      title: compiled.title,
      changeSet,
      problems,
      matches,
      decisions,
      report: run.report,
      results: run.results,
      remarks,
      notices: currencyNotice(bp, (await facts(ctx)).currency),
      passed: problems.length === 0 && ok && run.results.every((r) => r.ok),
      metadataVersion: version,
    };
  };

  const facts = async (ctx: CommandContext): Promise<WorkspaceFacts> => {
    const { locale } = settingsSchema.parse(await services.commands.run(ctx, 'workspace.settings', {}));
    return { roles: (await roles(ctx)).map((r) => r.label), currency: locale.baseCurrency };
  };

  /** What stands in the way of building it, as the checks and tests say it. */
  const shortcomings = (p: Preview): string[] => {
    const failed = p.results.flatMap((r) => {
      const step = r.steps.find((x) => !x.ok);
      return step ? [`The example "${r.name}" fails at step ${String(step.index + 1)}: ${step.message}`] : [];
    });
    return [...p.problems, ...failed];
  };

  /**
   * A blueprint checked, tested and corrected: what does not work, or is promised and not shown, goes back to
   * the model, which answers with only what it changes. The best so far is kept.
   */
  const corrected = async (ctx: CommandContext, first: Blueprint, system: string, asked: string, purpose: string): Promise<Blueprint> => {
    const look = async (bp: Blueprint): Promise<{ bp: Blueprint; broken: string[]; remarks: readonly string[] }> => {
      const p = await preview(ctx, bp, undefined);
      return { bp, broken: shortcomings(p), remarks: p.remarks };
    };
    ctx.progress?.({ doing: 'Trying it on examples' });
    let best = await look(first);
    for (let n = 0; n < MOST_CORRECTIONS; n++) {
      const found = [...best.broken, ...best.remarks];
      if (found.length === 0 || (n > 0 && best.broken.length === 0)) break;
      ctx.progress?.({ doing: 'Correcting what did not work' });
      const { value } = await services.ai.generate(ctx.tenantId, ctx.actor, {
        purpose: `${purpose}@${PROMPT_VERSION}`,
        system,
        messages: [
          { role: 'user', content: asked },
          { role: 'assistant', content: JSON.stringify(best.bp) },
          { role: 'user', content: repairRequest(found.slice(0, MOST_FOUND)) },
        ],
        schema: blueprintChangesSchema,
        schemaName: 'changes',
        maxTokens: MOST_WRITTEN,
      });
      const changed = changeBlueprint(best.bp, value);
      if (!changed) break;
      const next = await look(changed);
      const better =
        next.broken.length < best.broken.length || (next.broken.length === best.broken.length && next.remarks.length < best.remarks.length);
      if (!better) break;
      best = next;
    }
    return best.bp;
  };

  return [
    defineCommand({
      name: 'composer.guide',
      title: 'How to write a blueprint',
      description:
        'Read this before writing a blueprint for composer.preview: what can be built and how to describe it, how to prove it with examples, and the objects, roles and currency this workspace has.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      surfaces: { ui: 'Settings > Builder > Build with AI', ai: true },
      input: z.object({}),
      handler: async (ctx) => ({ guide: designGuide((await existing(ctx.tenantId)).objects, await facts(ctx)) }),
    }),
    defineCommand({
      name: 'composer.interview',
      title: 'Ask about a system',
      description:
        'Read a description of a business system and ask the few questions that would change its design, each with a suggested answer.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Settings > Builder > Build with AI', ai: true },
      input: z.object({ description }),
      handler: async (ctx, i) => {
        const r = await services.ai.generate(ctx.tenantId, ctx.actor, {
          purpose: `composer.interview@${PROMPT_VERSION}`,
          system: interviewPrompt(),
          messages: [{ role: 'user', content: i.description }],
          schema: interviewSchema,
          schemaName: 'interview',
          maxTokens: 8000,
        });
        return r.value;
      },
    }),
    defineCommand({
      name: 'composer.draft',
      title: 'Draft a blueprint',
      description:
        'Write the blueprint of a system (objects, fields, calculations, status flows, documents, reports, workflows, scenarios) from its description and the answers to the questions. What does not pass the checks and tests is corrected before it is given.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Settings > Builder > Build with AI', ai: true },
      input: z.object({
        description,
        answers: z
          .array(z.object({ question: z.string().max(300), answer: z.string().max(1000) }))
          .max(10)
          .default([]),
      }),
      handler: async (ctx, i) => {
        const { objects } = await existing(ctx.tenantId);
        const qa = i.answers.map((a) => `Q: ${a.question}\nA: ${a.answer}`).join('\n\n');
        const system = blueprintPrompt(objects, await facts(ctx));
        const asked = `${i.description}${qa ? `\n\n${qa}` : ''}`;
        const write = async <T>(schemaName: string, schema: z.ZodType<T>, messages: readonly ChatMessage[]): Promise<T> =>
          (
            await services.ai.generate(ctx.tenantId, ctx.actor, {
              purpose: `composer.draft@${PROMPT_VERSION}`,
              system,
              messages,
              schema,
              schemaName,
              maxTokens: MOST_WRITTEN,
            })
          ).value;
        // Records and rules first, checked before anything is built on them; then what is printed, followed and proven.
        ctx.progress?.({ doing: 'Working out the records and rules' });
        const ask: ChatMessage = { role: 'user', content: asked };
        const records = await write('records', blueprintRecordsSchema, [{ ...ask, content: `${asked}\n\n${RECORDS_FIRST}` }]);
        const found = records.objects.length === 0 ? [] : shortcomings(await preview(ctx, { ...records, scenarios: [] }, undefined));
        ctx.progress?.({ doing: 'Writing the papers, reports and examples' });
        const rest = await write('changes', blueprintChangesSchema, [
          ask,
          { role: 'assistant', content: JSON.stringify(records) },
          { role: 'user', content: restRequest(found.slice(0, MOST_FOUND)) },
        ]);
        const whole = changeBlueprint({ ...records, scenarios: [] }, rest);
        if (!whole)
          throw new DomainError('UPSTREAM_FAILED', 'The model described nothing to build. Say more about what the system should do.');
        const bp = await corrected(ctx, whole, system, asked, 'composer.draft');
        return { blueprint: bp, matches: suggestMatches(bp, objects) };
      },
    }),
    defineCommand({
      name: 'composer.revise',
      title: 'Revise a blueprint',
      description: 'Change a blueprint as asked ("add a deposit field", "leases can also be cancelled"), keeping the rest as it is.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Settings > Builder > Build with AI > Ask for changes', ai: true },
      input: z.object({ blueprint: blueprintSchema, request: z.string().trim().min(2).max(2000) }),
      handler: async (ctx, i) => {
        const { objects } = await existing(ctx.tenantId);
        ctx.progress?.({ doing: 'Making the change' });
        const system = revisePrompt(objects, await facts(ctx));
        const asked = `The blueprint:\n${JSON.stringify(i.blueprint)}\n\nThe change asked for:\n${i.request}`;
        const { value } = await services.ai.generate(ctx.tenantId, ctx.actor, {
          purpose: `composer.revise@${PROMPT_VERSION}`,
          system,
          messages: [{ role: 'user', content: asked }],
          schema: blueprintChangesSchema,
          schemaName: 'changes',
          maxTokens: MOST_WRITTEN,
        });
        const changed = changeBlueprint(i.blueprint, value);
        if (!changed) throw new DomainError('UPSTREAM_FAILED', 'That change would leave no system to build; say it another way');
        const bp = await corrected(ctx, changed, system, asked, 'composer.revise');
        return { blueprint: bp, matches: suggestMatches(bp, objects) };
      },
    }),
    defineCommand({
      name: 'composer.suggestModules',
      title: 'Modules that fit a blueprint',
      description:
        "Compare a blueprint with the modules on offer and list those whose records stand for some of the blueprint's objects, with the modules each needs. No AI: the composer's matcher. Pass the chosen ones to composer.preview and composer.apply as modules.",
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      surfaces: { ui: 'Onboarding > Describe it > Suggested setup', ai: true },
      input: z.object({ blueprint: blueprintSchema }),
      handler: async (ctx, i) => {
        const modules = services.modules;
        if (!modules) return { modules: [] };
        const ws = await existing(ctx.tenantId);
        const out: ModuleSuggestion[] = [];
        for (const m of (await newest()).values()) {
          if (ws.installed.has(m.key) || m.tier === 'system') continue;
          const { layer } = await modules.load(m.key, m.version);
          const theirs = existingObjects(layer.filter((e) => e.op === 'define'));
          const covers = suggestMatches(i.blueprint, theirs).flatMap((s) => {
            if (s.suggestion.action !== 'reuse' || (s.candidates[0]?.score ?? 0) < REUSE_AT) return [];
            const object = s.suggestion.object;
            const label = theirs.find((o) => o.key === object)?.labelSingular ?? object;
            return [{ name: s.name, object, label }];
          });
          if (covers.length === 0) continue;
          out.push({
            key: m.key,
            name: m.name,
            version: m.version,
            ...(m.summary !== undefined ? { summary: m.summary } : {}),
            covers,
            requires: Object.keys(m.requires).filter((k) => !ws.installed.has(k)),
          });
        }
        return { modules: out.sort((a, b) => b.covers.length - a.covers.length || a.name.localeCompare(b.name)) };
      },
    }),
    defineCommand({
      name: 'composer.preview',
      title: 'Preview a blueprint',
      description:
        'Check and test a blueprint without storing anything: compile it into a change set (with your decisions to reuse or create objects, and any modules to install with it), check it against the whole workspace, and run its scenarios and generated tests in memory. Fix what "problems" and failed results say, and show what "remarks" say is not shown.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      surfaces: { ui: 'Settings > Builder > Build with AI > Preview', ai: true },
      input: z.object({
        blueprint: blueprintSchema,
        decisions: decisionsSchema,
        modules: modulesSchema,
        brief: z.boolean().optional().describe('Only what to act on: without the change set, the report and the tests that passed'),
      }),
      handler: async (ctx, i) => {
        const p = await preview(ctx, i.blueprint, i.decisions, i.modules);
        if (i.brief !== true) return p;
        const { changeSet, report: _report, results, matches: _matches, ...rest } = p;
        return {
          ...rest,
          adds: changeSet.ops.length,
          tests: { passed: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok) },
        };
      },
    }),
    defineCommand({
      name: 'composer.apply',
      title: 'Build a blueprint',
      description:
        'Compile, check and test a blueprint again, then apply it as the next metadata version (source "ai"). Refused when it has problems or when a scenario fails, unless failures are accepted explicitly.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: false,
      surfaces: { ui: 'Settings > Builder > Build with AI > Build it', ai: true },
      input: z.object({
        blueprint: blueprintSchema,
        decisions: decisionsSchema,
        modules: modulesSchema,
        expectedVersion: z.number().int().min(0),
        acceptFailedScenarios: z.boolean().optional(),
      }),
      handler: async (ctx, i) => {
        const p = await preview(ctx, i.blueprint, i.decisions, i.modules);
        if (p.metadataVersion !== i.expectedVersion)
          throw new DomainError('VERSION_CONFLICT', 'The workspace changed since the preview; preview again', {
            expected: i.expectedVersion,
            actual: p.metadataVersion,
          });
        if (p.problems.length > 0)
          throw new DomainError('VALIDATION_FAILED', 'The blueprint has problems; fix them first', { problems: p.problems });
        const failed = p.results.filter((r) => !r.ok);
        if (failed.length > 0 && i.acceptFailedScenarios !== true)
          throw new DomainError('SCENARIO_FAILED', `${String(failed.length)} scenario${failed.length === 1 ? '' : 's'} failed`, {
            failed: failed.map((r) => r.name),
          });
        const applied = await services.pipeline.apply(ctx.tenantId, p.changeSet, ctx.actor, i.expectedVersion);
        return { version: applied.version, title: p.title, scenarios: { passed: p.results.length - failed.length, failed: failed.length } };
      },
    }),
  ];
}

/** Reports add up in the workspace's own currency; a system all in another one needs that settled first. */
function currencyNotice(bp: Blueprint, base: string): string[] {
  const used = new Set(
    bp.objects.flatMap((o) => o.fields.flatMap((f) => (f.type === 'money' && f.currency !== undefined ? [f.currency] : []))),
  );
  return used.size === 0 || used.has(base)
    ? []
    : [
        `Amounts are in ${[...used].join(' and ')}, and this workspace adds up in ${base}. Change its currency in Settings > General, or its reports need exchange rates.`,
      ];
}

/** Module keys the workspace has installed, read from its resolved components' layers. */
function installedModules(components: readonly { readonly definedBy?: string }[]): Set<string> {
  const out = new Set<string>();
  for (const c of components) {
    const by = c.definedBy ?? '';
    if (by.startsWith('module:')) out.add(by.slice('module:'.length).split('@')[0] ?? '');
  }
  return out;
}
