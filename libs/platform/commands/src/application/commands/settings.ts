import { z } from 'zod';
import {
  DATE_FORMATS,
  startTargetSchema,
  NUMBER_FORMATS,
  settingsPropsSchema,
  settingValueIssue,
  settingValueOf,
  TIME_FORMATS,
  WEEK_STARTS,
  workspaceSettingsChangeSchema,
  type LayerEntry,
  type UserPreferences,
  type WorkspaceSettingsChange,
  type WorkspaceSettingsDoc,
} from '@ew/shared/contracts';
import { DomainError } from '@ew/shared/utils';
import { defineCommand, type AnyCommand, type CommandContext } from '../../domain/command';
import type { MetadataPipeline } from './ports';

/**
 * Module settings (ADR 0025): each module's `settings` component with the workspace's values. A value
 * is a tenant-layer patch of one element, so it goes through the change pipeline like any other
 * customization (checked, versioned, can be rolled back, kept across upgrades).
 */
export function settingsCommands(deps: { pipeline: MetadataPipeline }): AnyCommand[] {
  return [
    defineCommand({
      name: 'settings.list',
      title: 'Module settings',
      description:
        'Every module’s settings (numbering patterns, default accounts, terms and so on) with their type, default and the workspace’s value. Logic reads them as <module>.<setting>.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Settings > Modules', ai: true },
      input: z.object({}),
      handler: async (ctx) => {
        const r = await deps.pipeline.resolved(ctx.tenantId);
        return {
          version: r.version,
          modules: r.components
            .filter((c) => c.type === 'settings')
            .flatMap((c) => {
              const p = settingsPropsSchema.safeParse(c.props);
              if (!p.success) return [];
              const module = c.id.slice('settings:'.length);
              return [
                {
                  module,
                  label: p.data.label,
                  ...(p.data.description !== undefined ? { description: p.data.description } : {}),
                  settings: p.data.elements.map((e) => ({ ...e, name: `${module}.${e.id}`, effective: settingValueOf(e) })),
                },
              ];
            }),
        };
      },
    }),
    defineCommand({
      name: 'settings.set',
      title: 'Change a module setting',
      description:
        'Set one module setting for this workspace (null goes back to the default). Checked like any metadata change; the new version can be rolled back.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Settings > Modules', ai: true },
      input: z.object({
        module: z.string().regex(/^[a-z][a-z0-9]{0,19}$/),
        setting: z.string().regex(/^[a-z][a-zA-Z0-9]{0,39}$/),
        value: z.union([z.string().max(500), z.number(), z.boolean(), z.null()]),
        expectedVersion: z.number().int().min(0).optional(),
      }),
      handler: async (ctx, i) => {
        const r = await deps.pipeline.resolved(ctx.tenantId);
        const id = `settings:${i.module}`;
        const c = r.components.find((x) => x.id === id);
        const p = c ? settingsPropsSchema.safeParse(c.props) : undefined;
        const el = p?.success ? p.data.elements.find((e) => e.id === i.setting) : undefined;
        if (!el) throw new DomainError('NOT_FOUND', `There is no setting "${i.module}.${i.setting}"`);
        const issue = settingValueIssue(el, i.value);
        if (issue !== undefined) throw new DomainError('VALIDATION_FAILED', issue, { field: i.setting });
        // Keep the workspace's other values: the tenant layer holds one entry per component.
        const mine = r.tenantEntries.find((e) => e.id === id && e.op === 'patch');
        const elements = (mine?.op === 'patch' ? (mine.elements ?? []) : []).filter((e) => e['id'] !== i.setting);
        const value = i.value === null || i.value === '' ? undefined : i.value;
        const entry: LayerEntry = {
          op: 'patch',
          id,
          ...(mine?.op === 'patch' && mine.props ? { props: mine.props } : {}),
          elements: [...elements, value === undefined ? { id: i.setting, value: null } : { id: i.setting, value }],
        };
        const out = await deps.pipeline.apply(
          ctx.tenantId,
          {
            title: `Set ${el.label}`,
            source: ctx.actor.type === 'agent' ? 'ai' : 'user',
            ops: [{ op: 'upsertEntry', entry }],
          },
          ctx.actor,
          i.expectedVersion ?? r.version,
        );
        return { ...(out as object), name: `${i.module}.${i.setting}`, value: value ?? null };
      },
    }),
  ];
}

/** What the workspace commands need (implemented by @ew/platform/tenancy and identity). */
export interface WorkspaceSettingsPort {
  get(tenantId: string): Promise<WorkspaceSettingsDoc & { timeZone: string }>;
  setTimeZone(tenantId: string, timeZone: string): Promise<WorkspaceSettingsDoc & { timeZone: string }>;
  update(
    tenantId: string,
    change: WorkspaceSettingsChange,
    canChangeBase?: (from: string, to: string) => Promise<string | undefined>,
  ): Promise<WorkspaceSettingsDoc & { timeZone: string }>;
  logo(tenantId: string): Promise<string | null>;
  setLogo(tenantId: string, dataUrl: string | null): Promise<string | null>;
}

export interface UserPreferencesPort {
  get(userId: string): Promise<UserPreferences>;
  set(userId: string, change: Record<string, unknown>): Promise<UserPreferences>;
}

