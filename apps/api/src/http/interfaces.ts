import { createHash } from 'node:crypto';
import { Controller, Get, Inject, Param, Res } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { parseBody } from '@ew/runtime/http';
import type { Platform } from '@ew/runtime/server';
import { interfaceKeySchema } from '@ew/shared/contracts';
import { PLATFORM } from './tokens';

const sourceOf = (text: string): string => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

/**
 * The page a published interface runs in (ADR 0051). The code is another developer's, so the page is
 * sandboxed into an origin of its own, runs only the signed script, and may load and send nothing:
 * records reach it only as messages from the app that shows it. It holds no customer data, so it
 * needs no session.
 */
@Controller('v1/interfaces')
export class InterfaceFrameController {
  constructor(@Inject(PLATFORM) private readonly p: Platform) {}

  @Get(':key/:version/frame')
  async frame(@Param('key') key: string, @Param('version') version: string, @Res() reply: FastifyReply): Promise<void> {
    const pkg = await this.p.interfaces.load(parseBody(interfaceKeySchema, key), parseBody(z.string().regex(/^\d+\.\d+\.\d+$/), version));
    // Neither may end its own element early, whatever text the package holds.
    const script = pkg.script.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
    const styles = pkg.styles.replace(/<\/(style)/gi, '<\\/$1');
    const csp = [
      'sandbox allow-scripts allow-forms',
      "default-src 'none'",
      `script-src ${sourceOf(script)}`,
      "style-src 'unsafe-inline'",
      // Pictures come as messages from the app, never from an address.
      'img-src data: blob:',
      "base-uri 'none'",
      "form-action 'none'",
      "frame-ancestors 'self'",
    ].join('; ');
    void reply.removeHeader('x-frame-options');
    await reply
      .headers({
        'content-security-policy': csp,
        'permissions-policy': 'camera=(), microphone=(), geolocation=(), clipboard-read=()',
        // A version never changes; pulling one stops new use, not screens that have it.
        'cache-control': 'public, max-age=86400',
      })
      .type('text/html; charset=utf-8')
      .send(
        `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Interface</title><style>${styles}</style></head><body><div id="root"></div><script>${script}</script></body></html>`,
      );
  }
}
