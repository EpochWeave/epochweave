import { Body, Controller, Get, Headers, HttpCode, Inject, Ip, Param, Post, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { parseBody } from '@ew/runtime/http';
import type { Platform } from '@ew/runtime/server';
import { bearer } from './auth';
import type { RateLimiter } from './rate-limit';
import { AUTH_LIMITER, PLATFORM } from './tokens';

/**
 * The module marketplace's registry (ADR 0030). Publishing uses a publishing token (made by a
 * publisher's member), never a session; everything else is a signed-in person managing their
 * publishers' keys, tokens and versions. Review and inviting publishers are staff work in the
 * operator console (ADR 0031), never here. Not workspace commands: no workspace, agent or the AI
 * can publish.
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
    return { publishers: await this.p.marketplace.myPublishers(id) };
  }

  /** Upload a signed package (`ew-module publish`), with a publishing token. */
  @Post('packages')
  @HttpCode(201)
  async publish(@Headers('authorization') auth: string | undefined, @Req() req: FastifyRequest, @Ip() ip: string): Promise<unknown> {
    await this.limiter.hit(`publish:${ip}`);
    await this.p.switches.require('publishing');
    return this.p.marketplace.publish(bearer(auth), (req as { rawBody?: string }).rawBody ?? '');
  }

  /** Upload a signed connector package (`ew connector publish`), with a publishing token (ADR 0039). */
  @Post('connectors')
  @HttpCode(201)
  async publishConnector(
    @Headers('authorization') auth: string | undefined,
    @Req() req: FastifyRequest,
    @Ip() ip: string,
  ): Promise<unknown> {
    await this.limiter.hit(`publish:${ip}`);
    await this.p.switches.require('publishing');
    return this.p.connectorRegistry.publish(bearer(auth), (req as { rawBody?: string }).rawBody ?? '');
  }

  /** Upload a signed interface package (`ew-module interface publish`), with a publishing token (ADR 0051). */
  @Post('interfaces')
  @HttpCode(201)
  async publishInterface(
    @Headers('authorization') auth: string | undefined,
    @Req() req: FastifyRequest,
    @Ip() ip: string,
  ): Promise<unknown> {
    await this.limiter.hit(`publish:${ip}`);
    await this.p.switches.require('publishing');
    return this.p.interfaces.publish(bearer(auth), (req as { rawBody?: string }).rawBody ?? '');
  }

  @Get('versions/mine')
  async myVersions(@Headers('authorization') auth: string | undefined): Promise<unknown> {
    return { versions: await this.p.marketplace.myVersions(await this.user(auth)) };
  }

  @Post('publishers/:id/keys')
  @HttpCode(201)
  async addKey(@Headers('authorization') auth: string | undefined, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    return this.p.marketplace.addKey(await this.user(auth), id, parseBody(z.object({ publicKey: z.string().max(2000) }), body).publicKey);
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
    return this.p.marketplace.createToken(await this.user(auth), id, parseBody(z.object({ name: z.string().max(80) }), body).name);
  }
}