/** The person behind an actor: a user, or the user an agent acts for. */
const personOf = (actor: CommandContext['actor']): string => {
  if (actor.type === 'user') return actor.id;
  if (actor.type === 'agent') return actor.onBehalfOf;
  throw new DomainError('FORBIDDEN', 'Only people have preferences');
};

/**
 * Workspace settings (ADR 0025): business details, regional formats, base currency, branding; the
 * logo; and each person's own preferences.
 */
export function workspaceCommands(deps: {
  settings: WorkspaceSettingsPort;
  preferences?: UserPreferencesPort;
  onTimeZoneChanged?: (tenantId: string, actor: CommandContext['actor']) => Promise<void>;
  /** Why the base currency may not change now (a converted amount exists), or undefined. */
  baseCurrencyLock?: (ctx: CommandContext, from: string, to: string) => Promise<string | undefined>;
}): AnyCommand[] {
  const out: AnyCommand[] = [
    defineCommand({
      name: 'workspace.settings',
      title: 'Workspace settings',
      description:
        'The workspace name, business details (address, email, phone, tax number), regional settings (time zone, base currency, date, time and number formats, week start, fiscal year start) and branding (accent colour, report palette, pinned colours).',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Settings > Workspace', ai: true },
      input: z.object({}),
      handler: (ctx) => deps.settings.get(ctx.tenantId),
    }),
    defineCommand({
      name: 'workspace.update',
      title: 'Change workspace settings',
      description:
        'Change some workspace settings; each section merges into what is there and the whole result must be valid. The base currency can change only while no record holds a converted amount.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Settings > Workspace', ai: true },
      input: workspaceSettingsChangeSchema,
      handler: async (ctx, i) => {
        const before = await deps.settings.get(ctx.tenantId);
        const lock = deps.baseCurrencyLock;
        const out = await deps.settings.update(ctx.tenantId, i, lock ? (from, to) => lock(ctx, from, to) : undefined);
        if (out.timeZone !== before.timeZone) await deps.onTimeZoneChanged?.(ctx.tenantId, ctx.actor);
        return out;
      },
    }),
    defineCommand({
      name: 'workspace.setTimeZone',
      title: 'Set the time zone',
      description: 'The IANA time zone (e.g. Africa/Nairobi) schedules use unless they name their own.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Settings > Workspace > Time zone', ai: true },
      input: z.object({ timeZone: z.string().min(1).max(64) }),
      handler: async (ctx, i) => {
        const out = await deps.settings.setTimeZone(ctx.tenantId, i.timeZone);
        await deps.onTimeZoneChanged?.(ctx.tenantId, ctx.actor);
        return out;
      },
    }),
    defineCommand({
      name: 'workspace.logo',
      title: 'Workspace logo',
      description: 'The workspace logo as a data URL, or null.',
      requires: 'member',
      readOnly: true,
      surfaces: { ui: 'Every page (the sidebar)', ai: true },
      input: z.object({}),
      handler: async (ctx) => ({ logo: await deps.settings.logo(ctx.tenantId) }),
    }),
    defineCommand({
      name: 'workspace.setLogo',
      title: 'Set the workspace logo',
      description: 'A PNG, JPEG or WebP image as a data URL, up to 256 KB; null removes the logo.',
      requires: 'manageMetadata',
      readOnly: false,
      surfaces: { ui: 'Settings > Workspace > Branding', ai: true },
      input: z.object({ logo: z.string().max(400_000).nullable() }),
      handler: async (ctx, i) => ({ logo: await deps.settings.setLogo(ctx.tenantId, i.logo) }),
    }),
  ];
  const prefs = deps.preferences;
  if (prefs)
    out.push(
      defineCommand({
        name: 'me.preferences',
        title: 'My preferences',
        description: 'Your theme and how dates, times and numbers are shown to you. Unset formats follow the workspace.',
        requires: 'member',
        readOnly: true,
        surfaces: { ui: 'Settings > My preferences', ai: true },
        input: z.object({}),
        handler: (ctx) => prefs.get(personOf(ctx.actor)),
      }),
      defineCommand({
        name: 'me.setPreferences',
        title: 'Change my preferences',
        description:
          "Change your theme, display formats, your start page in this workspace (null: the workspace's) or whether notifications are also emailed. A format set to null follows the workspace again. Only changes what you see.",
        requires: 'member',
        readOnly: false,
        surfaces: { ui: 'Settings > My preferences', ai: true },
        input: z.object({
          theme: z.enum(['system', 'light', 'dark']).optional(),
          dateFormat: z.enum(DATE_FORMATS).nullable().optional(),
          timeFormat: z.enum(TIME_FORMATS).nullable().optional(),
          numberFormat: z.enum(NUMBER_FORMATS).nullable().optional(),
          weekStart: z.enum(WEEK_STARTS).nullable().optional(),
          startPage: startTargetSchema.nullable().optional(),
          notifyByEmail: z.boolean().optional(),
        }),
        handler: async (ctx, i) => {
          const me = personOf(ctx.actor);
          const { startPage, ...rest } = i;
          if (startPage === undefined) return prefs.set(me, rest);
          // Start pages are kept per workspace; this one changes, the others stay.
          const pages: Record<string, string> = { ...((await prefs.get(me)).startPages ?? {}) };
          if (startPage === null) Reflect.deleteProperty(pages, ctx.tenantId);
          else pages[ctx.tenantId] = startPage;
          return prefs.set(me, { ...rest, startPages: Object.keys(pages).length > 0 ? pages : null });
        },
      }),
    );
  return out;
}
