import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';

// ---------------------------------------------------------------- helpers

const TITLES = [
  'شجرة عائلتك... وعالم أقاربك',
  'اعرف صلتك بكل قريب',
  'لست مجرد اسم في شجرة',
  'ألعاب وتحديات تجمع العائلة',
  'مجتمع عائلي ينبض بالحياة',
  'تواصل بخصوصية واطمئنان',
];

function mockMatchMedia(reduced: boolean) {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes('prefers-reduced-motion') ? reduced : false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

function mockFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ people: 1500 }),
      text: async () => JSON.stringify({ people: 1500 }),
    })),
  );
}

function carousel(): HTMLElement {
  return screen.getByRole('region', { name: 'ما تقدمه قُربى' });
}

function cards(): HTMLElement[] {
  return [...carousel().querySelectorAll<HTMLElement>('article')];
}

function tabs(): HTMLElement[] {
  return screen.getAllByRole('tab', { hidden: true });
}

/** index of the single visible card (aria-hidden="false"), or -1 */
function visibleIndex(): number {
  return cards().findIndex(c => c.getAttribute('aria-hidden') === 'false');
}

function selectedTabIndex(): number {
  return tabs().findIndex(t => t.getAttribute('aria-selected') === 'true');
}

function pageText(): string {
  return document.body.textContent ?? '';
}

function esc(s: string): RegExp {
  return new RegExp(s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
}

beforeEach(() => {
  mockFetch();
  mockMatchMedia(true); // calm by default; motion tests override
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// ---------------------------------------------------------------- tests

describe('landing page: carousel structure', () => {
  it('W8-01: a region named «ما تقدمه قُربى» holds exactly 6 article cards with the six h2 titles in order', () => {
    render(<App />);
    const region = carousel();
    const arts = cards();
    expect(arts).toHaveLength(6);
    for (const a of arts) {
      expect(a.getAttribute('aria-roledescription')).toBe('بطاقة');
    }
    const headings = arts.map(a => a.querySelector('h2')?.textContent?.trim());
    expect(headings).toEqual(TITLES);
    expect(region.querySelectorAll('article')).toHaveLength(6);
  });
});

describe('landing page: carousel navigation', () => {
  it('W8-02: next/previous buttons and 6 title-named tabs; card 1 and tab 1 active initially', () => {
    render(<App />);
    expect(screen.getByRole('button', { name: 'البطاقة التالية' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'البطاقة السابقة' })).toBeTruthy();
    const t = tabs();
    expect(t).toHaveLength(6);
    t.forEach((tab, i) => expect(tab.getAttribute('aria-label') ?? tab.textContent).toContain(TITLES[i]));
    const arts = cards();
    expect(arts.map(c => c.getAttribute('aria-hidden'))).toEqual(['false', 'true', 'true', 'true', 'true', 'true']);
    expect(t[0]!.getAttribute('aria-selected')).toBe('true');
  });

  it('W8-02: «البطاقة التالية» shows card 2 and selects tab 2', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'البطاقة التالية' }));
    expect(visibleIndex()).toBe(1);
    expect(selectedTabIndex()).toBe(1);
  });

  it('W8-02: clicking tab 5 selects card 5', () => {
    render(<App />);
    fireEvent.click(tabs()[4]!);
    expect(visibleIndex()).toBe(4);
    expect(selectedTabIndex()).toBe(4);
  });

  it('W8-02: «البطاقة السابقة» from card 1 wraps to card 6', () => {
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'البطاقة السابقة' }));
    expect(visibleIndex()).toBe(5);
    expect(selectedTabIndex()).toBe(5);
  });
});

describe('landing page: motion', () => {
  it('W8-03: with prefers-reduced-motion the carousel never auto-advances', () => {
    vi.useFakeTimers();
    mockMatchMedia(true);
    render(<App />);
    act(() => {
      vi.advanceTimersByTime(20000);
    });
    expect(visibleIndex()).toBe(0);
    expect(selectedTabIndex()).toBe(0);
  });

  it('W8-03: without reduced-motion it auto-advances to card 2 after ~6-7s', () => {
    vi.useFakeTimers();
    mockMatchMedia(false);
    render(<App />);
    expect(visibleIndex()).toBe(0);
    act(() => {
      vi.advanceTimersByTime(7000);
    });
    expect(visibleIndex()).toBe(1);
    expect(selectedTabIndex()).toBe(1);
  });

  it('W8-03: after the user clicks a control, auto-advance stops', () => {
    vi.useFakeTimers();
    mockMatchMedia(false);
    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: 'البطاقة التالية' }));
    const before = visibleIndex();
    expect(before).toBe(1);
    act(() => {
      vi.advanceTimersByTime(20000);
    });
    expect(visibleIndex()).toBe(before);
    expect(selectedTabIndex()).toBe(before);
  });
});

