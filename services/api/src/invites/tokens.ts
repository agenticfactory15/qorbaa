import { createHash, randomBytes } from 'node:crypto';

/** 256-bit random token for links and sessions; only its SHA-256 is stored. */
export const newToken = (): string => randomBytes(32).toString('base64url');
export const hashToken = (t: string): string => createHash('sha256').update(t).digest('hex');
export const looksLikeToken = (t: string): boolean => /^[A-Za-z0-9_-]{43}$/.test(t);
