import { z } from 'zod';
import type { UsedSample } from '@ew/platform/data';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';

export type SampleAction = 'load' | 'reset' | 'remove';

export interface SampleDataStatus {
  /** The samples the workspace defines, from its modules and its own setup. */
  readonly defined: readonly { readonly id: string; readonly name: string; readonly description?: string; readonly records: number }[];
  /** Sample records in the workspace now, by object. */
  readonly loaded: readonly { readonly object: string; readonly label: string; readonly records: number }[];
  /** The request waiting or running. */
  readonly running: SampleAction | null;
  /** Why the last request failed; nothing of it was kept. */
  readonly error: string | null;
}

export interface SampleDataPreview {
  readonly records: number;
  readonly changed: number;
  /** Sample records linked with records people entered (the first ones; `usedTotal` counts all). */
  readonly used: readonly UsedSample[];
  readonly usedTotal: number;
  /** Records that stay, as ordinary records, when the used ones are kept. */
  readonly kept: number;
}

/** Loads, resets and removes sample data (ADR 0045); implemented by @ew/runtime/server. */
export interface SampleDataPort {
  status(tenantId: string): Promise<SampleDataStatus>;
  preview(tenantId: string): Promise<SampleDataPreview>;
  /** Hand the request to the worker. Refused while another one waits or runs. */
  request(ctx: CommandContext, action: SampleAction, keepUsed: boolean): Promise<void>;
}

const removal = z.object({
  /** Leave sample records that people's records are linked with, as ordinary records. */
  keepUsed: z.boolean().optional(),
});

export function sampleDataCommands(deps: { samples: SampleDataPort }): AnyCommand[] {
  /** Removing waits for a decision while records people entered are linked with sample records. */
  const remove = async (ctx: CommandContext, action: 'reset' | 'remove', keepUsed: boolean): Promise<SampleDataStatus> => {
    const preview = await deps.samples.preview(ctx.tenantId);
    if (preview.records === 0) throw new DomainError('CONFLICT', 'This workspace holds no sample data');
    if (preview.usedTotal > 0 && !keepUsed)
      throw new DomainError(
        'CONFLICT',
        'Records people entered are linked with sample records; change those links, or keep the sample records in use',
        {
          used: preview.used,
        },
      );
    await deps.samples.request(ctx, action, keepUsed);
    return deps.samples.status(ctx.tenantId);
  };
  return [
    defineCommand({
      name: 'sampleData.status',
      title: 'Sample data',
      description: 'The sample records this workspace can load, those it holds now, and whether a request is running or failed.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Sample data, and the notice on every page', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.samples.status(ctx.tenantId),
    }),
    defineCommand({
      name: 'sampleData.preview',
      title: 'What removing sample data would do',
      description: 'How many sample records there are and were changed, and which are linked with records people entered.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Sample data > Remove', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.samples.preview(ctx.tenantId),
    }),
    defineCommand({
      name: 'sampleData.load',
      title: 'Load sample data',
      description: 'Fill the workspace with the sample records its setup defines. Nothing is sent to anyone.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: false,
      surfaces: { ui: 'Settings > Sample data > Load', ai: true },
      input: z.object({}),
      handler: async (ctx) => {
        const now = await deps.samples.status(ctx.tenantId);
        if (now.defined.length === 0) throw new DomainError('NOT_FOUND', 'Nothing in this workspace’s setup defines sample data');
        if (now.loaded.length > 0) throw new DomainError('CONFLICT', 'Sample data is loaded already; reset it to put it back as it was');
        await deps.samples.request(ctx, 'load', false);
        return deps.samples.status(ctx.tenantId);
      },
    }),
    defineCommand({
      name: 'sampleData.reset',
      title: 'Reset sample data',
      description: 'Remove the sample records and load them again, with dates relative to today. Records people entered stay.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: false,
      destructive: true,
      surfaces: { ui: 'Settings > Sample data > Reset', ai: true },
      input: removal,
      handler: (ctx, i) => remove(ctx, 'reset', i.keepUsed === true),
    }),
    defineCommand({
      name: 'sampleData.remove',
      title: 'Remove sample data',
      description: 'Remove the sample records. Records people entered stay.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: false,
      destructive: true,
      surfaces: { ui: 'Settings > Sample data > Remove', ai: true },
      input: removal,
      handler: (ctx, i) => remove(ctx, 'remove', i.keepUsed === true),
    }),
  ];
}
