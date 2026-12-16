import { useEffect } from 'react';

/**
 * #68-18: leaving a page with unsent writing asks first, so a long message is not lost to a stray tap. Nothing is
 * stored on the device: a request for help or a memory may be private, and drafts kept on a shared phone would not be.
 */
let guards = 0;
/** True while a page guards unsent writing: links then leave through the browser, which asks first (frame/SoftNav). */
export const leaveGuarded = () => guards > 0;

export function useLeaveGuard(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const on = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    addEventListener('beforeunload', on);
    guards++;
    return () => { removeEventListener('beforeunload', on); guards--; };
  }, [dirty]);
}
