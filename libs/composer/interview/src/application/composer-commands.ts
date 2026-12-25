import { z } from 'zod';
import { blueprintSchema, compileBlueprint, type Blueprint, type Decision } from '@ew/composer/blueprint';
import { suggestMatches, type MatchSuggestion } from '@ew/composer/matching';
import { compileScenarios, generatedScenarios } from '@ew/composer/scenario-gen';
import type { AiGateway } from '@ew/platform/ai-gateway';
import { defineCommand, type AnyCommand, type CommandContext, type MetadataPipeline } from '@ew/platform/commands';
import type { LayerEntry, ModuleManifest, ScenarioInput, ScenarioResult } from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import { existingObjects } from '../domain/existing';
import { blueprintPrompt, interviewPrompt, interviewSchema, PROMPT_VERSION, revisePrompt } from '../domain/prompts';

/** What the composer builds on (the platform's services; see @ew/runtime/server). */
export interface ComposerServices {
  readonly pipeline: MetadataPipeline;
  readonly ai: Pick<AiGateway, 'generate'>;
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
    return { version: r.version, objects: existingObjects(r.components), installed: installedModules(r.components) };
  };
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
  const draft = async (ctx: CommandContext, system: string, content: string, purpose: string): Promise<Blueprint> => {
    const r = await services.ai.generate(ctx.tenantId, ctx.actor, {
      purpose: `${purpose}@${PROMPT_VERSION}`,
      system,
      messages: [{ role: 'user', content }],
      schema: blueprintSchema,
      schemaName: 'blueprint',
      maxTokens: 16_000,
    });
    return r.value;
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
    const compiled = compileBlueprint(bp, objects, decisions);
    const fromBlueprint = compileScenarios(bp, compiled);
    const problems = [...compiled.problems, ...fromBlueprint.problems];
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
        passed: false,
        metadataVersion: version,
      };
    const run = await services.scenarios(ctx.tenantId, changeSet, [...fromBlueprint.scenarios, ...generatedScenarios(compiled)]);
    const ok = (run.report as { ok?: boolean } | null)?.ok === true;
    return {
      title: compiled.title,
      changeSet,
      problems,
      matches,
      decisions,
      report: run.report,
      results: run.results,
      passed: problems.length === 0 && ok && run.results.every((r) => r.ok),
      metadataVersion: version,
    };
  };

  return [
    defineCommand({
      name: 'composer.interview',
      title: 'Ask about a system',
      description:
        'Read a description of a business system and ask the few questions that would change its design, each with a suggested answer.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      surfaces: { ui: 'Builder > Build with AI', ai: true },
      input: z.object({ description }),
      handler: async (ctx, i) => {
        const r = await services.ai.generate(ctx.tenantId, ctx.actor, {
          purpose: `composer.interview@${PROMPT_VERSION}`,
          system: interviewPrompt(),
          messages: [{ role: 'user', content: i.description }],
          schema: interviewSchema,
          schemaName: 'interview',
          maxTokens: 2000,
        });
        return r.value;
      },
    }),
    defineCommand({
      name: 'composer.draft',
      title: 'Draft a blueprint',
      description:
        'Write the blueprint of a system (objects, fields, status flows, scenarios) from its description and the answers to the questions.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      surfaces: { ui: 'Builder > Build with AI', ai: true },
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
        const bp = await draft(ctx, blueprintPrompt(objects), `${i.description}${qa ? `\n\n${qa}` : ''}`, 'composer.draft');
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
      surfaces: { ui: 'Builder > Build with AI > Ask for changes', ai: true },
      input: z.object({ blueprint: blueprintSchema, request: z.string().trim().min(2).max(2000) }),
      handler: async (ctx, i) => {
        const { objects } = await existing(ctx.tenantId);
        const bp = await draft(
          ctx,
          revisePrompt(objects),
          `The blueprint:\n${JSON.stringify(i.blueprint)}\n\nThe change asked for:\n${i.request}`,
          'composer.revise',
        );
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
            if (s.suggestion.action !== 'reuse') return [];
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
        'Compile a blueprint into a change set (with your decisions to reuse or create objects, and any modules to install with it), check it against the whole workspace, and run its scenarios and generated tests on the result in memory. Nothing is stored.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: false,
      surfaces: { ui: 'Builder > Build with AI > Preview', ai: true },
      input: z.object({ blueprint: blueprintSchema, decisions: decisionsSchema, modules: modulesSchema }),
      handler: (ctx, i) => preview(ctx, i.blueprint, i.decisions, i.modules),
    }),
    defineCommand({
      name: 'composer.apply',
      title: 'Build a blueprint',
      description:
        'Compile, check and test a blueprint again, then apply it as the next metadata version (source "ai"). Refused when it has problems or when a scenario fails, unless failures are accepted explicitly.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: false,
      surfaces: { ui: 'Builder > Build with AI > Build it', ai: true },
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

/** Module keys the workspace has installed, read from its resolved components' layers. */
function installedModules(components: readonly { readonly definedBy?: string }[]): Set<string> {
  const out = new Set<string>();
  for (const c of components) {
    const by = c.definedBy ?? '';
    if (by.startsWith('module:')) out.add(by.slice('module:'.length).split('@')[0] ?? '');
  }
  return out;
}

/** Semantic version order (pre-releases before their release). */
function compareVersions(a: string, b: string): number {
  const parse = (v: string): { nums: number[]; pre: string } => {
    const [core = '', pre = ''] = v.split('-', 2);
    return { nums: core.split('.').map(Number), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d;
  }
  if (x.pre === y.pre) return 0;
  if (x.pre === '') return 1;
  if (y.pre === '') return -1;
  return x.pre.localeCompare(y.pre);
}
