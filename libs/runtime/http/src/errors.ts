import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { DomainError } from '@ew/shared/utils';

interface ErrorAnswer {
  readonly status: number;
  readonly body: { readonly code: string; readonly message: string; readonly details?: Readonly<Record<string, unknown>> };
}

/** One error shape for every endpoint: { code, message, details? }. Internal errors never leak. */
export function errorAnswer(e: unknown, log: (e: unknown) => void): ErrorAnswer {
  if (e instanceof DomainError) {
    const details = Object.keys(e.details).length > 0 ? { details: e.details } : {};
    return { status: e.httpStatus, body: { code: e.code, message: e.message, ...details } };
  }
  if (e instanceof HttpException)
    return { status: e.getStatus(), body: { code: e.getStatus() === 404 ? 'NOT_FOUND' : 'BAD_REQUEST', message: e.message } };
  const refused = refusedByServer(e);
  if (refused) return { status: refused.status, body: { code: 'BAD_REQUEST', message: refused.message } };
  log(e);
  return { status: 500, body: { code: 'INTERNAL', message: 'Something went wrong; it has been logged' } };
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  constructor(private readonly log: (e: unknown) => void) {}

  catch(e: unknown, host: ArgumentsHost): void {
    const reply = host.switchToHttp().getResponse<FastifyReply>();
    const { status, body } = errorAnswer(e, this.log);
    const retry = body.details?.['retryAfterSeconds'];
    if (body.code === 'RATE_LIMITED' && typeof retry === 'number') void reply.header('retry-after', String(retry));
    void reply.status(status).send(body);
  }
}

/** A request the web server itself could not take, such as a body that is broken or too large: the caller's to put right. */
function refusedByServer(e: unknown): { readonly status: number; readonly message: string } | undefined {
  if (!(e instanceof Error) || !('statusCode' in e) || typeof e.statusCode !== 'number') return undefined;
  return e.statusCode >= 400 && e.statusCode < 500 ? { status: e.statusCode, message: e.message } : undefined;
}
