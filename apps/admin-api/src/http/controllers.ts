import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { can, CAPABILITIES, GRANT_HOURS, requireCapability, STAFF_ROLES, type Capability, type StaffActor } from '@ew/platform/staff';
import { refuseIfLimited, type RateLimitStore } from '@ew/platform/tenancy';
import { DomainError } from '@ew/shared/utils';
import type { Platform } from '@ew/runtime/server';
import type { AppConfig } from '../config';
import { clearSessionCookie, parseBody, readCookie, setSessionCookie } from '@ew/runtime/http';
import { COOKIE, consoleCookie, staffOf } from './session';
import { CONFIG, PLATFORM, SIGN_IN_LIMITER } from './tokens';

const uuid = z.uuid();
const moduleKey = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/);
const version = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
const reason = z.string().max(1000);
const code = z.string().regex(/^\d{6}$/, 'is a 6-digit code from your authenticator app');
const withReason = z.object({ reason });
const withCode = z.object({ reason, code });

/** Sign-in, invites, the session. The only routes that work without a session. */
@Controller('v1')
export class AuthController {
  constructor(
    @Inject(PLATFORM) private readonly p: Platform,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Inject(SIGN_IN_LIMITER) private readonly limits: RateLimitStore,
  ) {}

  private secure(): boolean {
    return this.config.COOKIE_SECURE === 'true';
  }

  private async limit(req: FastifyRequest): Promise<void> {
    refuseIfLimited(
      await this.limits.hit(`staff-sign-in:${req.ip}`, this.config.SIGN_IN_RATE_LIMIT, 60_000),
      'Too many attempts; wait a minute and try again',
    );
  }

  @Post('auth/sign-in')
  @HttpCode(200)
  async signIn(@Req() req: FastifyRequest, @Body() body: unknown): Promise<unknown> {
    await this.limit(req);
    const b = parseBody(z.object({ email: z.string().max(320), password: z.string().max(256) }), body);
    return this.p.staff.signIn(b.email, b.password);
  }

  @Post('auth/verify')
  @HttpCode(200)
  async verify(@Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply, @Body() body: unknown): Promise<unknown> {
    await this.limit(req);
    const b = parseBody(z.object({ challenge: z.string().max(200), code }), body);
    const r = await this.p.staff.verifySignIn(b.challenge, b.code, { ip: req.ip, userAgent: req.headers['user-agent'] ?? '' });
    setSessionCookie(reply, consoleCookie(this.secure()), r.token, r.session.expiresAt);
    return { staff: r.session.staff, expiresAt: r.session.expiresAt };
  }

  @Post('auth/sign-out')
  @HttpCode(204)
  async signOut(@Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply): Promise<void> {
    const token = readCookie(req, COOKIE);
    if (token !== undefined) await this.p.staff.signOut(token);
    clearSessionCookie(reply, consoleCookie(this.secure()));
  }

  /** The invite's details and the authenticator key to scan. The token travels in the body, never the address. */
  @Post('invites/details')
  @HttpCode(200)
  async invite(@Req() req: FastifyRequest, @Body() body: unknown): Promise<unknown> {
    await this.limit(req);
    return this.p.staff.inviteDetails(parseBody(z.object({ token: z.string().max(200) }), body).token);
  }

  @Post('invites/accept')
  @HttpCode(200)
  async accept(@Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply, @Body() body: unknown): Promise<unknown> {
    await this.limit(req);
    const b = parseBody(z.object({ token: z.string().max(200), password: z.string().max(256), code }), body);
    const r = await this.p.staff.acceptInvite(
      b.token,
      { password: b.password, code: b.code },
      { ip: req.ip, userAgent: req.headers['user-agent'] ?? '' },
    );
    setSessionCookie(reply, consoleCookie(this.secure()), r.token, r.session.expiresAt);
    return { staff: r.session.staff, expiresAt: r.session.expiresAt };
  }

