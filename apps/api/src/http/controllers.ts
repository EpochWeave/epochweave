import { PassThrough, Readable } from 'node:stream';
import { Body, Controller, Get, Headers, HttpCode, Inject, Ip, Param, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { sql } from 'kysely';
import type { CommandContext } from '@ew/platform/commands';
import { DomainError, isUuid } from '@ew/shared/utils';
import { errorAnswer, parseBody } from '@ew/runtime/http';
import { exportFiles, type Platform } from '@ew/runtime/server';
import { bearer, workspaceContext } from './auth';
import { publicErrors, runGraphql } from './graphql-limits';
import { mcpGuide, refusalText } from './mcp-guide';
import type { CommandLimits, RateLimiter } from './rate-limit';
import { deliverSession, forgetSession } from './session-cookie';
import { AUTH_LIMITER, COMMAND_LIMITS, CONFIG, ERROR_LOG, PLATFORM } from './tokens';
import type { AppConfig } from '../config';

const signUpBody = z.object({
  email: z.string().max(320),
  password: z.string().max(256),
  displayName: z.string().max(120),
  workspaceName: z.string().max(200),
});
const signInBody = z.object({ email: z.string().max(320), password: z.string().max(256) });

const joinBody = z.object({
  token: z.string().min(20).max(200),
  displayName: z.string().max(120),
  password: z.string().max(200),
});

const HEARTBEAT_MS = 15_000;

@Controller('v1/auth')
export class AuthController {
  constructor(
    @Inject(PLATFORM) private readonly p: Platform,
    @Inject(AUTH_LIMITER) private readonly limiter: RateLimiter,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  private get secure(): boolean {
    return this.config.COOKIE_SECURE !== 'false';
  }

  @Post('sign-up')
  async signUp(
    @Body() body: unknown,
    @Ip() ip: string,
    @Headers('user-agent') ua: string | undefined,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    await this.limiter.hit(`sign-up:${ip}`);
    await this.p.switches.require('signups');
    const r = await this.p.identity.signUp(parseBody(signUpBody, body));
    await this.p.identity.noteSession(r.session.sessionId, ua);
    await this.p.access.settle();
    return deliverSession(req, reply, this.secure, r, { workspaceId: r.tenantId });
  }

  @Post('sign-in')
  @HttpCode(200)
  async signIn(
    @Body() body: unknown,
    @Ip() ip: string,
    @Headers('user-agent') ua: string | undefined,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    const b = parseBody(signInBody, body);
    await this.limiter.hit(`sign-in:${ip}:${b.email.trim().toLowerCase()}`);
    const r = await this.p.identity.signIn(b.email, b.password);
    // With two-factor sign-in on, the password only opens a challenge (POST sign-in/mfa).
    if ('challenge' in r) return { mfaRequired: true, challenge: r.challenge };
    await this.p.identity.noteSession(r.session.sessionId, ua);
    return deliverSession(req, reply, this.secure, r);
  }

  /** What an invitation link is for, before anyone signs in: the workspace and the invited address. */
  @Get('invitations/:token')
  async invitation(@Param('token') token: string, @Ip() ip: string): Promise<unknown> {
    await this.limiter.hit(`invitation:${ip}`);
    return this.p.identity.previewInvitation(parseBody(z.string().min(20).max(200), token));
  }

  /**
   * Join from an invitation with a new login for the invited address. The invitation is the
   * permission, so this works when public sign-up is off (ADR 0043).
   */
  @Post('invitations/join')
  async join(
    @Body() body: unknown,
    @Ip() ip: string,
    @Headers('user-agent') ua: string | undefined,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    await this.limiter.hit(`join:${ip}`);
    const r = await this.p.identity.joinByInvitation(parseBody(joinBody, body));
    await this.p.identity.noteSession(r.session.sessionId, ua);
    await this.p.access.settle();
    return deliverSession(req, reply, this.secure, r, { workspaceId: r.tenantId });
  }

  @Post('invitations/accept')
  @HttpCode(200)
  async accept(@Headers('authorization') auth: string | undefined, @Body() body: unknown): Promise<unknown> {
    const s = await this.p.identity.authenticate(bearer(auth));
    const m = await this.p.identity.acceptInvitation(parseBody(z.object({ token: z.string().min(20).max(200) }), body).token, s.user);
    await this.p.access.settle();
    return m;
  }

  @Post('sign-out')
  @HttpCode(204)
  async signOut(@Headers('authorization') auth: string | undefined, @Res({ passthrough: true }) reply: FastifyReply): Promise<void> {
    forgetSession(reply, this.secure);
    await this.p.identity.signOut(bearer(auth));
  }

  @Get('me')
  async me(@Headers('authorization') auth: string | undefined): Promise<unknown> {
    const s = await this.p.identity.authenticate(bearer(auth));
    return { user: s.user, workspaces: await this.p.identity.workspaces(s.user.id) };
  }
}

/** Notices from EpochWeave for every signed-in person, such as planned maintenance (ADR 0034). */
@Controller('v1/announcements')
export class AnnouncementsController {
  constructor(@Inject(PLATFORM) private readonly p: Platform) {}

  @Get()
  async live(@Headers('authorization') auth: string | undefined): Promise<unknown> {
    await this.p.identity.authenticate(bearer(auth));
    return { announcements: await this.p.announcements.live(new Date()) };
  }
}

@Controller('v1/workspaces/:workspaceId')
export class WorkspaceController {
  constructor(
    @Inject(PLATFORM) private readonly p: Platform,
    @Inject(COMMAND_LIMITS) private readonly limits: CommandLimits,
    @Inject(AUTH_LIMITER) private readonly heavy: RateLimiter,
    @Inject(ERROR_LOG) private readonly log: (e: unknown) => void,
  ) {}

  /** Every command from outside goes through the limits first (ADR 0028). */
  private async run(ctx: CommandContext, name: string, input: unknown): Promise<unknown> {
    await this.limits.check(ctx, name);
    return this.p.bus.execute(ctx, name, input);
  }

  /** REST: every command at POST /v1/workspaces/:id/commands/<name>. */
  @Post('commands/:name')
  @HttpCode(200)
  async command(
    @Param('workspaceId') id: string,
    @Param('name') name: string,
    @Headers('authorization') auth: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    const { ctx } = await workspaceContext(this.p, auth, id);
    const limit = await this.limits.check(ctx, name);
    if (limit) {
      void reply.header('ratelimit-limit', String(limit.limit));
      void reply.header('ratelimit-remaining', String(limit.remaining));
      void reply.header('ratelimit-reset', String(limit.resetSeconds));
    }
    return { result: await this.p.bus.execute(ctx, name, body ?? {}) };
  }

  /**
   * The same, for commands that take a while: a line of JSON for each { part } it says on the way, then
   * { result } or { error }. It runs to the end also when nobody is listening any more.
   */
  @Post('commands/:name/live')
  async live(
    @Param('workspaceId') id: string,
    @Param('name') name: string,
    @Headers('authorization') auth: string | undefined,
    @Body() body: unknown,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const { ctx } = await workspaceContext(this.p, auth, id);
    await this.limits.check(ctx, name);
    const lines = new PassThrough();
    lines.on('error', () => undefined);
    const say = (line: Readonly<Record<string, unknown>>): void => {
      if (!lines.destroyed) lines.write(`${JSON.stringify(line)}\n`);
    };
    // Something passes now and then, so that nothing on the way takes long work for a lost connection.
    const beat = setInterval(() => {
      if (!lines.destroyed) lines.write('\n');
    }, HEARTBEAT_MS);
    void this.p.bus
      .execute(
        {
          ...ctx,
          progress: (part) => {
            say({ part });
          },
        },
        name,
        body ?? {},
      )
      .then(
        (result) => {
          say({ result });
        },
        (e: unknown) => {
          say({ error: errorAnswer(e, this.log).body });
        },
      )
      .finally(() => {
        clearInterval(beat);
        lines.end();
      });
    await reply.header('content-type', 'application/x-ndjson; charset=utf-8').header('cache-control', 'no-store').send(lines);
  }

  @Get('openapi.json')
  openApi(): Record<string, unknown> {
    return this.p.openApi;
  }

  /**
   * Everything in the workspace as one JSON file (ADR 0034). Owners only, signed in as themselves
   * (not agents); at most a few a minute per person.
   */
  @Get('export')
  async export(
    @Param('workspaceId') id: string,
    @Headers('authorization') auth: string | undefined,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const ctx = await this.ownerExporting(id, auth);
    const day = new Date().toISOString().slice(0, 10);
    await reply
      .header('content-type', 'application/json; charset=utf-8')
      .header('content-disposition', `attachment; filename="epochweave-export-${day}.json"`)
      .send(Readable.from(this.p.lifecycle.export(ctx)));
  }

  /** Every file of the workspace's records as one ZIP. Owners only, like the export of its data. */
  @Get('export/files')
  async exportFiles(
    @Param('workspaceId') id: string,
    @Headers('authorization') auth: string | undefined,
    @Res() reply: FastifyReply,
  ): Promise<void> {
    const ctx = await this.ownerExporting(id, auth);
    const zip = await exportFiles(
      { files: this.p.files, records: this.p.records, models: async (t) => (await this.p.workspace(t)).models },
      ctx,
    );
    await reply
      .header('content-type', 'application/zip')
      .header('content-disposition', `attachment; filename="epochweave-files-${new Date().toISOString().slice(0, 10)}.zip"`)
      .send(zip);
  }

  private async ownerExporting(id: string, auth: string | undefined): Promise<CommandContext> {
    const { ctx } = await workspaceContext(this.p, auth, id);
    if (ctx.actor.type !== 'user' || (await this.p.identity.roleIn(id, ctx.actor.id)) !== 'owner')
      throw new DomainError('FORBIDDEN', 'Only the workspace’s owners can export all of its data');
    await this.heavy.hit(`export:${ctx.actor.id}`);
    return ctx;
  }

  /** GraphQL over the workspace's generated schema. Reads and writes go through the command bus. */
  @Post('graphql')
  @HttpCode(200)
  async graphql(
    @Param('workspaceId') id: string,
    @Headers('authorization') auth: string | undefined,
    @Body() body: unknown,
  ): Promise<unknown> {
    const { ctx } = await workspaceContext(this.p, auth, id);
    const req = parseBody(
      z.object({
        query: z.string().max(100_000),
        variables: z.record(z.string(), z.unknown()).optional(),
        operationName: z.string().max(200).optional(),
      }),
      body,
    );
    const ws = await this.p.workspace(id);
    const flatten = (r: unknown): unknown => {
      if (r === null || typeof r !== 'object') return r;
      const rec = r as { id: string; version: number; createdAt: string; updatedAt: string; values: Record<string, unknown> };
      return { ...rec.values, id: rec.id, version: rec.version, createdAt: rec.createdAt, updatedAt: rec.updatedAt };
    };
    const rootValue: Record<string, unknown> = {
      executeCommand: (args: { name: string; input: unknown }) => this.run(ctx, args.name, args.input),
    };
    for (const [field, q] of Object.entries(ws.graphql.queries)) {
      rootValue[field] =
        q.kind === 'get'
          ? async (args: { id: string }) => {
              try {
                return flatten(await this.run(ctx, 'records.get', { object: q.object, id: args.id }));
              } catch (e) {
                if (e instanceof DomainError && e.code === 'NOT_FOUND') return null;
                throw e;
              }
            }
          : async (args: { limit?: number; after?: string }) => {
              const page = (await this.run(ctx, 'records.list', { object: q.object, ...args })) as {
                records: unknown[];
                next?: string;
              };
              return { records: page.records.map(flatten), pageInfo: { next: page.next ?? null } };
            };
    }
    const out = await runGraphql({
      schema: ws.graphql.schema,
      source: req.query,
      rootValue,
      variableValues: req.variables ?? null,
      operationName: req.operationName ?? null,
    });
    return {
      ...(out.data !== undefined ? { data: out.data } : {}),
      ...(out.errors ? { errors: publicErrors(out.errors, this.log) } : {}),
    };
  }

  /** MCP (Streamable HTTP, JSON responses): the same commands, as tools for AI clients. */
  @Post('mcp')
  @HttpCode(200)
  async mcp(
    @Param('workspaceId') id: string,
    @Headers('authorization') auth: string | undefined,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: FastifyReply,
  ): Promise<unknown> {
    const { ctx } = await workspaceContext(this.p, auth, id);
    const msg = parseBody(
      z.object({
        jsonrpc: z.literal('2.0'),
        id: z.union([z.string(), z.number()]).optional(),
        method: z.string(),
        params: z.record(z.string(), z.unknown()).optional(),
      }),
      body,
    );
    if (msg.method.startsWith('notifications/')) {
      res.status(202);
      return;
    }
    const reply = (result: unknown): unknown => ({ jsonrpc: '2.0', id: msg.id ?? null, result });
    switch (msg.method) {
      case 'initialize':
        return reply({
          protocolVersion: '2025-06-18',
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: 'epochweave', version: '1.0.0' },
          instructions: mcpGuide(await this.p.mcpTools(ctx.access)),
        });
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: await this.p.mcpTools(ctx.access) });
      case 'tools/call':
        return reply(await this.callTool(ctx, msg.params ?? {}));
      default:
        return { jsonrpc: '2.0', id: msg.id ?? null, error: { code: -32601, message: `Unknown method ${msg.method}` } };
    }
  }

  /** Clients ask whether the server also sends messages by itself. It does not, and this is how the protocol says so. */
  @Get('mcp')
  @HttpCode(405)
  mcpStream(@Res({ passthrough: true }) res: FastifyReply): void {
    res.header('allow', 'POST');
  }

  private async callTool(ctx: CommandContext, params: Record<string, unknown>): Promise<unknown> {
    const name = typeof params['name'] === 'string' ? params['name'] : '';
    try {
      const result = await this.run(ctx, name.replace(/_/g, '.'), params['arguments'] ?? {});
      return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: { result } };
    } catch (e) {
      if (e instanceof DomainError) return { isError: true, content: [{ type: 'text', text: refusalText(e) }] };
      throw e;
    }
  }
}

