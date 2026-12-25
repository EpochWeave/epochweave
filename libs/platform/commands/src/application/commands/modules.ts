import { z } from 'zod';
import type { LayerEntry, ModuleManifest } from '@ew/shared/contracts';
import { DomainError, isRecord } from '@ew/shared/utils';
import { defineCommand, type AnyCommand } from '../../domain/command';

/** The modules a workspace can install: every version the registry offers. */
export interface ModuleCatalog {
  available(): Promise<readonly ModuleManifest[]>;
  /**
   * Marketplace details by module key (ADR 0030): its label, what it may do, versions withdrawn.
   * Modules without a listing ship with the platform.
   */
  listings?(): Promise<
    ReadonlyMap<
      string,
      {
        readonly label: 'official' | 'verified' | 'community';
        /** Reviewers' picks (ADR 0031), shown first. */
        readonly featured?: boolean;
        readonly permissions?: unknown;
        readonly withdrawn: Readonly<Record<string, string>>;
      }
    >
  >;
  /** One version's manifest and metadata layer, to show what it adds before it is installed. */
  load?(key: string, version: string): Promise<{ readonly manifest: ModuleManifest; readonly layer: readonly LayerEntry[] }>;
}

/** What a module adds to a workspace, read from its layer: records with their fields, reports, workflows, screens. */
export interface ModuleContents {
  readonly objects: {
    readonly key: string;
    readonly label: string;
    readonly plural: string;
    readonly description?: string;
    readonly fields: { readonly key: string; readonly label: string; readonly type: string; readonly required?: boolean }[];
    readonly states?: string[];
  }[];
  readonly reports: { readonly id: string; readonly name: string; readonly description?: string; readonly dashboard?: boolean }[];
  readonly workflows: { readonly id: string; readonly name: string; readonly trigger: string; readonly enabled: boolean }[];
  readonly screens: { readonly id: string; readonly name: string }[];
}

const text = (v: unknown): string => (typeof v === 'string' ? v : '');

export function moduleContents(layer: readonly LayerEntry[]): ModuleContents {
  const defines = layer.filter((e): e is Extract<LayerEntry, { op: 'define' }> => e.op === 'define');
  const of = (type: string) => defines.filter((e) => e.type === type && e.props['hidden'] !== true);
  const flows = of('flow');
  return {
    objects: of('object').map((o) => {
      const key = text(o.props['key']);
      const flow = flows.find((f) => f.props['object'] === key);
      const states = isRecord(flow?.props['states']) ? flow.props['states'] : undefined;
      const description = text(o.props['description']);
      return {
        key,
        label: text(o.props['labelSingular']) || key,
        plural: text(o.props['labelPlural']) || key,
        ...(description ? { description } : {}),
        fields: of('field')
          .filter((f) => f.props['object'] === key)
          .map((f) => ({
            key: text(f.props['key']),
            label: text(f.props['label']) || text(f.props['key']),
            type: text(f.props['type']),
            ...(f.props['required'] === true ? { required: true } : {}),
          })),
        ...(states
          ? { states: Object.entries(states).map(([k, st]) => (isRecord(st) && typeof st['label'] === 'string' ? st['label'] : k)) }
          : {}),
      };
    }),
    reports: of('report').map((r) => ({
      id: r.id,
      name: text(r.props['name']) || r.id,
      ...(text(r.props['description']) ? { description: text(r.props['description']) } : {}),
      ...(r.props['kind'] === 'dashboard' ? { dashboard: true } : {}),
    })),
    workflows: of('workflow').map((w) => ({
      id: w.id,
      name: text(w.props['name']) || w.id,
      trigger: isRecord(w.props['trigger']) ? text(w.props['trigger']['type']) : '',
      enabled: w.props['enabled'] !== false,
    })),
    screens: of('screen').map((sc) => ({ id: sc.id, name: text(sc.props['name']) || sc.id })),
  };
}

/**
 * Modules on offer. Installing, upgrading and removing one is a change set (`installModule`,
 * `upgradeModule`, `uninstallModule`) checked and applied by the change pipeline like any other.
 */
