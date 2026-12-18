// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// ASSUME: Recovery #260 acceptance tests, written by an independent author BEFORE implementation (D-273); the implementer must not edit them.
// Requirements: REC-18 / F4-01, F4-02, F4-05 / FB-AC08, FB-AC09 / UX06-14 (prototype member.tsx Pending, NonLineage, General). Only what the prototype
// and the owner amendments state is asserted.
// API / UI shape assumed:
//  - route /i/<token> (existing); GET /api/invites/<token> -> view; POST .../verify -> view + {verified:true}; POST .../relatives-confirm -> {state:'pending_confirm'}
//  - pending: reached through the existing fallback path (view.fallback 'relatives_confirm', button «أرسل لتأكيد الأقارب»); the screen «علاقتك بالعائلة تحت التأكيد»
//    offers «أضف زوجتك وأبناءك الآن» (link or button, FB-AC08) and does NOT offer the general relatives list (F4-01: «تصفح أقاربي»)
//  - verified non-lineage: the existing view flag canStartFamily:true (the server sets it for a verified person with no family group) is the non-lineage signal;
//    that screen offers «تصفح أقاربي الآن» (FB-AC09) and two entries named /ابدأ شجرة عائلتك/ and /أنشئ تطبيق (عائلتك|عائلتكم)/, as links into /join with
//    the matching intent (?intent=tree and ?intent=app, the format of the public landing)
//  - AMBIGUOUS, not asserted: where «أضف زوجتك وأبناءك الآن» and «تصفح أقاربي الآن» navigate, and the wording of the F4-03 effect text
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const view = { state: 'open', inviteeName: 'سارة', inviterName: 'خالد', givenName: 'سارة', familyName: 'الوادي', attemptsLeft: 3, checkWith: 'father' };
function api(over: object = {}, verified: object = {}) {
  vi.stubGlobal('fetch', vi.fn((u: RequestInfo | URL) => {
    const url = String(u);
    if (url.endsWith('/relatives-confirm')) return reply({ state: 'pending_confirm' });
    if (url.endsWith('/verify')) return reply({ ...view, ...over, ...verified, verified: true });
    if (url.includes('/api/invites/')) return reply({ ...view, ...over });
    return reply({});
  }));
}
const el = (name: RegExp) => screen.queryByRole('link', { name }) ?? screen.queryByRole('button', { name });
const path = (a: HTMLElement) => new URL(a.getAttribute('href') ?? '', 'http://x');

describe('recovery #260: pending confirmation (FB-AC08, F4-01)', () => {
  async function toPending() {
    api({ fallback: 'relatives_confirm' });
    render(<Root path="/i/tok123" search="" />);
    fireEvent.click(await screen.findByRole('button', { name: 'أرسل لتأكيد الأقارب' }));
    await screen.findByRole('heading', { name: 'علاقتك بالعائلة تحت التأكيد' });
  }
  it('FB-AC08: offers «أضف زوجتك وأبناءك الآن» within the personal scope', async () => {
    await toPending();
    expect(el(/أضف زوجتك وأبناءك الآن/)).toBeTruthy();
  });
  it('F4-01: does not offer the general relatives list while waiting', async () => {
    await toPending();
    expect(el(/تصفح أقاربي/)).toBeNull();
  });
});

describe('recovery #260: verified outside the lineage (FB-AC09, F4-02)', () => {
  async function toVerified(nonLineage: boolean) {
    api({}, nonLineage ? { canStartFamily: true } : {});
    render(<Root path="/i/tok123" search="" />);
    fireEvent.change(await screen.findByLabelText(/^الاسم الأول لـ/), { target: { value: 'عبدالله' } });
    fireEvent.click(screen.getByRole('button', { name: 'تحقّق' }));
    await screen.findByRole('heading', { name: 'تم التحقق بنجاح' });
  }
  it('FB-AC09: offers «تصفح أقاربي الآن»', async () => {
    await toVerified(true);
    expect(el(/تصفح أقاربي الآن/)).toBeTruthy();
  });
  it('F4-02: offers the two entries «ابدأ شجرة عائلتك» and «أنشئ تطبيق عائلتكم» into the founder flow with their own intent', async () => {
    await toVerified(true);
    const tree = el(/ابدأ شجرة عائلتك/) as HTMLElement;
    const app = el(/أنشئ تطبيق (عائلتك|عائلتكم)/) as HTMLElement;
    expect(tree).toBeTruthy();
    expect(app).toBeTruthy();
    expect(path(tree).pathname).toBe('/join');
    expect(path(tree).searchParams.get('intent')).toBe('tree');
    expect(path(app).pathname).toBe('/join');
    expect(path(app).searchParams.get('intent')).toBe('app');
  });
});
