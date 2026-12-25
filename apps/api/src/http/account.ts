import { Body, Controller, Get, Headers, HttpCode, Inject, Ip, Param, Post, Req, Res } from '@nestjs/common';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { DomainError, isUuid } from '@ew/shared/utils';
import type { Platform } from '@ew/runtime/server';
import type { Session } from '@ew/platform/identity';
import type { ApiConfig } from '../config';
import { bearer } from './auth';
import { deliverSession } from './session-cookie';
import type { RateLimiter } from './rate-limit';
import { AUTH_LIMITER, CONFIG, PLATFORM } from './tokens';

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success)
    throw new DomainError('VALIDATION_FAILED', r.error.issues.map((i) => `${i.path.join('.') || '(body)'} ${i.message}`).join('; '));
  return r.data;
}

const code = z.string().min(6).max(20);
const tokenText = z.string().min(20).max(200);

/**
 * A person's own account security (ADR 0027): two-step sign-in, password reset, profile, sessions,
 * two-factor and single sign-on. These are not workspace commands, so agents and the AI cannot
 * reach them; agent tokens are not sessions and are refused here.
 */
@Controller('v1/auth')
export class AccountController {
  constructor(
    @Inject(PLATFORM) private readonly p: Platform,
    @Inject(AUTH_LIMITER) private readonly limiter: RateLimiter,
    @Inject(CONFIG) private readonly config: Pick<ApiConfig, 'WEB_URL'> & Partial<Pick<ApiConfig, 'COOKIE_SECURE'>>,
  ) {}

  private get secure(): boolean {
    return this.config.COOKIE_SECURE !== 'false';
  }

  private async session(auth: string | undefined, ua?: string): Promise<Session> {
    const s = await this.p.identity.authenticate(bearer(auth));
    if (ua !== undefined) await this.p.identity.noteSession(s.sessionId, ua);
    return s;
  }

  @Post('sign-in/mfa')
  @HttpCode(200)
  async signInMfa(
    @Body() body: unknown,
    @Ip() ip: string,
    @Headers('user-agent') ua: string | undefined,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    const b = parse(z.object({ challenge: tokenText, code }), body);
    await this.limiter.hit(`mfa:${ip}`);
    const r = await this.p.identity.completeMfa(b.challenge, b.code);
    await this.p.identity.noteSession(r.session.sessionId, ua);
    return deliverSession(req, reply, this.secure, r);
  }

  /** Always the same answer, so it does not reveal who has an account. */
  @Post('password-reset/request')
  @HttpCode(202)
  async requestReset(@Body() body: unknown, @Ip() ip: string): Promise<unknown> {
    const b = parse(z.object({ email: z.string().max(320) }), body);
    await this.limiter.hit(`reset:${ip}`);
    await this.limiter.hit(`reset:${b.email.trim().toLowerCase()}`);
    const r = await this.p.identity.requestPasswordReset(b.email);
    if (r) {
      const link = `${this.config.WEB_URL.replace(/\/$/, '')}/reset-password#token=${encodeURIComponent(r.token)}`;
      await this.p.mailer.send({
        to: r.user.email,
        subject: 'Reset your EpochWeave password',
        text: `Hello ${r.user.displayName},\n\nUse this link within an hour to choose a new password:\n${link}\n\nIf you did not ask for this, ignore this email; your password stays the same.\n`,
      });
    }
    return { sent: true };
  }

  @Post('password-reset/complete')
  @HttpCode(204)
  async completeReset(@Body() body: unknown, @Ip() ip: string): Promise<void> {
    const b = parse(z.object({ token: tokenText, password: z.string().max(256) }), body);
    await this.limiter.hit(`reset-complete:${ip}`);
    await this.p.identity.resetPassword(b.token, b.password);
  }

  @Get('account')
  async account(@Headers('authorization') auth: string | undefined, @Headers('user-agent') ua: string | undefined): Promise<unknown> {
    const s = await this.session(auth, ua);
    return this.p.identity.account(s.user.id);
  }

  @Post('account')
  @HttpCode(200)
  async rename(@Headers('authorization') auth: string | undefined, @Body() body: unknown): Promise<unknown> {
    const s = await this.session(auth);
    return {
      user: await this.p.identity.setDisplayName(s.user.id, parse(z.object({ displayName: z.string().max(200) }), body).displayName),
    };
  }