/**
 * Webhook triggers: anyone may call, but only a request signed with the workflow's secret
 * starts a run. See WorkflowTriggers.receive for the headers.
 */
@Controller('v1/hooks')
export class HookController {
  constructor(
    @Inject(PLATFORM) private readonly p: Platform,
    @Inject(AUTH_LIMITER) private readonly limiter: RateLimiter,
  ) {}

  /**
   * Connector triggers (ADR 0038): the address is the secret; the connector may also check a
   * signature. A check such as a URL challenge is answered with what the connector says.
   */
  @Post('connectors/:workspaceId/:token')
  async connector(
    @Param('workspaceId') workspaceId: string,
    @Param('token') token: string,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
    @Ip() ip: string,
  ): Promise<unknown> {
    if (!isUuid(workspaceId) || !/^ct_[A-Za-z0-9_-]{20,64}$/.test(token)) throw new DomainError('NOT_FOUND', 'No such webhook');
    const headers = Object.fromEntries(
      Object.entries(req.headers).flatMap(([k, v]) => (typeof v === 'string' ? [[k, v]] : Array.isArray(v) ? [[k, v.join(', ')]] : [])),
    );
    try {
      const r = await this.p.triggers.receiveConnector(workspaceId, token, headers, (req as { rawBody?: string }).rawBody ?? '');
      if (r.respond !== undefined) {
        void reply.status(200);
        return r.respond;
      }
      void reply.status(202);
      return { started: r.started, repeated: r.repeated };
    } catch (e) {
      if (e instanceof DomainError && (e.code === 'UNAUTHENTICATED' || e.code === 'NOT_FOUND')) await this.limiter.hit(`hook:${ip}`);
      throw e;
    }
  }

