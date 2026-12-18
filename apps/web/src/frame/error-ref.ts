// The error number shown to the member (D-311). A server error carries the number the server derived from its
// request id (`x-error-ref`), the same number on the server's log and error records in PostHog. An error in the app
// itself gets a new random number, sent with its `$exception`. Either way one search in PostHog finds it. The number
// holds no personal data: «Q-» and six letters and digits easy to read on a phone.

export const ERROR_REF_PATTERN = /^Q-[2-9A-HJKMNP-TV-Z]{6}$/;
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTVWXYZ';

export function newErrorRef(random: (n: number) => number = n => Math.floor(Math.random() * n)): string {
  let out = '';
  for (let i = 0; i < 6; i++) out += ALPHABET[random(ALPHABET.length)];
  return `Q-${out}`;
}

type Listener = (ref: string | null) => void;
let current: string | null = null;
const listeners = new Set<Listener>();

/** Shows the number (newest wins) until the member closes it. */
export function showErrorRef(ref: string): void {
  if (!ERROR_REF_PATTERN.test(ref)) return;
  current = ref;
  for (const l of listeners) l(current);
}
export function dismissErrorRef(): void { current = null; for (const l of listeners) l(null); }
export function currentErrorRef(): string | null { return current; }
export function onErrorRef(l: Listener): () => void { listeners.add(l); return () => { listeners.delete(l); }; }
