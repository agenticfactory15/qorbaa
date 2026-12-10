// Android registration spans native permission and network calls; old-session work must not
// delay a new session or use its result.
type EnableResult = 'on' | 'denied' | 'error';
type Slot<T> = { pending?: Promise<T> };
type Generation = { tail: Promise<void>; enable: Slot<EnableResult>; sync: Slot<void>; abort: AbortController };
const createGeneration = (): Generation => ({ tail: Promise.resolve(), enable: {}, sync: {}, abort: new AbortController() });
let current = createGeneration();
let mutations = 0;
const inactive = new AbortController();
inactive.abort();

export function changesAndroidSession(method: string, path: string): boolean {
  if (method === 'DELETE') return /^\/api\/auth\/sessions\/[^/]+$/.test(path);
  if (method === 'GET') return path === '/api/auth/google/callback';
  return method === 'POST' && (
    ['/api/auth/login', '/api/auth/logout', '/api/auth/password/reset', '/api/auth/google/android/redeem',
      '/api/join/start', '/api/join/answer'].includes(path) || /^\/api\/invites\/[^/]+\/verify$/.test(path)
  );
}

export function beginAndroidSessionChange(): () => void {
  mutations++;
  invalidateAndroidPushSession();
  return () => { mutations--; };
}

export function invalidateAndroidPushSession(): void {
  const prior = current;
  current = createGeneration();
  prior.abort.abort();
}

export function androidPushSignal(): AbortSignal {
  return mutations ? inactive.signal : current.abort.signal;
}

function enqueue<T>(generation: Generation, slot: Slot<T>, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  if (slot.pending) return slot.pending;
  const result = generation.tail.then(() => run(generation.abort.signal));
  generation.tail = result.then(() => undefined, () => undefined);
  slot.pending = result;
  const clear = () => { if (slot.pending === result) delete slot.pending; };
  void result.then(clear, clear);
  return result;
}
export const runAndroidPushEnable = (run: (signal: AbortSignal) => Promise<EnableResult>) => mutations ? Promise.resolve<EnableResult>('error') : enqueue(current, current.enable, run);
export const runAndroidPushSync = (run: (signal: AbortSignal) => Promise<void>) => mutations ? Promise.resolve() : enqueue(current, current.sync, run);
