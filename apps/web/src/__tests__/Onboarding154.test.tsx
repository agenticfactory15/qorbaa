import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';
import { FamilySetupPage } from '../governance/FamilySetup';

// #154 onboarding, synthetic data (D-057).
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const family = (over: object = {}) => ({ id: 'f1', kind: 'family', name: 'الاصطناعي', generations: 3, founder: null, stats: { total: 12, alive: 9, deceased: 3, men: 7, women: 5, registered: 1, cities: [] }, about: null, parent: null, subgroups: [], ...over });
function api(o: { saved?: boolean; invite?: boolean; total?: number; version?: number }) {
  return vi.fn((u: string) => {
    const url = String(u);
    if (url.endsWith('/api/auth/me')) return reply({ signedIn: true, password: o.saved ? { email: 'x@example.test', emailVerified: true } : null, google: false });
    if (url.includes('/api/tree/focus/me')) return reply({ person: { id: 'p1', familyId: 'f1' } });
    if (url.endsWith('/api/groups/f1')) return reply(family({ stats: { ...family().stats, total: o.total ?? 12 } }));
    if (url.includes('family/share')) return reply({ suggestedSlug: 'Example', invite: o.invite ? { slug: 'Example', link: 'https://qurba.test/f/Example', text: 'ندعوك https://qurba.test/f/Example' } : null, canEdit: true, about: null, publishedAbout: false, aboutUpToDate: false });
    if (url.includes('/api/governance/families/f1')) return reply({ family: 'f1', name: 'الاصطناعي', mode: 'flexible', modeLabel: 'مرنة', version: o.version ?? 0, rules: {}, canEdit: true, templates: {} });
    return reply({ available: true });
  });
}

describe('«عائلتك جاهزة للبداية» (#154 §5)', () => {
  it('reads each line from the services: what is done and what is left, none of it required', async () => {
    vi.stubGlobal('fetch', api({ saved: false, invite: false, total: 2 }));
    render(<FamilySetupPage />);
    expect(await screen.findByRole('heading', { name: 'تجهيز العائلة' })).toBeTruthy();
    expect(screen.getByText(/أنجزت ٠ من ٥/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'احفظ دخولك' }).getAttribute('href')).toBe('/account');
    expect(screen.getByText('تعمل الآن بالنمط «مرنة». غيّره متى شئت، أو اتركه.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'أنشئ رابط دعوة العائلة' }));
    expect(await screen.findByLabelText('اسم رابط العائلة')).toBeTruthy();
  });

  it('reads «عائلتك جاهزة للبداية» once sign-in, people and the invite are done', async () => {
    vi.stubGlobal('fetch', api({ saved: true, invite: true, total: 12, version: 1 }));
    render(<FamilySetupPage />);
    expect(await screen.findByRole('heading', { name: 'عائلتك جاهزة للبداية' })).toBeTruthy();
    expect(screen.getByText(/أنجزت ٤ من ٥/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'شارك الدعوة' })).toBeTruthy();
  });
});

describe('the family invitation (#154 §2)', () => {
  it('shows the statistics as tiles, «ابحث عن مكاني», and guides someone from another family', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ family: 'الاصطناعي', count: 7, overview: { tribe: null, about: null, stats: { total: 7, men: 4, women: 3, alive: 1, deceased: 2, registered: 1 } } })));
    render(<Root path="/f/ExampleFamily" search="" />);
    expect(await screen.findByText('أفراد الشجرة')).toBeTruthy();
    // Lead, owner ruling 2026-12-15 (D-295): one step indicator with fixed names (item 6); step 2 is «اسمك» on every path.
    expect(screen.getByRole('list', { name: /الخطوة ٢ من ٤: اسمك/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'ابحث عن مكاني' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'لست من هذه العائلة' }));
    expect(screen.getByRole('link', { name: 'ابحث عن عائلتك' }).getAttribute('href')).toBe('/join');
  });

  it('the start asks for the family name and offers «لدي حساب في قُربى»', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ state: 'none' })));
    render(<Root path="/join" search="" />);
    expect(screen.getByRole('heading', { name: 'ما اسم عائلتك؟' })).toBeTruthy();
    expect(screen.getByText(/الخطوة ١ من ٤/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'لدي حساب في قُربى' }).getAttribute('href')).toBe('/sign-in');
  });
});
