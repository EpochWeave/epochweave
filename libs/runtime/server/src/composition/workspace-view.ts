import type { Engine } from '@ew/kernel';
import { graphqlPlan } from '@ew/platform/api-gen';
import type { PgMetadataStore } from '@ew/platform/change-pipeline';
import { objectModels } from '@ew/platform/data';
import { resolveLayers } from '@ew/platform/layering';
import { RecordRules } from '@ew/runtime/flows';
import type { Layer } from '@ew/shared/contracts';
import type { Clock } from '@ew/shared/utils';
import { buildSchema } from 'graphql';
import { extensionsOf } from '../extensions';
import type { ModuleSources } from './module-sources';
import type { WorkspaceView } from './types';

interface ViewDeps {
  readonly store: PgMetadataStore;
  readonly modules: ModuleSources['modules'];
  readonly source: ModuleSources['source'];
  readonly engine: Engine;
  readonly clock: Clock;
}

/** Each workspace's resolved metadata and what follows from it, kept until its version changes. */
export function workspaceViews({ store, modules, source, engine, clock }: ViewDeps): (tenantId: string) => Promise<WorkspaceView> {
  const cache = new Map<string, WorkspaceView>();
  async function workspace(tenantId: string): Promise<WorkspaceView> {
    const hit = cache.get(tenantId);
    if (hit && hit.version === (await store.version(tenantId))) return hit;
    const meta = await store.load(tenantId);
    const planned = await modules.plan(meta.requested);
    const available = await source.available();
    const manifests = planned.flatMap((pm) => available.filter((m) => m.key === pm.key && m.version === pm.version));
    const layers: Layer[] = [
      { id: 'platform', kind: 'platform', entries: [] },
      ...(await Promise.all(planned.map((m) => modules.layer(m)))),
      { id: 'tenant', kind: 'tenant', entries: [...meta.tenantEntries] },
    ];
    const { components } = resolveLayers(layers);
    const models = objectModels(components);
    const plan = graphqlPlan(models);
    const view: WorkspaceView = {
      version: meta.version,
      components,
      models,
      modules: new Map(planned.map((m) => [m.key, m.version])),
      extensions: extensionsOf(manifests),
      rules: new RecordRules(components, engine, clock),
      graphql: { ...plan, schema: buildSchema(plan.sdl) },
    };
    cache.set(tenantId, view);
    return view;
  }
  return workspace;
}
