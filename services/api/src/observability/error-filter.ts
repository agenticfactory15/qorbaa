import { type ArgumentsHost, Catch, HttpException, type LoggerService } from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import type { Request } from 'express';
import { currentWork } from './context';
import { log } from './log';
import { noteRoute } from './request-log';
import { scrubText } from './scrub';

// Global exception filter (D-300). Every server error (5xx, or anything that is not an HttpException) is recorded with
// its class, scrubbed message and stack, under the request's id, route, account and family, and sent to PostHog Error
// tracking. The response is left to Nest's own filter, so clients get exactly what they got before.

@Catch()
export class ErrorFilter extends BaseExceptionFilter {
  override catch(exception: unknown, host: ArgumentsHost): void {
    if (host.getType() === 'http') {
      noteRoute(host.switchToHttp().getRequest<Request>(), currentWork());
      const status = exception instanceof HttpException ? exception.getStatus() : statusOf(exception);
      const body = exception instanceof HttpException ? exception.getResponse() : null;
      const code = body && typeof body === 'object' ? (body as { error?: unknown }).error : null;
      const w = currentWork();
      if (w && typeof code === 'string' && /^[a-z_]{1,32}$/.test(code)) w.errorCode = code;
      if (status >= 500) log.error('unhandled_error', { status }, exception);
    } else log.error('unhandled_error', {}, exception);
    super.catch(exception, host);
  }
}

/** Errors that carry their own HTTP status (body-parser's, for example) keep it; anything else is a 500. */
function statusOf(e: unknown): number {
  const s = (e as { statusCode?: unknown; status?: unknown } | null)?.statusCode ?? (e as { status?: unknown } | null)?.status;
  return typeof s === 'number' && s >= 400 && s < 600 ? s : 500;
}

const NOISE = new Set(['RoutesResolver', 'RouterExplorer', 'InstanceLoader']);

/** Nest's own messages (and `new Logger(...)` in services) as structured records. The free text is scrubbed. */
export class NestLogBridge implements LoggerService {
  log(message: unknown, context?: string) { if (!NOISE.has(String(context))) log.info('nest_log', fields(message, context)); }
  warn(message: unknown, context?: string) { log.warn('nest_warn', fields(message, context)); }
  // BaseExceptionFilter reports an unknown error here too; the filter above has already sent it with its stack.
  error(message: unknown, _stack?: unknown, context?: string) { log.error('nest_error', fields(message, context)); }
  debug() { /* off in production */ }
  verbose() { /* off in production */ }
}

const fields = (message: unknown, context?: string) => ({
  nest_context: typeof context === 'string' && /^[A-Za-z]{1,40}$/.test(context) ? context.toLowerCase() : 'nest',
  msg: scrubText(message instanceof Error ? message.message : message, 200),
});