  @Get('me')
  async me(@Req() req: FastifyRequest): Promise<unknown> {
    const a = await staffOf(this.p, req);
    const capabilities = (Object.keys(CAPABILITIES) as Capability[]).filter((c) => can(a.staff.roles, c));
    return { staff: a.staff, capabilities, roles: STAFF_ROLES, grantHours: GRANT_HOURS };
  }
}

/** Clients and support access. */
@Controller('v1/clients')
export class ClientsController {
  constructor(@Inject(PLATFORM) private readonly p: Platform) {}

  @Get()
  async list(@Req() req: FastifyRequest, @Query('search') search: string | undefined): Promise<unknown> {
    return { clients: await this.p.console.clients(await staffOf(this.p, req), parseBody(z.string().max(120).optional(), search) ?? '') };
  }

  @Get(':id')
  async one(@Req() req: FastifyRequest, @Param('id') id: string): Promise<unknown> {
    return this.p.console.client(await staffOf(this.p, req), parseBody(uuid, id));
  }

  @Post(':id/notes')
  @HttpCode(201)
  async note(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    return this.p.console.addNote(
      await staffOf(this.p, req),
      parseBody(uuid, id),
      parseBody(z.object({ body: z.string().max(4000) }), body).body,
    );
  }

  @Post(':id/suspend')
  @HttpCode(200)
  async suspend(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    const b = parseBody(withCode, body);
    return { client: await this.p.console.suspend(await staffOf(this.p, req), parseBody(uuid, id), b.reason, b.code) };
  }

  @Post(':id/restore')
  @HttpCode(200)
  async restore(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    return { client: await this.p.console.restore(await staffOf(this.p, req), parseBody(uuid, id), parseBody(withReason, body).reason) };
  }

  @Post(':id/access')
  @HttpCode(201)
  async access(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    const b = parseBody(z.object({ reason, hours: z.number().int() }), body);
    return { access: await this.p.console.requestAccess(await staffOf(this.p, req), parseBody(uuid, id), b) };
  }

  @Get(':id/setup')
  async setup(@Req() req: FastifyRequest, @Param('id') id: string): Promise<unknown> {
    return { setup: await this.p.console.setup(await staffOf(this.p, req), parseBody(uuid, id)) };
  }

  @Get(':id/runs')
  async runs(@Req() req: FastifyRequest, @Param('id') id: string, @Query('status') status: string | undefined): Promise<unknown> {
    const s = parseBody(z.enum(['failed', 'running', 'waiting', 'completed']).optional(), status);
    return { runs: await this.p.console.runs(await staffOf(this.p, req), parseBody(uuid, id), s) };
  }
}

/** The acting staff member's own support access. */
@Controller('v1/access')
export class AccessController {
  constructor(@Inject(PLATFORM) private readonly p: Platform) {}

  @Get('mine')
  async mine(@Req() req: FastifyRequest): Promise<unknown> {
    const a = await staffOf(this.p, req);
    requireCapability(a.staff.roles, 'support.access');
    return { access: await this.p.console.myAccess(a) };
  }
}

/** Module review and the catalog's featured list. */
@Controller('v1/modules')
export class ModulesController {
  constructor(@Inject(PLATFORM) private readonly p: Platform) {}

  @Get('review')
  async queue(@Req() req: FastifyRequest, @Query('status') status: string | undefined): Promise<unknown> {
    const s = parseBody(z.enum(['waiting', 'approved', 'rejected', 'pulled', 'featured']).optional(), status) ?? 'waiting';
    return { versions: await this.p.console.queue(await staffOf(this.p, req), s) };
  }

  @Get(':key/:version')
  async version(@Req() req: FastifyRequest, @Param('key') key: string, @Param('version') v: string): Promise<unknown> {
    return this.p.console.version(await staffOf(this.p, req), parseBody(moduleKey, key), parseBody(version, v));
  }

