import {
  ClientWriteRequestOnDuplicateWrites,
  ClientWriteRequestOnMissingDeletes,
  CredentialsMethod,
  OpenFgaClient,
  type UserClientConfigurationParams,
} from '@openfga/sdk';
import { DomainError } from '@ew/shared/utils';
import type { CheckRequest, RelationshipStore } from '../application/ports';
import { AUTHZ_MODEL } from '../domain/fga-model';
import type { Tuple } from '../domain/relationships';

// OpenFGA takes at most 100 tuples per write, writes and deletes together.
const CHUNK = 50;

/** RelationshipStore on OpenFGA. One store holds every workspace; object ids carry the workspace. */
export class OpenFgaStore implements RelationshipStore {
  private constructor(private readonly client: OpenFgaClient) {}

  /**
   * Connect to (creating if needed) the named store and make sure its latest model is ours;
   * every call is pinned to that model.
   */
  static async connect(params: { apiUrl: string; storeName: string; apiToken?: string }): Promise<OpenFgaStore> {
    const config = (extra: Partial<UserClientConfigurationParams> = {}): UserClientConfigurationParams => ({
      apiUrl: params.apiUrl,
      ...(params.apiToken ? { credentials: { method: CredentialsMethod.ApiToken, config: { token: params.apiToken } } } : {}),
      ...extra,
    });
    const base = new OpenFgaClient(config());
    let storeId: string | undefined;
    let token: string | undefined;
    do {
      const page = await base.listStores({ pageSize: 100, ...(token ? { continuationToken: token } : {}) });
      storeId = page.stores.find((s) => s.name === params.storeName)?.id;
      token = page.continuation_token || undefined;
    } while (!storeId && token);
    storeId ??= (await base.createStore({ name: params.storeName })).id;
    const inStore = new OpenFgaClient(config({ storeId }));
    const latest = await inStore.readAuthorizationModels({ pageSize: 1 });
    const current = latest.authorization_models[0];
    const same =
      current !== undefined &&
      JSON.stringify(canonical({ schema_version: current.schema_version, type_definitions: current.type_definitions })) ===
        JSON.stringify(canonical(AUTHZ_MODEL));
    const modelId = same ? current.id : (await inStore.writeAuthorizationModel(AUTHZ_MODEL as never)).authorization_model_id;
    return new OpenFgaStore(new OpenFgaClient(config({ storeId, authorizationModelId: modelId })));
  }

  async check(requests: readonly CheckRequest[]): Promise<boolean[]> {
    if (requests.length === 0) return [];
    const res = await this.client.batchCheck({
      checks: requests.map((r, i) => ({
        user: r.user,
        relation: r.relation,
        object: r.object,
        correlationId: String(i),
        ...(r.context?.length ? { contextualTuples: { tuple_keys: r.context.map(key) } } : {}),
      })),
    });
    const out = new Array<boolean>(requests.length).fill(false);
    for (const r of res.result) {
      if (r.error) throw new DomainError('UPSTREAM_FAILED', `Permission check failed: ${r.error.message ?? 'unknown error'}`);
      out[Number(r.correlationId)] = r.allowed;
    }
    return out;
  }

  async listObjects(user: string, relation: string, type: string, limit: number): Promise<string[]> {
    const res = await this.client.listObjects({ user, relation, type });
    return res.objects.slice(0, limit);
  }

  async read(object: string): Promise<Tuple[]> {
    const out: Tuple[] = [];
    let token: string | undefined;
    do {
      const page = await this.client.read({ object }, { pageSize: 100, ...(token ? { continuationToken: token } : {}) });
      out.push(...page.tuples.map((t) => key(t.key)));
      token = page.continuation_token || undefined;
    } while (token);
    return out;
  }

  async write(writes: readonly Tuple[], deletes: readonly Tuple[]): Promise<void> {
    const conflict = {
      onDuplicateWrites: ClientWriteRequestOnDuplicateWrites.Ignore,
      onMissingDeletes: ClientWriteRequestOnMissingDeletes.Ignore,
    };
    for (let i = 0; i < Math.max(writes.length, deletes.length); i += CHUNK) {
      const w = writes.slice(i, i + CHUNK).map(key);
      const d = deletes.slice(i, i + CHUNK).map(key);
      if (w.length + d.length === 0) continue;
      await this.client.write(
        { ...(w.length ? { writes: w } : {}), ...(d.length ? { deletes: d } : {}) },
        { conflict, transaction: { disable: false } },
      );
    }
  }
}

const key = (t: Tuple): { user: string; relation: string; object: string } => ({ user: t.user, relation: t.relation, object: t.object });

/** Key order and empty fields differ between what we send and what the server returns. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v === null || typeof v !== 'object') return v;
  const entries = Object.entries(v as Record<string, unknown>)
    .filter(
      ([k, x]) =>
        x !== undefined &&
        !(k === 'module' || k === 'source_info' || k === 'condition') &&
        !(Array.isArray(x) && x.length === 0 && k !== 'child'),
    )
    .sort(([a], [b]) => a.localeCompare(b));
  return Object.fromEntries(entries.map(([k, x]) => [k, canonical(x)]));
}
