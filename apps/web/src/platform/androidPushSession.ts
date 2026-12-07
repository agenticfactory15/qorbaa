// Android registration spans native permission and network calls; old-session work must not
// delay a new session or use its result.
type EnableResult = 'on' | 'denied' | 'error';
type Slot<T> = { pending?: Promise<T> };
type Generation = { tail: Promise<void>; enable: Slot<EnableResult>; sync: Slot<void>; abort: AbortController };
const createGeneration = (): Generation => ({ tail: Promise.resolve(), enable: {}, sync: {}, abort: new AbortController() });
let current = createGeneration();

export function invalidateAndroidPushSession(): void {
  const prior = current;
  current = createGeneration();
  prior.abort.abort();
}

export function androidPushSignal(): AbortSignal {
  return current.abort.signal;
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
export const runAndroidPushEnable = (run: (signal: AbortSignal) => Promise<EnableResult>) => enqueue(current, current.enable, run);
export const runAndroidPushSync = (run: (signal: AbortSignal) => Promise<void>) => enqueue(current, current.sync, run);
