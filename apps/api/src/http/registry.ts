import { Body, Controller, Get, Headers, HttpCode, Inject, Ip, Param, Post, Query, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { DomainError } from '@ew/shared/utils';
import type { Platform } from '@ew/runtime/server';
import { bearer } from './auth';
import type { RateLimiter } from './rate-limit';
import { AUTH_LIMITER, PLATFORM } from './tokens';

function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success)
    throw new DomainError('VALIDATION_FAILED', r.error.issues.map((i) => `${i.path.join('.') || '(body)'} ${i.message}`).join('; '));
  return r.data;
}

const moduleKey = z.string().regex(/^[a-z][a-z0-9-]{1,39}$/);
const version = z.string().regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);
const status = z.enum(['waiting', 'approved', 'rejected', 'pulled']);

/**
 * The module marketplace's registry (ADR 0030). Publishing uses a publishing token (made by a
 * publisher's member), never a session; everything else is a signed-in person: publishers manage
 * their keys, tokens and versions, reviewers (named by the operator) review. Not workspace
 * commands: no workspace, agent or the AI can publish or review.
 */
@Controller('v1/registry')
export class RegistryController {
  constructor(
    @Inject(PLATFORM) private readonly p: Platform,
    @Inject(AUTH_LIMITER) private readonly limiter: RateLimiter,
  ) {}

  private async user(auth: string | undefined): Promise<string> {
    return (await this.p.identity.authenticate(bearer(auth))).user.id;
  }

  /** The registry's public key: what platforms trust to install marketplace packages. */
  @Get('key')
  key(): unknown {
    return { publicKey: this.p.marketplace.publicKey() ?? null };
  }

  /** What the signed-in person can do here. */
  @Get('me')
  async me(@Headers('authorization') auth: string | undefined): Promise<unknown> {
    const id = await this.user(auth);
    return { reviewer: await this.p.marketplace.isReviewer(id), publishers: await this.p.marketplace.myPublishers(id) };
  }

  /** Upload a signed package (`ew-module publish`), with a publishing token. */
  @Post('packages')
  @HttpCode(201)
  async publish(@Headers('authorization') auth: string | undefined, @Req() req: FastifyRequest, @Ip() ip: string): Promise<unknown> {
    await this.limiter.hit(`publish:${ip}`);
    return this.p.marketplace.publish(bearer(auth), (req as { rawBody?: string }).rawBody ?? '');
  }

  @Get('versions/mine')
  async myVersions(@Headers('authorization') auth: string | undefined): Promise<unknown> {
    return { versions: await this.p.marketplace.myVersions(await this.user(auth)) };
  }

  @Post('publishers')
  @HttpCode(201)
  async createPublisher(@Headers('authorization') auth: string | undefined, @Body() body: unknown): Promise<unknown> {
    const b = parse(z.object({ name: z.string().max(200), ownerEmail: z.string().max(320), verified: z.boolean().optional() }), body);
    return this.p.marketplace.createPublisher(await this.user(auth), b);
  }

  @Post('publishers/:id/keys')
  @HttpCode(201)
  async addKey(@Headers('authorization') auth: string | undefined, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    return this.p.marketplace.addKey(await this.user(auth), id, parse(z.object({ publicKey: z.string().max(2000) }), body).publicKey);
  }

  @Post('publishers/:id/keys/:keyId/revoke')
  @HttpCode(204)
  async revokeKey(
    @Headers('authorization') auth: string | undefined,
    @Param('id') id: string,
    @Param('keyId') keyId: string,
  ): Promise<void> {
    await this.p.marketplace.revokeKey(await this.user(auth), id, keyId);
  }

  @Post('publishers/:id/tokens')
  @HttpCode(201)
  async createToken(@Headers('authorization') auth: string | undefined, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    return this.p.marketplace.createToken(await this.user(auth), id, parse(z.object({ name: z.string().max(80) }), body).name);
  }

  @Get('review')
  async queue(@Headers('authorization') auth: string | undefined, @Query('status') s: string | undefined): Promise<unknown> {
    return { versions: await this.p.marketplace.queue(await this.user(auth), parse(status.optional(), s) ?? 'waiting') };
  }

  @Post('review/:key/:version/:action')
  @HttpCode(204)
  async review(
    @Headers('authorization') auth: string | undefined,
    @Param('key') key: string,
    @Param('version') v: string,
    @Param('action') action: string,
    @Body() body: unknown,
  ): Promise<void> {
    const reviewer = await this.user(auth);
    parse(moduleKey, key);
    parse(version, v);
    const reason = parse(z.object({ reason: z.string().max(1000).optional() }).optional(), body)?.reason ?? '';
    if (action === 'approve') await this.p.marketplace.approve(reviewer, key, v);
    else if (action === 'reject') await this.p.marketplace.reject(reviewer, key, v, reason);
    else if (action === 'pull') await this.p.marketplace.pull(reviewer, key, v, reason);
    else throw new DomainError('NOT_FOUND', 'Approve, reject or pull');
  }
}
