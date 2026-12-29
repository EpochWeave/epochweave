import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { parseBody } from '@ew/runtime/http';
import type { Platform } from '@ew/runtime/server';
import { interfaceKeySchema } from '@ew/shared/contracts';
import { staffOf } from './session';
import { PLATFORM } from './tokens';

/** Interfaces in the console (ADR 0051): review of developers' uploads. */
@Controller('v1/interfaces')
export class InterfacesController {
  constructor(@Inject(PLATFORM) private readonly p: Platform) {}

  @Get()
  async queue(@Req() req: FastifyRequest, @Query('status') status: string | undefined): Promise<unknown> {
    const s = parseBody(z.enum(['waiting', 'approved', 'rejected', 'pulled']).default('waiting'), status);
    return { versions: await this.p.consoleInterfaces.queue(await staffOf(this.p, req), s) };
  }

  @Post(':key/:version/:step')
  @HttpCode(204)
  async step(
    @Req() req: FastifyRequest,
    @Param('key') key: string,
    @Param('version') version: string,
    @Param('step') step: string,
    @Body() body: unknown,
  ): Promise<void> {
    await this.p.consoleInterfaces.review(
      await staffOf(this.p, req),
      parseBody(z.enum(['approve', 'reject', 'pull']), step),
      parseBody(interfaceKeySchema, key),
      parseBody(z.string().regex(/^\d+\.\d+\.\d+$/), version),
      parseBody(z.object({ reason: z.string().max(1000) }), body).reason,
    );
  }
}
