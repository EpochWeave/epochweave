import { z } from 'zod';
import type { ModuleManifest } from '@ew/shared/contracts';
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
