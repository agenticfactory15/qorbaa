import { createHash } from 'node:crypto';

// The error number a member can read out (D-311). It is a short, fixed function of the request id, so the server
// never has to remember it: the same id always gives the same number, and PostHog finds the request by either.
// It carries no personal data: only letters and digits that are easy to read on a phone (no I, L, O, U, 0, 1).

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

export function errorRef(requestId: string): string {
  const bytes = createHash('sha256').update(`ref:${requestId}`).digest();
  let out = '';
  for (let i = 0; i < 6; i++) out += ALPHABET[bytes[i]! % ALPHABET.length];
  return `Q-${out}`;
}

export const ERROR_REF_PATTERN = /^Q-[2-9A-HJKMNP-TV-Z]{6}$/;