export function moduleCommands(deps: { catalog: ModuleCatalog }): AnyCommand[] {
  return [
    defineCommand({
      name: 'modules.available',
      title: 'Modules you can install',
      description:
        'Every module the registry offers (featured ones first), newest version first, with what each needs. What the workspace has installed is in its metadata (metadata.resolved).',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Settings > Modules', ai: true },
      input: z.object({}),
      handler: async () => {
        const byKey = new Map<string, ModuleManifest[]>();
        const listings: ReadonlyMap<
          string,
          { label: string; featured?: boolean; permissions?: unknown; withdrawn: Readonly<Record<string, string>> }
        > = (await deps.catalog.listings?.()) ?? new Map();
        for (const m of await deps.catalog.available()) byKey.set(m.key, [...(byKey.get(m.key) ?? []), m]);
        return {
          modules: [...byKey.values()]
            .map((versions) => {
              const sorted = [...versions].sort((a, b) => compareVersions(b.version, a.version));
              const latest = sorted[0];
              if (!latest) throw new Error('unreachable: a module key with no versions');
              const listing = listings.get(latest.key);
              const withdrawn = listing?.withdrawn ?? {};
              // Withdrawn versions stay for the workspaces that have them; the newest on offer is not one.
              const offered = sorted.filter((v) => !(v.version in withdrawn));
              return {
                key: latest.key,
                name: latest.name,
                description: latest.description,
                label: listing?.label ?? 'official',
                featured: listing?.featured === true,
                ...(latest.categories !== undefined ? { categories: latest.categories } : {}),
                ...(listing?.permissions !== undefined ? { permissions: listing.permissions } : {}),
                withdrawn,
                ...(latest.summary !== undefined ? { summary: latest.summary } : {}),
                ...(latest.icon !== undefined ? { icon: latest.icon } : {}),
                ...(latest.accent !== undefined ? { accent: latest.accent } : {}),
                ...(latest.logo !== undefined ? { logo: latest.logo } : {}),
                ...(latest.banner !== undefined ? { banner: latest.banner } : {}),
                tier: latest.tier,
                publisher: latest.publisher,
                latest: offered[0]?.version ?? null,
                versions: sorted.map((v) => v.version),
                requires: latest.requires,
              };
            })
            .sort((a, b) => Number(b.featured) - Number(a.featured) || a.name.localeCompare(b.name)),
        };
      },
    }),
    defineCommand({
      name: 'modules.contents',
      title: 'What a module adds',
      description:
        'The records (with their fields and stages), reports, workflows and screens a module adds, and the modules it needs, before it is installed. Without a version: the newest on offer.',
      requires: 'member',
      readOnly: true,
      ai: true,
      surfaces: { ui: 'Onboarding > Choose modules; Settings > Modules', ai: true },
      input: z.object({ key: z.string().min(1).max(60), version: z.string().min(1).max(40).optional() }),
      handler: async (_ctx, i) => {
        const catalog = deps.catalog;
        if (!catalog.load) throw new DomainError('NOT_CONFIGURED', 'This platform cannot show module contents');
        const versions = (await deps.catalog.available()).filter((m) => m.key === i.key);
        const version = i.version ?? [...versions].sort((a, b) => compareVersions(b.version, a.version))[0]?.version;
        if (version === undefined || !versions.some((m) => m.version === version))
          throw new DomainError('NOT_FOUND', `No module ${i.key}${i.version !== undefined ? ` ${i.version}` : ''}`);
        const pkg = await catalog.load(i.key, version);
        return {
          key: pkg.manifest.key,
          name: pkg.manifest.name,
          version,
          description: pkg.manifest.description,
          ...(pkg.manifest.summary !== undefined ? { summary: pkg.manifest.summary } : {}),
          publisher: pkg.manifest.publisher,
          requires: pkg.manifest.requires,
          ...moduleContents(pkg.layer),
        };
      },
    }),
  ];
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