  @Post('account/password')
  @HttpCode(204)
  async password(@Headers('authorization') auth: string | undefined, @Body() body: unknown, @Ip() ip: string): Promise<void> {
    const s = await this.session(auth);
    await this.limiter.hit(`password:${s.user.id}:${ip}`);
    const b = parse(z.object({ current: z.string().max(256), password: z.string().max(256) }), body);
    await this.p.identity.changePassword(s.user.id, b.current, b.password, s.sessionId);
  }

  @Get('sessions')
  async sessions(@Headers('authorization') auth: string | undefined): Promise<unknown> {
    const s = await this.session(auth);
    return { sessions: (await this.p.identity.sessions(s.user.id)).map((x) => ({ ...x, current: x.id === s.sessionId })) };
  }

  @Post('sessions/end-others')
  @HttpCode(204)
  async endOthers(@Headers('authorization') auth: string | undefined): Promise<void> {
    const s = await this.session(auth);
    await this.p.identity.endOtherSessions(s.user.id, s.sessionId);
  }

  @Post('sessions/:id/end')
  @HttpCode(204)
  async endSession(@Headers('authorization') auth: string | undefined, @Param('id') id: string): Promise<void> {
    const s = await this.session(auth);
    if (!isUuid(id)) throw new DomainError('NOT_FOUND', 'No such session');
    await this.p.identity.endSession(s.user.id, id);
  }

  @Post('mfa/setup')
  @HttpCode(200)
  async mfaSetup(@Headers('authorization') auth: string | undefined): Promise<unknown> {
    const s = await this.session(auth);
    return this.p.identity.beginMfa(s.user.id);
  }

  @Post('mfa/enable')
  @HttpCode(200)
  async mfaEnable(@Headers('authorization') auth: string | undefined, @Body() body: unknown): Promise<unknown> {
    const s = await this.session(auth);
    await this.limiter.hit(`mfa-enable:${s.user.id}`);
    return this.p.identity.enableMfa(s.user.id, parse(z.object({ code }), body).code);
  }

  @Post('mfa/disable')
  @HttpCode(204)
  async mfaDisable(@Headers('authorization') auth: string | undefined, @Body() body: unknown): Promise<void> {
    const s = await this.session(auth);
    await this.limiter.hit(`mfa-disable:${s.user.id}`);
    const b = parse(z.object({ password: z.string().max(256), code }), body);
    await this.p.identity.disableMfa(s.user.id, b.password, b.code);
  }

  @Get('oidc/providers')
  providers(): unknown {
    return { providers: this.p.oidc?.providers() ?? [] };
  }

  @Post('oidc/:provider/start')
  @HttpCode(200)
  async oidcStart(@Param('provider') provider: string, @Body() body: unknown, @Ip() ip: string): Promise<unknown> {
    await this.limiter.hit(`sso:${ip}`);
    if (!this.p.oidc) throw new DomainError('NOT_FOUND', 'No such sign-on provider');
    return this.p.oidc.start(provider, parse(z.object({ returnTo: z.string().max(500).optional() }).optional(), body)?.returnTo);
  }

  @Post('oidc/:provider/callback')
  @HttpCode(200)
  async oidcCallback(
    @Param('provider') provider: string,
    @Body() body: unknown,
    @Ip() ip: string,
    @Headers('user-agent') ua: string | undefined,
    @Req() req: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<unknown> {
    await this.limiter.hit(`sso:${ip}`);
    if (!this.p.oidc) throw new DomainError('NOT_FOUND', 'No such sign-on provider');
    const b = parse(z.object({ code: z.string().min(1).max(2000), state: z.string().min(20).max(200) }), body);
    const done = await this.p.oidc.complete(provider, b.code, b.state);
    const r = await this.p.identity.signInExternal(done.identity);
    await this.p.identity.noteSession(r.session.sessionId, ua);
    return deliverSession(req, reply, this.secure, r, {
      created: r.created,
      ...(done.returnTo !== undefined ? { returnTo: done.returnTo } : {}),
    });
  }

  /** A signed-in person creates another workspace (e.g. after signing on for the first time). */
  @Post('workspaces')
  async createWorkspace(@Headers('authorization') auth: string | undefined, @Body() body: unknown): Promise<unknown> {
    const s = await this.session(auth);
    await this.limiter.hit(`workspace:${s.user.id}`);
    const m = await this.p.identity.createWorkspace(s.user, parse(z.object({ name: z.string().max(200) }), body).name);
    await this.p.access.settle();
    return m;
  }
}
