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
    this.log(e);
    void reply.status(500).send({ code: 'INTERNAL', message: 'Something went wrong; it has been logged' });
  }
}
