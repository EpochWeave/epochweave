import { createServer, type IncomingMessage, type Server } from 'node:http';
import { z } from 'zod';
import { tableSpecSchema } from '@ew/platform/data';
import { bearerMatches } from '@ew/runtime/http';
import { DomainError, isDomainError, toError } from '@ew/shared/utils';
import type { SchemaWork } from './schema-work';

const MAX_BODY_BYTES = 8 * 1024 * 1024;
const tenantId = z.uuid();
const provisionInput = z.object({ tenantId, name: z.string().min(1).max(200) }).strict();
const dropInput = z.object({ tenantId }).strict();
const blockedInput = z.object({ tenantId, desired: z.array(tableSpecSchema).max(2000) }).strict();
const syncInput = blockedInput.extend({ approveDestructive: z.boolean() }).strict();

export interface SchemaServiceOptions {
  readonly work: SchemaWork;
  /** What callers prove they are one of the platform's own processes with. */
  readonly token: string;
  readonly ready: () => boolean;
  readonly log: (level: 'info' | 'error', entry: Readonly<Record<string, unknown>>, message: string) => void;
}

async function bodyOf(req: IncomingMessage): Promise<unknown> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of req as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > MAX_BODY_BYTES) throw new DomainError('VALIDATION_FAILED', 'Too large');
    parts.push(part);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString('utf8')) as unknown;
  } catch {
    throw new DomainError('VALIDATION_FAILED', 'Not JSON');
  }
}

/**
 * The one process that signs in as the owner of the tables (ADR 0052). It takes no SQL: only which
 * workspace to make or remove, and which tables one needs, by names and types it checks. It plans the
 * statements itself.
 */
export function schemaService(o: SchemaServiceOptions): Server {
  const { work } = o;
  const actions: Readonly<Record<string, (body: unknown) => Promise<unknown>>> = {
    '/v1/provision': async (b) => {
      const i = provisionInput.parse(b);
      await work.provision(i.tenantId, i.name);
    },
    '/v1/drop': async (b) => {
      await work.drop(dropInput.parse(b).tenantId);
    },
    '/v1/blocked': async (b) => {
      const i = blockedInput.parse(b);
      return { blocked: await work.blocked(i.tenantId, i.desired) };
    },
    '/v1/sync': async (b) => {
      const i = syncInput.parse(b);
      await work.sync(i.tenantId, i.desired, { approveDestructive: i.approveDestructive });
    },
  };
  const answer = async (req: IncomingMessage): Promise<{ status: number; body: unknown }> => {
    const path = (req.url ?? '/').split('?')[0] ?? '/';
    if (path === '/health/live') return { status: 200, body: { status: 'ok' } };
    if (path === '/health/ready') return o.ready() ? { status: 200, body: { status: 'ok' } } : { status: 503, body: { status: 'waiting' } };
    if (!bearerMatches(req.headers.authorization, o.token))
      return { status: 401, body: { code: 'UNAUTHENTICATED', message: 'Not allowed' } };
    const act = req.method === 'POST' && Object.hasOwn(actions, path) ? actions[path] : undefined;
    if (!act) return { status: 404, body: { code: 'NOT_FOUND', message: 'Nothing here' } };
    if (!o.ready()) return { status: 503, body: { code: 'NOT_CONFIGURED', message: 'Not ready yet' } };
    const started = Date.now();
    const body = await bodyOf(req);
    const about = z.object({ tenantId }).safeParse(body);
    try {
      const out = await act(body);
      if (path !== '/v1/blocked') o.log('info', { path, tenantId: about.data?.tenantId, ms: Date.now() - started }, 'schema work');
      return { status: 200, body: out ?? {} };
    } catch (e) {
      if (e instanceof z.ZodError)
        return {
          status: 422,
          body: { code: 'VALIDATION_FAILED', message: 'Not something a workspace’s tables can be', details: { issues: e.issues } },
        };
      if (isDomainError(e)) return { status: e.httpStatus, body: e.toJSON() };
      o.log('error', { path, tenantId: about.data?.tenantId, err: toError(e) }, 'schema work failed');
      return { status: 500, body: { code: 'INTERNAL', message: 'Something went wrong' } };
    }
  };
  return createServer((req, res) => {
    const send = (status: number, body: unknown): void => {
      res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify(body));
    };
    answer(req).then(
      (a) => {
        send(a.status, a.body);
      },
      (e: unknown) => {
        if (isDomainError(e)) send(e.httpStatus, e.toJSON());
        else {
          o.log('error', { err: toError(e) }, 'request failed');
          send(500, { code: 'INTERNAL', message: 'Something went wrong' });
        }
      },
    );
  });
}
