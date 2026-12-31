import { z } from 'zod';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';

/** Onboarding steps an owner confirms (spec workspace-start section 2). */
export const SETUP_STEPS = ['place', 'money', 'work'] as const;
export type SetupStep = (typeof SETUP_STEPS)[number];

/** What the workspace already has, read from the workspace itself. */
export interface SetupFacts {
  readonly logo: boolean;
  readonly country: boolean;
  /** An amount was converted into the base currency, so it is fixed. */
  readonly converted: boolean;
  readonly modules: boolean;
  readonly team: boolean;
}

export interface SetupPort {
  state(tenantId: string): Promise<{ confirmed: readonly SetupStep[]; dismissedAt: string | null }>;
  confirm(tenantId: string, step: SetupStep): Promise<void>;
  dismiss(tenantId: string, hidden: boolean): Promise<void>;
  facts(ctx: CommandContext): Promise<SetupFacts>;
}

export const SETUP_ITEMS = ['name', 'logo', 'place', 'money', 'modules', 'team'] as const;
export type SetupItem = (typeof SETUP_ITEMS)[number];

const ownersOnly = async (ctx: CommandContext): Promise<void> => {
  if (!(await ctx.access.holdsRole('owner'))) throw new DomainError('FORBIDDEN', 'Only owners set up the workspace');
};

/**
 * The workspace's setup checklist and onboarding (ADR 0036). Only owners see and change it; for
 * anyone else the status says there is nothing to show.
 */
export function setupCommands(deps: { setup: SetupPort }): AnyCommand[] {
  return [
    defineCommand({
      name: 'setup.status',
      title: 'Setup checklist',
      description:
        'What is left to set up in this workspace (logo, country and formats, base currency, modules, team), which onboarding steps an owner confirmed, and whether the checklist is hidden. Only owners see it.',
      requires: 'member',
      readOnly: true,
      ai: true,
      forPeople: true,
      surfaces: { ui: 'Start page > Finish setting up', ai: true },
      input: z.object({}),
      handler: async (ctx) => {
        if (!(await ctx.access.holdsRole('owner')))
          return { owner: false, show: false, items: [], done: 0, total: 0, confirmed: [], dismissed: false, baseLocked: false };
        const [state, facts] = await Promise.all([deps.setup.state(ctx.tenantId), deps.setup.facts(ctx)]);
        const confirmed = new Set(state.confirmed);
        const done: Record<SetupItem, boolean> = {
          name: true,
          logo: facts.logo,
          place: confirmed.has('place') || facts.country,
          money: confirmed.has('money') || facts.converted,
          modules: facts.modules,
          team: facts.team,
        };
        const items = SETUP_ITEMS.map((key) => ({ key, done: done[key] }));
        const count = items.filter((i) => i.done).length;
        return {
          owner: true,
          show: state.dismissedAt === null && count < items.length,
          items,
          done: count,
          total: items.length,
          confirmed: [...state.confirmed],
          dismissed: state.dismissedAt !== null,
          baseLocked: facts.converted,
        };
      },
    }),
    defineCommand({
      name: 'setup.confirm',
      title: 'Confirm a setup step',
      description:
        'Mark an onboarding step as done by an owner: place (country, time zone, formats), money (currencies) or work (modules or the assistant). The settings themselves change with workspace.update.',
      requires: 'member',
      readOnly: false,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Onboarding > Continue', ai: true },
      input: z.object({ step: z.enum(SETUP_STEPS) }),
      handler: async (ctx, i) => {
        await ownersOnly(ctx);
        await deps.setup.confirm(ctx.tenantId, i.step);
        return { confirmed: i.step };
      },
    }),
    defineCommand({
      name: 'setup.dismiss',
      title: 'Hide the setup checklist',
      description: 'Hide the setup checklist for every owner of this workspace, or show it again (hidden: false).',
      requires: 'member',
      readOnly: false,
      ai: false,
      forPeople: true,
      surfaces: { ui: 'Start page > Finish setting up > Hide for now', ai: true },
      input: z.object({ hidden: z.boolean().default(true) }),
      handler: async (ctx, i) => {
        await ownersOnly(ctx);
        await deps.setup.dismiss(ctx.tenantId, i.hidden);
        return { hidden: i.hidden };
      },
    }),
  ];
}
