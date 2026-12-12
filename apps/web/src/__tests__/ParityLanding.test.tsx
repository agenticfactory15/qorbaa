import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { appCss, declarationsOf, pxOf } from './parityCss';

// P3 (D-273 acceptance tests, written before the fix): the signed-out landing page against the approved prototype
// (prototype `landing.tsx` Public/SignIn, screenshots p-public-light-1..3, p-signin-light-1) and the owner's phone
// screenshots (owner-landing-1: a huge empty area above and below the orbit illustration; owner-landing-2: a dense,
// web-page-like block). The prototype's copy, sections, order and actions win unless DECISIONS says otherwise.

beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true, value: (q: string) => ({ matches: false, media: q, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false }) });
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ people: 1500 }), text: async () => '{}' })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const before = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
const carousel = () => screen.getByRole('region', { name: 'ما تقدمه قُربى' });
const entries = () => screen.getByLabelText('ابدأ');

describe('landing: copy parity with the prototype', () => {
  it('the kinship card says how Qurba shows the way to the common grandfather', () => {
    render(<App />);
    const card = [...carousel().querySelectorAll('article')].find(a => a.querySelector('h2')?.textContent === 'اعرف صلتك بكل قريب')!;
    expect(card.querySelector('p')!.textContent).toBe('من جهة أبيك أو أمك أو أصهارك: تعرض قُربى الطريق بينكما حتى الجد المشترك.');
  });

  it('the invitation hint under the entries is the prototype line (short, no account-switch advice)', () => {
    render(<App />);
    expect(within(document.body).getByText('وصلتك دعوة من قريب؟ افتح رابطها مباشرة، فتصل إلى مكانك في الشجرة.')).toBeTruthy();
  });

  it('the home-screen illustration shows a real phone: named apps around the family app «عائلتكم»', () => {
    render(<App />);
    const phone = document.querySelector('.lp-phone')!;
    for (const n of ['الهاتف', 'واتساب', 'التقويم', 'البريد', 'الكاميرا', 'الطقس', 'الإعدادات', 'عائلتكم']) expect(phone.textContent, n).toContain(n);
  });

  it('the verse and the hadith are two quote cards, each with its source', () => {
    render(<App />);
    const sec = screen.getByRole('region', { name: 'من الكتاب والسنة' });
    const quotes = sec.querySelectorAll('blockquote');
    expect(quotes).toHaveLength(2);
    expect([...quotes].map(q => q.querySelector('cite')?.textContent)).toEqual(['سورة النساء: ١', 'متفق عليه']);
  });
});

describe('landing: sections, order and actions', () => {
  it('the sign-in action sits in the top header, before the carousel (prototype lp-head), as a link to /sign-in', () => {
    render(<App />);
    const links = screen.getAllByRole('link', { name: 'تسجيل الدخول' });
    const top = links.find(l => before(l, carousel()));
    expect(top, 'a «تسجيل الدخول» link before the carousel').toBeTruthy();
    expect(top!.getAttribute('href')).toBe('/sign-in');
  });

  it('the «ابدأ» group holds the two entry intents only: tree and join (sign-in left it for the header)', () => {
    render(<App />);
    const ways = within(entries()).getAllByRole('link');
    expect(ways.map(a => [a.textContent, a.getAttribute('href')])).toEqual([
      ['استورد أو أنشئ شجرة عائلتك', '/join?intent=tree'],
      ['ابحث عن عائلتك وانضم إليها', '/join?intent=join'],
    ]);
  });

  it('guard: the three intents keep their own paths and the primary action is «أنشئ تطبيق عائلتكم الآن»', () => {
    render(<App />);
    expect(screen.getByRole('link', { name: 'أنشئ تطبيق عائلتكم الآن' }).getAttribute('href')).toBe('/join?intent=app');
    expect(screen.getByRole('link', { name: 'استورد أو أنشئ شجرة عائلتك' }).getAttribute('href')).toBe('/join?intent=tree');
    expect(screen.getByRole('link', { name: 'ابحث عن عائلتك وانضم إليها' }).getAttribute('href')).toBe('/join?intent=join');
  });

  it('guard: order is carousel, initiator section (with three easy steps), entries, scripture', () => {
    render(<App />);
    const init = screen.getByRole('heading', { name: 'كن صاحب المبادرة في عائلتك' }).closest('section')!;
    const steps = within(init).getByRole('heading', { name: 'ثلاث خطوات سهلة لإنشاء تطبيق عائلتكم' });
    expect(within(init).getAllByRole('listitem').map(li => li.querySelector('b')?.textContent)).toEqual(['جهّز شجرة العائلة', 'خصص تطبيق العائلة', 'ادعُ أفراد العائلة']);
    expect(steps).toBeTruthy();
    const scripture = screen.getByRole('region', { name: /الكتاب|آية/ });
    expect(before(carousel(), init)).toBe(true);
    expect(before(init, entries())).toBe(true);
    expect(before(entries(), scripture)).toBe(true);
  });

  it('guard (D-033): the illustrative cards stay labelled as examples', () => {
    render(<App />);
    expect(carousel().querySelectorAll('.lp-ex').length).toBeGreaterThanOrEqual(3);
  });
});