  @Post(':key/:version/:action')
  @HttpCode(204)
  async review(
    @Req() req: FastifyRequest,
    @Param('key') key: string,
    @Param('version') v: string,
    @Param('action') action: string,
    @Body() body: unknown,
  ): Promise<void> {
    const a = await staffOf(this.p, req);
    const k = parseBody(moduleKey, key);
    const ver = parseBody(version, v);
    if (action === 'approve') await this.p.console.approve(a, k, ver, parseBody(withReason, body).reason);
    else if (action === 'reject') await this.p.console.reject(a, k, ver, parseBody(withReason, body).reason);
    else if (action === 'pull') {
      const b = parseBody(withCode, body);
      await this.p.console.pull(a, k, ver, b.reason, b.code);
    } else throw new DomainError('NOT_FOUND', 'Approve, reject or pull');
  }

  @Post(':key/feature')
  @HttpCode(204)
  async feature(@Req() req: FastifyRequest, @Param('key') key: string, @Body() body: unknown): Promise<void> {
    const b = parseBody(z.object({ featured: z.boolean(), reason }), body);
    await this.p.console.feature(await staffOf(this.p, req), parseBody(moduleKey, key), b.featured, b.reason);
  }
}

/** Publishers of the marketplace. */
@Controller('v1/publishers')
export class PublishersController {
  constructor(@Inject(PLATFORM) private readonly p: Platform) {}

  @Get()
  async list(@Req() req: FastifyRequest): Promise<unknown> {
    return { publishers: await this.p.console.publishers(await staffOf(this.p, req)) };
  }

  @Get(':id')
  async one(@Req() req: FastifyRequest, @Param('id') id: string): Promise<unknown> {
    return this.p.console.publisher(await staffOf(this.p, req), parseBody(uuid, id));
  }

  @Post()
  @HttpCode(201)
  async invite(@Req() req: FastifyRequest, @Body() body: unknown): Promise<unknown> {
    const b = parseBody(z.object({ name: z.string().max(200), ownerEmail: z.string().max(320), reason }), body);
    return { publisher: await this.p.console.invitePublisher(await staffOf(this.p, req), b) };
  }

  @Post(':id/:action')
  @HttpCode(200)
  async change(
    @Req() req: FastifyRequest,
    @Param('id') id: string,
    @Param('action') action: string,
    @Body() body: unknown,
  ): Promise<unknown> {
    const a = await staffOf(this.p, req);
    const pid = parseBody(uuid, id);
    if (action === 'endorse') return { publisher: await this.p.console.endorse(a, pid, parseBody(withReason, body).reason) };
    if (action === 'unverify') return { publisher: await this.p.console.unverify(a, pid, parseBody(withReason, body).reason) };
    if (action === 'restore') return { publisher: await this.p.console.restorePublisher(a, pid, parseBody(withReason, body).reason) };
    if (action === 'suspend') {
      const b = parseBody(withCode, body);
      return { publisher: await this.p.console.suspendPublisher(a, pid, b.reason, b.code) };
    }
    throw new DomainError('NOT_FOUND', 'Endorse, unverify, suspend or restore');
  }

  @Post(':id/keys/:keyId/revoke')
  @HttpCode(204)
  async revoke(@Req() req: FastifyRequest, @Param('id') id: string, @Param('keyId') keyId: string, @Body() body: unknown): Promise<void> {
    const b = parseBody(withCode, body);
    await this.p.console.revokeKey(
      await staffOf(this.p, req),
      parseBody(uuid, id),
      parseBody(z.string().regex(/^[0-9a-f]{16}$/), keyId),
      b.reason,
      b.code,
    );
  }
}