describe('landing page: copy', () => {
  it('W8-04: card 2 description says «اكتشف كيف ترتبط بأقاربك»; no card description says «حتى الجد المشترك»', () => {
    render(<App />);
    const card2 = cards()[1]!;
    const descriptions = [...card2.querySelectorAll('p')].map(p => p.textContent ?? '');
    expect(descriptions.some(d => d.includes('اكتشف كيف ترتبط بأقاربك'))).toBe(true);
    for (const a of cards()) {
      for (const p of a.querySelectorAll('p')) {
        expect(p.textContent ?? '').not.toContain('حتى الجد المشترك');
      }
    }
  });

  it('W8-05: the kinship card shows a sample card with «ابن عمك» and «جدك»', () => {
    render(<App />);
    const text = cards()[1]!.textContent ?? '';
    expect(text).toContain('ابن عمك');
    expect(text).toContain('جدك');
  });

  it('W8-06: cards 2, 3 and 4 are labelled as illustrative (D-033); card 3 lists 5 news examples', () => {
    render(<App />);
    for (const i of [1, 2, 3]) {
      const text = cards()[i]!.textContent ?? '';
      expect(text.includes('أمثلة توضيحية') || text.includes('مثال توضيحي')).toBe(true);
    }
    const items = cards()[2]!.querySelectorAll('ul > li, ol > li');
    expect(items).toHaveLength(5);
  });

  it('W8-07: no joined-member counts anywhere on the page (F6-04)', () => {
    render(<App />);
    const text = pageText();
    expect(text).not.toMatch(/انضم[^\n]{0,20}[٠-٩0-9]/);
    expect(text).not.toMatch(/منضم/);
  });
});

describe('landing page: only working features', () => {
  // #260 REC-01 (D-273 transparency): the original W8-08 forbade family-app copy and any link but /join and /sign-in, which
  // contradicts the approved prototype (#236 U01/U02, DELIVERY §1.2/§3: the golden family-app entry and three intents).
  // Kept intent: only working destinations (D-027) and nothing interactive inside the cards.
  it('W8-08: every link goes to a working entry (/join with an intent, or /sign-in); nothing interactive inside cards (D-027)', () => {
    const { container } = render(<App />);
    const hrefs = [...container.querySelectorAll('a[href]')].map(a => a.getAttribute('href'));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const h of hrefs) expect(['/join?intent=app', '/join?intent=tree', '/join?intent=join', '/sign-in']).toContain(h);
    expect(hrefs).toContain('/sign-in');
    expect(cards()).toHaveLength(6);
    for (const a of cards()) {
      expect(a.querySelectorAll('button, a, [role="button"], [role="link"]')).toHaveLength(0);
    }
  });
});

describe('landing page: kept from today', () => {
  it('W8-09: heading, tagline, verse, hadith source and invitation note are kept', () => {
    render(<App />);
    expect(screen.getAllByRole('heading', { name: 'قُربى' }).length).toBeGreaterThan(0);
    expect(screen.getAllByText('صِل رحمك يصلك ربك').length).toBeGreaterThan(0);
    expect(screen.getAllByText('سورة النساء: ١').length).toBeGreaterThan(0);
    expect(screen.getAllByText('متفق عليه').length).toBeGreaterThan(0);
    expect(screen.getAllByText(/وصلتك دعوة/).length).toBeGreaterThan(0);
  });
});

describe('landing page: reassurance', () => {
  it('W8-10: three plain-text reassurance statements with no links or buttons in or around them', () => {
    render(<App />);
    const phrases = ['تُستورد دون إعادة إدخال الأسماء', 'صورة للشجرة', 'تبدؤون بأنفسكم'];
    for (const p of phrases) {
      const matches = screen.getAllByText(esc(p));
      expect(matches.length).toBeGreaterThan(0);
      const el = matches[0]!;
      expect(el.closest('a, button')).toBeNull();
      expect(el.querySelector('a, button')).toBeNull();
      expect(el.parentElement?.querySelector('a, button') ?? null).toBeNull();
    }
  });
});
