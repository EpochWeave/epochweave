import { Body, Controller, Get, Header, HttpCode, Inject, Ip, Param, Post } from '@nestjs/common';
import { z } from 'zod';
import { parseBody } from '@ew/runtime/http';
import type { Platform } from '@ew/runtime/server';
import { interfaceAnswers, type PublicPage } from '@ew/shared/contracts';
import type { RateLimiter } from './rate-limit';
import { PAGE_READS, PAGE_SENDS, PAGE_TOTAL, PLATFORM } from './tokens';

const address = z.string().regex(/^[a-z0-9-]{8,80}$/);
/** Everything one visitor may send at once, as text. */
const MOST = 40_000;
const answer = z.union([
  z.string().max(10_000),
  z.boolean(),
  z.number(),
  z.null(),
  z.array(z.string().max(200)).max(50),
  z.object({ amount: z.string().max(40), currency: z.string().max(3) }).strict(),
]);
const filled = z
  .object({
    id: z.uuid(),
    values: z.record(z.string().max(64), answer).refine((v) => JSON.stringify(v).length <= MOST, 'That is too much to send at once'),
    /** A box people do not see. Programs that fill in every box fill in this one. */
    website: z.string().max(500).optional(),
  })
  .strict();
const sent = z.object({ id: z.uuid(), ...interfaceAnswers }).strict();

/** Pages that need no sign-in (ADR 0056). Every request counts against its sender, and each page has a limit of its own. */
@Controller('v1/public')
export class PublicPageController {
  constructor(
    @Inject(PLATFORM) private readonly p: Platform,
    @Inject(PAGE_READS) private readonly reads: RateLimiter,
    @Inject(PAGE_SENDS) private readonly sends: RateLimiter,
    @Inject(PAGE_TOTAL) private readonly total: RateLimiter,
  ) {}

  @Get(':address')
  @Header('cache-control', 'no-store')
  @Header('x-robots-tag', 'noindex')
  async open(@Param('address') at: string, @Ip() ip: string): Promise<PublicPage> {
    await this.reads.hit(`page:${ip}`);
    return this.p.publicPages.open(parseBody(address, at));
  }

  @Post(':address/pictures')
  @HttpCode(200)
  async pictures(@Param('address') at: string, @Body() body: unknown, @Ip() ip: string): Promise<{ files: unknown }> {
    await this.reads.hit(`page:${ip}`);
    const { records } = parseBody(z.object({ records: z.array(z.uuid()).max(100) }).strict(), body);
    return { files: await this.p.publicPages.pictures(parseBody(address, at), records) };
  }

  @Post(':address/form')
  @HttpCode(200)
  async form(@Param('address') at: string, @Body() body: unknown, @Ip() ip: string): Promise<{ sent: true }> {
    const page = await this.maySend(at, ip);
    const { id, values, website } = parseBody(filled, body);
    // The program is told it worked, so that it does not try again without the box.
    if (website !== undefined && website !== '') return { sent: true };
    return this.p.publicPages.submit(page, id, values);
  }

  @Post(':address/send')
  @HttpCode(200)
  async send(@Param('address') at: string, @Body() body: unknown, @Ip() ip: string): Promise<{ sent: true; total: number }> {
    const page = await this.maySend(at, ip);
    return this.p.publicPages.send(page, parseBody(sent, body));
  }

  private async maySend(at: string, ip: string): Promise<string> {
    const page = parseBody(address, at);
    await this.sends.hit(`send:${ip}`);
    await this.total.hit(`sends:${page}`);
    return page;
  }
}
