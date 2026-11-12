import { App } from './App';
import { InviteFlow } from './invite/InviteFlow';

/** The only routes so far: /i/<token> is a personal invitation (UX-SPEC §8.1); everything else is the welcome screen. */
export function Root({ path = window.location.pathname }: { path?: string }) {
  const m = /^\/i\/([A-Za-z0-9_-]+)\/?$/.exec(path);
  return m ? <InviteFlow token={m[1]!} /> : <App />;
}
