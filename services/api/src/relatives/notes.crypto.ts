import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Field-level encryption for private notes (NFR-022). AES-256-GCM with a 32-byte key from NOTES_KEY (base64).
// Without the key nobody can read a note, database administrators included. In development and tests a fixed
// throwaway key is used; production refuses to start without a real one.

const DEV_KEY = Buffer.alloc(32, 7);

export function notesKey(env = process.env): Buffer {
  if (env.NOTES_KEY) {
    const k = Buffer.from(env.NOTES_KEY, 'base64');
    if (k.length !== 32) throw new Error('NOTES_KEY must be 32 bytes, base64');
    return k;
  }
  if (env.NODE_ENV === 'production') throw new Error('NOTES_KEY is required in production');
  return DEV_KEY;
}

export function seal(text: string, key = notesKey()): { ciphertext: Buffer; iv: Buffer; tag: Buffer } {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return { ciphertext, iv, tag: c.getAuthTag() };
}

export function open(s: { ciphertext: Buffer; iv: Buffer; tag: Buffer }, key = notesKey()): string {
  const d = createDecipheriv('aes-256-gcm', key, s.iv);
  d.setAuthTag(s.tag);
  return Buffer.concat([d.update(s.ciphertext), d.final()]).toString('utf8');
}
