import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Post, Put, Query, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { parseBody } from '@ew/runtime/http';
import type { Platform } from '@ew/runtime/server';
import { connectorKeySchema } from '@ew/shared/contracts';
import { staffOf } from './session';
import { PLATFORM } from './tokens';

const reason = z.string().max(1000);
const code = z.string().regex(/^\d{6}$/, 'is a 6-digit code from your authenticator app');
const key = connectorKeySchema;
const version = z.string().regex(/^\d+\.\d+\.\d+$/, 'is a version like 1.2.0');
const strings = z.record(z.string().max(100), z.string().max(4000));
const settings = z.object({
  environment: z.string().max(40).optional(),
  fields: strings.optional(),
  secrets: strings.optional(),
  accessToken: z.string().max(4000).optional(),
});
const run = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('test') }),
  z.object({ kind: z.literal('action'), action: z.string().max(60), input: z.record(z.string().max(100), z.unknown()).default({}) }),
]);

/** Connectors in the console (ADR 0039): drafts, tests, publishing, review and OAuth apps. */
@Controller('v1/connectors')
export class ConnectorsController {
  constructor(@Inject(PLATFORM) private readonly p: Platform) {}

  private get c() {
    return this.p.consoleConnectors;
  }

  @Get()
  async list(@Req() req: FastifyRequest): Promise<unknown> {
    return { connectors: await this.c.list(await staffOf(this.p, req)) };
  }

  @Get('review')
  async review(@Req() req: FastifyRequest, @Query('status') status: string | undefined): Promise<unknown> {
    const s = parseBody(z.enum(['draft', 'waiting', 'approved', 'rejected', 'pulled']).default('waiting'), status);
    return { versions: await this.c.queue(await staffOf(this.p, req), s) };
  }

  @Post('check')
  @HttpCode(200)
  async check(@Req() req: FastifyRequest, @Body() body: unknown): Promise<unknown> {
    return this.c.check(await staffOf(this.p, req), parseBody(z.object({ definition: z.unknown() }), body).definition);
  }

  @Post('import')
  @HttpCode(200)
  async import(@Req() req: FastifyRequest, @Body() body: unknown): Promise<unknown> {
    const b = parseBody(
      z
        .object({
          text: z.string().min(1).max(5_000_000).optional(),
          url: z.url().optional(),
          select: z.array(z.string().max(60)).max(300).optional(),
        })
        .refine((x) => (x.text === undefined) !== (x.url === undefined), 'Give the description text or its address'),
      body,
    );
    const source = b.text !== undefined ? { text: b.text } : { url: b.url ?? '' };
    return this.c.import(await staffOf(this.p, req), source, b.select);
  }

  @Post('file')
  @HttpCode(200)
  async file(@Req() req: FastifyRequest, @Body() body: unknown): Promise<unknown> {
    const b = parseBody(z.object({ text: z.string().min(1).max(1_100_000) }), body);
    return { definition: this.c.readFile(await staffOf(this.p, req), b.text) };
  }

  @Post('drafts')
  @HttpCode(200)
  async saveDraft(@Req() req: FastifyRequest, @Body() body: unknown): Promise<unknown> {
    const b = parseBody(z.object({ definition: z.unknown(), reason }), body);
    return this.c.saveDraft(await staffOf(this.p, req), b.definition, b.reason);
  }

  @Get(':key')
  async one(@Req() req: FastifyRequest, @Param('key') k: string): Promise<unknown> {
    return this.c.connector(await staffOf(this.p, req), parseBody(key, k));
  }

  @Delete(':key/:version')
  @HttpCode(204)
  async deleteDraft(
    @Req() req: FastifyRequest,
    @Param('key') k: string,
    @Param('version') v: string,
    @Body() body: unknown,
  ): Promise<void> {
    await this.c.deleteDraft(
      await staffOf(this.p, req),
      parseBody(key, k),
      parseBody(version, v),
      parseBody(z.object({ reason }), body).reason,
    );
  }

  @Post(':key/:version/test')
  @HttpCode(200)
  async test(@Req() req: FastifyRequest, @Param('key') k: string, @Param('version') v: string, @Body() body: unknown): Promise<unknown> {
    const b = parseBody(z.object({ settings, run }), body);
    return this.c.test(await staffOf(this.p, req), parseBody(key, k), parseBody(version, v), b.settings, b.run);
  }

  @Post(':key/:version/:step')
  @HttpCode(204)
  async step(
    @Req() req: FastifyRequest,
    @Param('key') k: string,
    @Param('version') v: string,
    @Param('step') step: string,
    @Body() body: unknown,
  ): Promise<void> {
    const actor = await staffOf(this.p, req);
    const s = parseBody(z.enum(['publish', 'approve', 'reject', 'pull']), step);
    const ck = parseBody(key, k);
    const cv = parseBody(version, v);
    if (s === 'pull') {
      const b = parseBody(z.object({ reason, code }), body);
      await this.c.pull(actor, ck, cv, b.reason, b.code);
      return;
    }
    const r = parseBody(z.object({ reason }), body).reason;
    if (s === 'publish') await this.c.publish(actor, ck, cv, r);
    else if (s === 'approve') await this.c.approve(actor, ck, cv, r);
    else await this.c.reject(actor, ck, cv, r);
  }

  @Post(':key/feature')
  @HttpCode(204)
  async feature(@Req() req: FastifyRequest, @Param('key') k: string, @Body() body: unknown): Promise<void> {
    const b = parseBody(z.object({ featured: z.boolean(), reason }), body);
    await this.c.feature(await staffOf(this.p, req), parseBody(key, k), b.featured, b.reason);
  }

  @Put(':key/oauth-app')
  @HttpCode(204)
  async setApp(@Req() req: FastifyRequest, @Param('key') k: string, @Body() body: unknown): Promise<void> {
    const b = parseBody(
      z.object({ clientId: z.string().min(1).max(500), clientSecret: z.string().min(1).max(2000).optional(), reason }),
      body,
    );
    await this.c.setOauthApp(await staffOf(this.p, req), parseBody(key, k), b.clientId, b.clientSecret, b.reason);
  }

  @Delete(':key/oauth-app')
  @HttpCode(204)
  async removeApp(@Req() req: FastifyRequest, @Param('key') k: string, @Body() body: unknown): Promise<void> {
    await this.c.removeOauthApp(await staffOf(this.p, req), parseBody(key, k), parseBody(z.object({ reason }), body).reason);
  }
}