/** Staff of the console (owners only). Every change asks for a fresh authenticator code. */
@Controller('v1/staff')
export class StaffController {
  constructor(
    @Inject(PLATFORM) private readonly p: Platform,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  private link(token: string): string {
    // In the fragment: it never reaches a server log.
    return `${this.config.ADMIN_WEB_URL.replace(/\/$/, '')}/invite#${token}`;
  }

  private async confirmed(req: FastifyRequest, body: unknown): Promise<{ actor: StaffActor; reason: string }> {
    const actor = await staffOf(this.p, req);
    requireCapability(actor.staff.roles, 'staff.manage');
    const b = parseBody(z.object({ reason, code }).loose(), body);
    await this.p.staff.confirmCode(actor.staff.id, b.code);
    return { actor, reason: b.reason };
  }

  @Get()
  async list(@Req() req: FastifyRequest): Promise<unknown> {
    return { staff: await this.p.staff.list(await staffOf(this.p, req)) };
  }

  @Post()
  @HttpCode(201)
  async invite(@Req() req: FastifyRequest, @Body() body: unknown): Promise<unknown> {
    const { actor, reason: why } = await this.confirmed(req, body);
    const b = parseBody(
      z.object({ email: z.string().max(320), name: z.string().max(120), roles: z.array(z.string()).max(4) }).loose(),
      body,
    );
    const r = await this.p.staff.invite(actor, { email: b.email, name: b.name, roles: b.roles, reason: why });
    return { staff: r.staff, inviteLink: this.link(r.inviteToken) };
  }

  @Post(':id/roles')
  @HttpCode(200)
  async roles(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    const { actor, reason: why } = await this.confirmed(req, body);
    const b = parseBody(z.object({ roles: z.array(z.string()).max(4) }).loose(), body);
    return { staff: await this.p.staff.setRoles(actor, parseBody(uuid, id), b.roles, why) };
  }

  @Post(':id/suspend')
  @HttpCode(200)
  async suspend(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    const { actor, reason: why } = await this.confirmed(req, body);
    return { staff: await this.p.staff.suspend(actor, parseBody(uuid, id), why) };
  }

  @Post(':id/restore')
  @HttpCode(200)
  async restore(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    const { actor, reason: why } = await this.confirmed(req, body);
    const r = await this.p.staff.restore(actor, parseBody(uuid, id), why);
    return { staff: r.staff, inviteLink: this.link(r.inviteToken) };
  }

  @Post(':id/reset-two-factor')
  @HttpCode(200)
  async reset(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    const { actor, reason: why } = await this.confirmed(req, body);
    const r = await this.p.staff.resetTwoFactor(actor, parseBody(uuid, id), why);
    return { staff: r.staff, inviteLink: this.link(r.inviteToken) };
  }
}

const logFilter = z.object({
  staff: z.uuid().optional(),
  workspace: z.uuid().optional(),
  action: z.string().max(80).optional(),
  target: z.string().max(200).optional(),
  before: z.coerce.number().int().min(1).optional(),
});

@Controller('v1/log')
export class LogController {
  constructor(@Inject(PLATFORM) private readonly p: Platform) {}

  @Get()
  async list(@Req() req: FastifyRequest, @Query() q: unknown): Promise<unknown> {
    const f = parseBody(logFilter, q);
    return {
      entries: await this.p.console.log(await staffOf(this.p, req), {
        ...(f.staff ? { staffId: f.staff } : {}),
        ...(f.workspace ? { tenantId: f.workspace } : {}),
        ...(f.action ? { action: f.action } : {}),
        ...(f.target ? { targetId: f.target } : {}),
        ...(f.before ? { before: f.before } : {}),
        limit: 100,
      }),
    };
  }

  @Get('export')
  async csv(@Req() req: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply, @Query() q: unknown): Promise<string> {
    const f = parseBody(logFilter, q);
    const text = await this.p.console.logCsv(await staffOf(this.p, req), {
      ...(f.staff ? { staffId: f.staff } : {}),
      ...(f.workspace ? { tenantId: f.workspace } : {}),
      ...(f.action ? { action: f.action } : {}),
    });
    void reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="staff-log.csv"');
    return text;
  }

  @Get('verify')
  async verify(@Req() req: FastifyRequest): Promise<unknown> {
    return this.p.console.verifyLog(await staffOf(this.p, req));
  }
}

@Controller('health')
export class HealthController {
  @Get()
  health(): unknown {
    return { ok: true };
  }
}
