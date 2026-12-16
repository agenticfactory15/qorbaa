import type { INestApplication } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { ErrorFilter } from './error-filter';
import { requestLog } from './request-log';

/** Request ids, request records and the global exception filter (D-300). main.ts and the test app both call this,
 *  first, so every response carries `x-request-id`. */
export function applyObservability(app: INestApplication): void {
  app.use(requestLog);
  app.useGlobalFilters(new ErrorFilter(app.get(HttpAdapterHost).httpAdapter));
}
