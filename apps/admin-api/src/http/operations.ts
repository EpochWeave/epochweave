import { Body, Controller, Get, HttpCode, Inject, Param, Post, Query, Req } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { parseBody } from '@ew/runtime/http';
import type { Platform } from '@ew/runtime/server';
import { staffOf } from './session';
import { PLATFORM } from './tokens';

const uuid = z.uuid();
const reason = z.string().max(1000);
const code = z.string().regex(/^\d{6}$/, 'is a 6-digit code from your authenticator app');
const withReason = z.object({ reason });
const withCode = z.object({ reason, code });

/** Customer accounts (ADR 0034): find one and help its owner back in. */
@Controller('v1/accounts')
export class AccountsController {
  constructor(@Inject(PLATFORM) private readonly p: Platform) {}

  @Get()
  async list(@Req() req: FastifyRequest, @Query('search') search: string | undefined): Promise<unknown> {
    return { accounts: await this.p.accounts.search(await staffOf(this.p, req), parseBody(z.string().max(120).optional(), search) ?? '') };
  }

  @Get(':id')
  async one(@Req() req: FastifyRequest, @Param('id') id: string): Promise<unknown> {
    return this.p.accounts.account(await staffOf(this.p, req), parseBody(uuid, id));
  }

  @Post(':id/end-sessions')
  @HttpCode(200)
  async endSessions(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    return this.p.accounts.endSessions(await staffOf(this.p, req), parseBody(uuid, id), parseBody(withReason, body).reason);
  }

  @Post(':id/send-reset')
  @HttpCode(200)
  async sendReset(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    return this.p.accounts.sendPasswordReset(await staffOf(this.p, req), parseBody(uuid, id), parseBody(withReason, body).reason);
  }

  @Post(':id/reset-two-factor')
  @HttpCode(200)
  async resetTwoFactor(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    const b = parseBody(withCode, body);
    return this.p.accounts.resetTwoFactor(await staffOf(this.p, req), parseBody(uuid, id), b.reason, b.code);
  }

  @Post(':id/lock')
  @HttpCode(200)
  async lock(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    const b = parseBody(withCode, body);
    return this.p.accounts.lock(await staffOf(this.p, req), parseBody(uuid, id), b.reason, b.code);
  }

  @Post(':id/unlock')
  @HttpCode(200)
  async unlock(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    return this.p.accounts.unlock(await staffOf(this.p, req), parseBody(uuid, id), parseBody(withReason, body).reason);
  }
}

/** A workspace's owners, changed at the business's request when no owner can (ADR 0034). */
@Controller('v1/clients/:id/ownership')
export class OwnershipController {
  constructor(@Inject(PLATFORM) private readonly p: Platform) {}

  @Get()
  async members(@Req() req: FastifyRequest, @Param('id') id: string): Promise<unknown> {
    return { members: await this.p.accounts.members(await staffOf(this.p, req), parseBody(uuid, id)) };
  }

  @Post()
  @HttpCode(204)
  async transfer(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: unknown): Promise<void> {
    const b = parseBody(z.object({ userId: uuid, demoteOthers: z.boolean(), reason, code }), body);
    await this.p.accounts.transferOwnership(await staffOf(this.p, req), parseBody(uuid, id), b, b.code);
  }
}

/** Switches, announcements and health (ADR 0034). */
@Controller('v1/platform')
export class PlatformController {
  constructor(@Inject(PLATFORM) private readonly p: Platform) {}

  @Get('switches')
  async switches(@Req() req: FastifyRequest): Promise<unknown> {
    return { switches: await this.p.operations.switches(await staffOf(this.p, req)) };
  }

  @Post('switches/:key')
  @HttpCode(200)
  async setSwitch(@Req() req: FastifyRequest, @Param('key') key: string, @Body() body: unknown): Promise<unknown> {
    const b = parseBody(z.object({ enabled: z.boolean(), reason, code: code.optional() }), body);
    return { switches: await this.p.operations.setSwitch(await staffOf(this.p, req), key, b.enabled, b.reason, b.code) };
  }

  @Post('switches/:key/workspaces/:tenantId')
  @HttpCode(200)
  async setWorkspaceSwitch(
    @Req() req: FastifyRequest,
    @Param('key') key: string,
    @Param('tenantId') tenantId: string,
    @Body() body: unknown,
  ): Promise<unknown> {
    const b = parseBody(z.object({ enabled: z.boolean().nullable(), reason }), body);
    return {
      switches: await this.p.operations.setWorkspaceSwitch(await staffOf(this.p, req), parseBody(uuid, tenantId), key, b.enabled, b.reason),
    };
  }

  @Get('announcements')
  async announcements(@Req() req: FastifyRequest): Promise<unknown> {
    return { announcements: await this.p.operations.announcements(await staffOf(this.p, req)) };
  }

  @Post('announcements')
  @HttpCode(201)
  async announce(@Req() req: FastifyRequest, @Body() body: unknown): Promise<unknown> {
    const b = parseBody(
      z.object({
        title: z.string().max(120),
        body: z.string().max(1000),
        tone: z.enum(['info', 'attention']),
        startsAt: z.string().max(40).optional(),
        endsAt: z.string().max(40).nullable().optional(),
        reason,
      }),
      body,
    );
    return { announcements: await this.p.operations.announce(await staffOf(this.p, req), b) };
  }

  @Post('announcements/:id/end')
  @HttpCode(200)
  async end(@Req() req: FastifyRequest, @Param('id') id: string, @Body() body: unknown): Promise<unknown> {
    return { announcements: await this.p.operations.endAnnouncement(await staffOf(this.p, req), id, parseBody(withReason, body).reason) };
  }

  @Get('health')
  async health(@Req() req: FastifyRequest): Promise<unknown> {
    return this.p.operations.health(await staffOf(this.p, req));
  }
}
