import { z } from 'zod';
import { blueprintSchema, compileBlueprint, type Blueprint, type Decision } from '@ew/composer/blueprint';
import { suggestMatches, type MatchSuggestion } from '@ew/composer/matching';
import { compileScenarios, generatedScenarios } from '@ew/composer/scenario-gen';
import type { AiGateway } from '@ew/platform/ai-gateway';
import { defineCommand, type AnyCommand, type CommandContext, type MetadataPipeline } from '@ew/platform/commands';
import type { ScenarioInput, ScenarioResult } from '@ew/shared/contracts';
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
}

const decisionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create') }),
  z.object({ action: z.literal('reuse'), object: z.string().regex(/^[a-z][a-z0-9]{0,19}\.[a-z][a-zA-Z0-9]{0,39}$/) }),
]);
const decisionsSchema = z.record(z.string().max(80), decisionSchema).optional();
const description = z.string().trim().min(10, 'Describe the system in a sentence or more').max(6000);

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
    return { version: r.version, objects: existingObjects(r.components) };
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
  const preview = async (ctx: CommandContext, bp: Blueprint, given: Readonly<Record<string, Decision>> | undefined): Promise<Preview> => {
    const { version, objects } = await existing(ctx.tenantId);
    const matches = suggestMatches(bp, objects);
    // Without decisions, the suggestions decide; people see them and can change them.
    const decisions = given ?? Object.fromEntries(matches.map((m) => [m.name, m.suggestion]));
    const compiled = compileBlueprint(bp, objects, decisions);
    const fromBlueprint = compileScenarios(bp, compiled);
    const problems = [...compiled.problems, ...fromBlueprint.problems];
    const changeSet = { title: compiled.title, description: bp.summary, source: 'ai' as const, ops: [...compiled.ops] };
    if (compiled.ops.length === 0)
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
      name: 'composer.preview',
      title: 'Preview a blueprint',
      description:
        'Compile a blueprint into a change set (with your decisions to reuse or create objects), check it against the whole workspace, and run its scenarios and generated tests on the result in memory. Nothing is stored.',
      requires: 'manageMetadata',
      readOnly: true,
      surfaces: { ui: 'Builder > Build with AI > Preview', ai: true },
      input: z.object({ blueprint: blueprintSchema, decisions: decisionsSchema }),
      handler: (ctx, i) => preview(ctx, i.blueprint, i.decisions),
    }),
    defineCommand({
      name: 'composer.apply',
      title: 'Build a blueprint',
      description:
        'Compile, check and test a blueprint again, then apply it as the next metadata version (source "ai"). Refused when it has problems or when a scenario fails, unless failures are accepted explicitly.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Builder > Build with AI > Build it', ai: true },
      input: z.object({
        blueprint: blueprintSchema,
        decisions: decisionsSchema,
        expectedVersion: z.number().int().min(0),
        acceptFailedScenarios: z.boolean().optional(),
      }),
      handler: async (ctx, i) => {
        const p = await preview(ctx, i.blueprint, i.decisions);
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
