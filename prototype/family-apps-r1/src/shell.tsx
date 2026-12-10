// The real app inside the device. On the family's address it is the branded app: the header shows the family app's
// icon and name instead of Qorbaa's (MF2: fixed to the selected app), and optional modules the family hid leave the
// navigation only (SA2: the screens and their permissions are unchanged). Links are routed inside the prototype.
import { useEffect, useMemo, type MouseEvent } from 'react';
import { renderToStaticMarkup } from 'react-dom/server.browser';
import { Root } from '@web/Root';
import { AppIcon, Ring } from './ui';
import { addFor } from './relatives';
import { completion, get, go, note, OPTIONAL_MODULES, set, shown, useStore } from './store';

/** Where a real link goes in the prototype: some routes are the prototype's own screens. */
export function routeLink(href: string) {
  const path = href.replace(/^https?:\/\/[^/]+/, '');
  // Signing in from a real screen (Google, e-mail) is simulated.
  if (path.startsWith('/api/auth/') || path.startsWith('/signin') || path.startsWith('/sign-in')) {
    if (!get().signedIn) { set({ signedIn: true, account: true }); note('حُفظ الدخول (محاكاة Google أو البريد)'); }
    return go('real:/tree');
  }
  // The real import link opens the prototype's import stages; the real join opens the family search.
  if (path === '/import') return go('method');
  if (path === '/join') return go('family');
  go('real:' + path);
}

export function RealApp() {
  const s = useStore();
  const branded = s.host === 'family';
  const [path, search] = useMemo(() => { const i = s.path.indexOf('?'); return i < 0 ? [s.path, ''] : [s.path.slice(0, i), s.path.slice(i)]; }, [s.path]);
  const icon = useMemo(() => (shown(s).logoMode === 'upload' && shown(s).logo) || 'data:image/svg+xml;utf8,' + encodeURIComponent(renderToStaticMarkup(<AppIcon c={shown(s)} size={30} />)), [s.live, s.draft, s.previewing]);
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
      {s.signedIn && !s.previewing && s.journey !== 'B' && <nav className="r1-access" aria-label="من هذه الصفحة">
        <button type="button" className="cmp-chip" onClick={() => go('completion')}><Ring value={completion(s)} size={26} /><span>اكتمال بياناتك</span></button>
        <button type="button" onClick={() => go('relatives')}>أقاربي</button>
        {path === '/tree' && <><button type="button" onClick={() => go('person-card')}>بطاقة عمك خالد</button><button type="button" onClick={() => addFor('khaled', 'زوجة')}>＋ خانة فارغة: زوجة عمك خالد</button></>}
        {path === '/feed' && <button type="button" onClick={() => go('invite-list')}>ادعُ أقاربك</button>}
        {(s.member === 'admin' || s.member === 'founder') && (s.published || s.appChoice === 'general') && <button type="button" onClick={() => go(s.published ? 'console' : 'setup')}>{s.published ? 'إدارة التطبيق' : 'إدارة العائلة'}</button>}
        {s.push === 'revoked' && <button type="button" className="warn-chip" onClick={() => go('push-revoked')}>الإشعارات متوقفة</button>}
        {s.inviteCtx && !s.verified && <button type="button" className="warn-chip" onClick={() => go('general')}>دعوتك محفوظة</button>}
      </nav>}
      <Root key={s.path} path={path} search={search} />
    </div>
  );
}