describe('landing: guards against the empty-space defect (owner-landing-1) and the web-page feel (owner-landing-2)', () => {
  const css = appCss();

  it('no slide, track or carousel forces a height inline', () => {
    render(<App />);
    for (const el of [carousel(), ...carousel().querySelectorAll<HTMLElement>('.lp-track, .lp-card')]) {
      expect(el.style.height, el.className).toBe('');
      expect(el.style.minHeight, el.className).toBe('');
      expect(el.style.paddingBlock + el.style.paddingTop + el.style.paddingBottom, el.className).toBe('');
    }
  });

  it('the slide (.lp-card) has no fixed or minimum height: it takes the height of its content', () => {
    const d = declarationsOf(css, '.lp-card');
    expect(d['height'], 'height').toBeUndefined();
    expect(d['min-height'], 'min-height').toBeUndefined();
    expect(d['max-height'], 'max-height').toBeUndefined();
  });

  it('the slide does not stretch its illustration over spare rows (no «1fr» row that fills a tall box)', () => {
    const d = declarationsOf(css, '.lp-card');
    expect(d['grid-template-rows'] ?? '').not.toMatch(/\dfr\b/);
  });

  it('the carousel, the track and the page wrapper hold no viewport-tall block either', () => {
    for (const s of ['.lp-car', '.lp-track', '.lp-init', '.lp-kinship', '.lp-games', '.lp-news', '.lp-net']) {
      const d = declarationsOf(css, s);
      expect(d['min-height'] ?? '', `${s} min-height`).not.toMatch(/vh|dvh|svh|lvh/);
      expect(pxOf(d['min-height']) ?? 0, `${s} min-height`).toBeLessThan(200);
      expect(pxOf(d['height']) ?? 0, `${s} height`).toBeLessThan(200);
    }
  });

  it('body text on the landing is at least 16px (slide lead, reassurance lines)', () => {
    for (const s of ['.lp-card p', '.lp-reassure']) {
      const px = pxOf(declarationsOf(css, s)['font-size']);
      expect(px === null ? 16 : px, s).toBeGreaterThanOrEqual(16);
    }
  });
});

describe('sign-in screen vs prototype SignIn', () => {
  it('its one title is «تسجيل الدخول», the same words as the action that leads there', async () => {
    const { SignIn } = await import('../auth/AuthScreens');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ google: true, password: true, mail: true }), { status: 200, headers: { 'content-type': 'application/json' } })));
    render(<SignIn />);
    expect(await screen.findByRole('heading', { level: 1, name: 'تسجيل الدخول' })).toBeTruthy();
  });
});
