import { useEffect, useState, type ReactNode } from 'react';
import { appIntentKept } from './founding';

/**
 * Owner's study (D-295 (1), item 2): is the family app the next step here? Yes with `?intent=app`, and also when the founder
 * kept the intent with the family (an unpublished app draft), whatever path brought him back (the tree, the menu). Renders
 * nothing for the moment it takes to ask.
 */
export function AppNext({ intent, children }: { intent?: 'app'; children: (app: boolean) => ReactNode }) {
  const [kept, setKept] = useState<boolean | null>(intent === 'app' ? true : null);
  useEffect(() => {
    if (intent === 'app') return;
    let live = true;
    void appIntentKept().then(g => { if (live) setKept(!!g); });
    return () => { live = false; };
  }, [intent]);
  return kept === null ? null : <>{children(kept)}</>;
}
