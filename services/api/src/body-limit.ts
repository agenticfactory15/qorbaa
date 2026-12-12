import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';

/**
 * Production report 2026-12-12: the default JSON limit (100 KB) refused family-app drafts carrying an uploaded logo, which the
 * wizard accepts up to 512 KB (a data URL of at most 700,000 characters, see FamilyAppsService.sanitizeBranding). 1 MB covers
 * that draft; the edge still caps /api/* at 2 MB and imports keep their own route.
 */
export const JSON_BODY_LIMIT = '1mb';

export function applyBodyLimits(app: INestApplication): void {
  (app as NestExpressApplication).useBodyParser('json', { limit: JSON_BODY_LIMIT });
}