  @Post(':workspaceId/:path')
  @HttpCode(202)
  async receive(
    @Param('workspaceId') workspaceId: string,
    @Param('path') path: string,
    @Headers('x-ew-timestamp') timestamp: string | undefined,
    @Headers('x-ew-signature') signature: string | undefined,
    @Headers('x-ew-delivery') delivery: string | undefined,
    @Req() req: FastifyRequest,
    @Ip() ip: string,
  ): Promise<unknown> {
    if (!isUuid(workspaceId) || !/^[a-z0-9-]{3,60}$/.test(path)) throw new DomainError('NOT_FOUND', 'No such webhook');
    // Failed signatures count against the caller, like failed sign-ins.
    try {
      return await this.p.triggers.receive(
        workspaceId,
        path,
        {
          ...(timestamp !== undefined ? { timestamp } : {}),
          ...(signature !== undefined ? { signature } : {}),
          ...(delivery !== undefined ? { delivery } : {}),
        },
        (req as { rawBody?: string }).rawBody ?? '',
      );
    } catch (e) {
      if (e instanceof DomainError && e.code === 'UNAUTHENTICATED') await this.limiter.hit(`hook:${ip}`);
      throw e;
    }
  }
}

@Controller('health')
export class HealthController {
  constructor(@Inject(PLATFORM) private readonly p: Platform) {}

  @Get('live')
  live(): { status: string } {
    return { status: 'ok' };
  }

  @Get('ready')
  async ready(): Promise<{ status: string }> {
    await sql`SELECT 1`.execute(this.p.db.appDb);
    return { status: 'ok' };
  }
}
