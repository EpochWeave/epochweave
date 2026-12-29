import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { recordTables, type RecordTables } from '@ew/platform/data';
import { SchemaOwner, type WorkspaceSchemas } from '@ew/platform/tenancy';
import { DomainError, ERROR_CODES, type ErrorCode } from '@ew/shared/utils';
import { ALL_MIGRATIONS } from '../composition/migrations';

/** Everything that makes, changes or removes tables (ADR 0052), here or in the schema service. */
export interface SchemaWork extends WorkspaceSchemas, RecordTables {
  /** Resolves once the platform's tables are as this version needs them. */
  ready(): Promise<void>;
  close(): Promise<void>;
}

/** In this process, with the owner's login: the schema service itself, development and tests. */
export function ownSchemaWork(ownerUrl: string): SchemaWork {
  const owner = SchemaOwner.fromUrl(ownerUrl);
  const tables = recordTables(owner.pool);
  return {
    provision: (tenantId, name) => owner.provision(tenantId, name),
    drop: (tenantId) => owner.drop(tenantId),
    blocked: (tenantId, desired) => tables.blocked(tenantId, desired),
    sync: (tenantId, desired, options) => tables.sync(tenantId, desired, options),
    async ready() {
      await owner.migrate(ALL_MIGRATIONS);
    },
    close: () => owner.close(),
  };
}

const answerSchema = z.object({ blocked: z.array(z.string()).optional() });
const refusalSchema = z.object({ code: z.string(), message: z.string(), details: z.record(z.string(), z.unknown()).optional() });
const isCode = (code: string): code is ErrorCode => Object.hasOwn(ERROR_CODES, code);

/** Copying a table for a changed column can take minutes; a service that is gone must not hang a request for good. */
const WORK_TIMEOUT_MS = 5 * 60_000;
const READY_TIMEOUT_MS = 3 * 60_000;

/** In the schema service, over the private network between the platform's own processes. */
export function remoteSchemaWork(o: { readonly url: string; readonly token: string; readonly readyWithinMs?: number }): SchemaWork {
  const at = (path: string): string => new URL(path, o.url).toString();
  const ask = async (path: string, body: unknown): Promise<z.infer<typeof answerSchema>> => {
    let res: Response;
    try {
      res = await fetch(at(path), {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${o.token}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(WORK_TIMEOUT_MS),
      });
    } catch {
      throw new DomainError('UPSTREAM_FAILED', 'Changes to the structure of workspaces are not available for a moment. Try again.');
    }
    const answer: unknown = await res.json().catch(() => ({}));
    if (res.ok) return answerSchema.parse(answer);
    const said = refusalSchema.safeParse(answer);
    if (said.success && isCode(said.data.code) && said.data.code !== 'INTERNAL')
      throw new DomainError(said.data.code, said.data.message, said.data.details ?? {});
    throw new Error(`The schema service answered ${String(res.status)} to ${path}`);
  };
  return {
    async provision(tenantId, name) {
      await ask('/v1/provision', { tenantId, name });
    },
    async drop(tenantId) {
      await ask('/v1/drop', { tenantId });
    },
    blocked: async (tenantId, desired) => (await ask('/v1/blocked', { tenantId, desired })).blocked ?? [],
    async sync(tenantId, desired, options) {
      await ask('/v1/sync', { tenantId, desired, approveDestructive: options.approveDestructive });
    },
    async ready() {
      const until = Date.now() + (o.readyWithinMs ?? READY_TIMEOUT_MS);
      for (;;) {
        const res = await fetch(at('/health/ready'), { signal: AbortSignal.timeout(5000) }).catch(() => undefined);
        if (res?.ok === true) return;
        if (Date.now() > until) throw new Error(`The schema service at ${o.url} is not ready`);
        await sleep(500);
      }
    },
    close: () => Promise.resolve(),
  };
}
