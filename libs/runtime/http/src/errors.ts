import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { DomainError } from '@ew/shared/utils';

/** One error shape for every endpoint: { code, message, details? }. Internal errors never leak. */
@Catch()
export class ErrorFilter implements ExceptionFilter {
  constructor(private readonly log: (e: unknown) => void) {}

  catch(e: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    if (e instanceof DomainError) {
      const details = Object.keys(e.details).length > 0 ? { details: e.details } : {};
      const retry = e.details['retryAfterSeconds'];
      if (e.code === 'RATE_LIMITED' && typeof retry === 'number') void reply.header('retry-after', String(retry));
      void reply.status(e.httpStatus).send({ code: e.code, message: e.message, ...details });
      return;
    }
    if (e instanceof HttpException) {
      void reply.status(e.getStatus()).send({ code: e.getStatus() === 404 ? 'NOT_FOUND' : 'BAD_REQUEST', message: e.message });
      return;
    }
    const refused = refusedByServer(e);
    if (refused) {
      void reply.status(refused.status).send({ code: 'BAD_REQUEST', message: refused.message });
      return;
    }
    this.log(e);
    void reply.status(500).send({ code: 'INTERNAL', message: 'Something went wrong; it has been logged' });
  }
}

/** A request the web server itself could not take, such as a body that is broken or too large: the caller's to put right. */
function refusedByServer(e: unknown): { readonly status: number; readonly message: string } | undefined {
  if (!(e instanceof Error) || !('statusCode' in e) || typeof e.statusCode !== 'number') return undefined;
  return e.statusCode >= 400 && e.statusCode < 500 ? { status: e.statusCode, message: e.message } : undefined;
}
