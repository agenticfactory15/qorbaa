// The real app inside the device. On the family's address it is the branded app: the header shows the family app's
// icon and name instead of Qorbaa's (MF2: fixed to the selected app), and optional modules the family hid leave the
// navigation only (SA2: the screens and their permissions are unchanged). Links are routed inside the prototype.
import { useEffect, useMemo, type MouseEvent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server.browser';
import { Root } from '@web/Root';
import { AppIcon } from './ui';
import { get, go, note, OPTIONAL_MODULES, set, shown, useStore } from './store';

/** Where a real link goes in the prototype: some routes are the prototype's own screens. */
export function routeLink(href: string) {
  const s = get();
  const path = href.replace(/^https?:\/\/[^/]+/, '');
  // Member onboarding: reaching the app's home before eligibility is checked goes to the eligibility step first.
  if ((s.journey === 'C' || s.journey === 'D') && s.screen === 'real' && s.push !== 'bound' && s.push !== 'exception' && /^\/(tree|feed)?\/?$/.test(path) && s.signedIn) return go('eligibility');
  // Signing in (Google, e-mail): simulated; the member continues to the eligibility check in journeys C and D.
  if (path.startsWith('/api/auth/') || path.startsWith('/signin')) {
    set({ signedIn: true }); note('حُفظ الدخول (محاكاة Google أو البريد)');
    return s.journey === 'C' || s.journey === 'D' ? go('eligibility') : go('real:/tree');
  }
  // Founder: «استورد ملف العائلة» opens the prototype's file step, then the real import summary.
  if (path === '/import' && s.journey === 'A') return go('import-file');
  go('real:' + path);
}

export function RealApp() {
  const s = useStore();
  const branded = s.host === 'family';
  const [path, search] = useMemo(() => { const i = s.path.indexOf('?'); return i < 0 ? [s.path, ''] : [s.path.slice(0, i), s.path.slice(i)]; }, [s.path]);
  const icon = useMemo(() => shown(s).logo ?? 'data:image/svg+xml;utf8,' + encodeURIComponent(renderToStaticMarkup(<AppIcon c={shown(s)} size={30} />)), [s.live, s.draft, s.previewing]);
  const hide = shown(s).hidden.map(k => OPTIONAL_MODULES.find(m => m.key === k)?.href).filter(Boolean);
  const B = '.dev-screen .app-top .brand, .dev-screen main > header.brand';
  const css = branded ? `
    :is(${B}) > * { display: none; }
    :is(${B}) { background: url("${icon}") right center / 30px 30px no-repeat; padding-inline-start: 38px; min-height: 32px; display: flex; align-items: center; }
    :is(${B})::after { content: "${shown(s).short.replace(/"/g, '')}"; font-family: var(--font-display); font-size: 20px; color: var(--primary); }
    ${shown(s).brand === 'white' ? '.dev-screen .people-count { display: none; }' : ''}
    ${hide.map(h => `.dev-screen .bottom-nav a[href="${h}"], .dev-screen a[href="${h}"].nav-item { display: none; }`).join('\n')}` : '';
  // Real links stay inside the prototype.
  const onClick = (e: MouseEvent) => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    const href = a.getAttribute('href');
    if (!href || href.startsWith('#') || a.target === '_blank' || /^(mailto|tel|https:\/\/wa\.me)/.test(href)) { if (href?.startsWith('https://wa.me')) { e.preventDefault(); set({ banner: { title: 'واتساب', body: 'تُفتح نافذة المشاركة في واتساب (محاكاة)' } }); } return; }
    e.preventDefault();
    routeLink(href);
  };
  useEffect(() => { document.querySelector('.dev-scroll')?.scrollTo({ top: 0 }); }, [s.path]);
  return (
    <div onClickCapture={onClick} className={branded ? 'branded' : undefined}>
      {css && <style>{css}</style>}
      {s.previewing && <div className="preview-bar" role="status">معاينة بهوية المسودة، لم تُنشر بعد
        <button type="button" onClick={() => { set({ previewing: false, host: s.published ? 'family' : 'qorbaa', chrome: s.published ? 'standalone' : 'browser' }); go('wizard'); }}>عودة إلى التخصيص</button></div>}
      <Root key={s.path} path={path} search={search} />
    </div>
  );
}
