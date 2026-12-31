import { z } from 'zod';
import type { Actor, ChangeOp } from '@ew/shared/contracts';
import type { ChangeReport } from '@ew/platform/change-pipeline';
import { DomainError, isUuid } from '@ew/shared/utils';
import { defineCommand, type AnyCommand } from '../domain/command';

export interface SandboxSummary {
  readonly id: string;
  readonly name: string;
  readonly createdAt: string;
  readonly createdBy: { readonly id: string; readonly name: string } | null;
  readonly copiedRecords: boolean;
  readonly baseVersion: number;
  readonly promotedAt: string | null;
  readonly promotedVersion: number | null;
}

/** Sandboxes of a workspace (ADR 0029), implemented by the server. */
export interface SandboxPort {
  list(sourceId: string): Promise<SandboxSummary[]>;
  /** Whether this workspace is a sandbox, and of which workspace. */
  current(
    tenantId: string,
  ): Promise<{ readonly sourceId: string; readonly sourceName: string; readonly baseVersion: number; readonly createdAt: string } | null>;
  create(sourceId: string, actor: Actor, name: string, copyRecords: boolean): Promise<{ readonly id: string; readonly name: string }>;
  preview(
    sourceId: string,
    sandboxId: string,
  ): Promise<{ readonly ops: ChangeOp[]; readonly conflicts: string[]; readonly report: ChangeReport | null }>;
  promote(
    sourceId: string,
    sandboxId: string,
    actor: Actor,
    approveDestructive: boolean,
  ): Promise<{ readonly version: number; readonly ops: number }>;
  remove(sourceId: string, sandboxId: string): Promise<void>;
}

const sandboxId = z.string().refine(isUuid, 'not a workspace id');

export function sandboxCommands(deps: { sandboxes: SandboxPort }): AnyCommand[] {
  return [
    defineCommand({
      name: 'sandboxes.list',
      title: 'Sandboxes',
      description: 'Copies of this workspace where changes are tried before they are promoted here.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Sandboxes', ai: true },
      input: z.object({}),
      handler: async (ctx) => ({ sandboxes: await deps.sandboxes.list(ctx.tenantId) }),
    }),
    defineCommand({
      name: 'sandboxes.current',
      title: 'Is this a sandbox',
      description: 'Whether this workspace is a sandbox, and if so which workspace it copies.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'The sandbox banner at the top of every page', ai: true },
      input: z.object({}),
      handler: async (ctx) => ({ sandbox: await deps.sandboxes.current(ctx.tenantId) }),
    }),
    defineCommand({
      name: 'sandboxes.create',
      title: 'Create a sandbox',
      description:
        'Make a sandbox: a new workspace with this one’s modules, customizations and settings (and its records, if asked), where changes can be tried safely. It never calls outside services. You become its owner.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: false,
      surfaces: { ui: 'Settings > Sandboxes > New sandbox', ai: true },
      input: z.object({ name: z.string().trim().min(1).max(120), copyRecords: z.boolean().default(false) }),
      handler: (ctx, i) => deps.sandboxes.create(ctx.tenantId, ctx.actor, i.name, i.copyRecords),
    }),
    defineCommand({
      name: 'sandboxes.preview',
      title: 'Preview promoting a sandbox',
      description:
        'What promoting a sandbox would change here: the change set (modules and customizations changed in the sandbox since it was made), conflicts with changes made here meanwhile, and this workspace’s check report.',
      requires: 'manageMetadata',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Sandboxes > Promote', ai: true },
      input: z.object({ sandbox: sandboxId }),
      handler: (ctx, i) => deps.sandboxes.preview(ctx.tenantId, i.sandbox),
    }),
    defineCommand({
      name: 'sandboxes.promote',
      title: 'Promote a sandbox',
      description:
        'Apply what changed in a sandbox to this workspace as one checked version (records are not copied). Refused when there are conflicts; removing stored data needs approveDestructive.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: false,
      destructive: true,
      surfaces: { ui: 'Settings > Sandboxes > Promote', ai: true },
      input: z.object({ sandbox: sandboxId, approveDestructive: z.boolean().default(false) }),
      handler: (ctx, i) => deps.sandboxes.promote(ctx.tenantId, i.sandbox, ctx.actor, i.approveDestructive),
    }),
    defineCommand({
      name: 'sandboxes.delete',
      title: 'Delete a sandbox',
      description: 'Delete a sandbox of this workspace with everything in it. This workspace is not affected.',
      requires: 'manageMetadata',
      readOnly: false,
      ai: false,
      destructive: true,
      surfaces: { ui: 'Settings > Sandboxes > Delete', ai: true },
      input: z.object({ sandbox: sandboxId }),
      handler: async (ctx, i) => {
        if (i.sandbox === ctx.tenantId) throw new DomainError('CONFLICT', 'A workspace cannot delete itself');
        await deps.sandboxes.remove(ctx.tenantId, i.sandbox);
        return { deleted: i.sandbox };
      },
    }),
  ];
}
