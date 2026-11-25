import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// Owner, 2026-11-25: «أقاربك»: the «ك» (and «ه»، «ها») still showed apart from its word. The cause: a stem and its pronoun
// suffix were written as two pieces in the markup (`أقارب{his}`), two text nodes. Every such word is now one string.
const ARABIC_LETTER = /[ء-ؿف-ي]/; // without the tatweel, which joins on purpose («بـ»)
const edgeText = (n: Node, end: boolean): string => {
  const t = (n.textContent ?? '').replace(/[ً-ْ]/g, '');
  return end ? t.slice(-1) : t.slice(0, 1);
};
/** Places where one Arabic word is cut between two text nodes or two elements. */
export function splitWords(root: Element): string[] {
  const found: string[] = [];
  const all = [root, ...Array.from(root.querySelectorAll('*'))];
  for (const el of all) {
    const kids = Array.from(el.childNodes).filter(k => k.nodeType === 3 || k.nodeType === 1);
    for (let i = 0; i + 1 < kids.length; i++) {
      const a = kids[i]!, b = kids[i + 1]!;
      // Blocks and layout spans sit side by side legitimately; only text next to text, or next to emphasis, is one run.
      const run = (k: Node) => k.nodeType === 3 || /^(B|STRONG|I|EM|MARK|U)$/.test((k as Element).tagName);
      if (!run(a) || !run(b)) continue;
      if (ARABIC_LETTER.test(edgeText(a, true)) && ARABIC_LETTER.test(edgeText(b, false))) found.push(`${(a.textContent ?? '').slice(-6)}|${(b.textContent ?? '').slice(0, 6)}`);
    }
  }
  return found;
}

const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
const n = (id: string, name: string, gender: 'm' | 'f', title: string | null, extra = {}) => ({ id, name, gender, alive: true, registered: false, saved: false, title, ...extra });
const focus = {
  me: 'fahd',
  person: { ...n('fahd', 'فهد', 'm', 'أنت', { registered: true }), family: 'الاصطناعي', nasab: [n('fahd', 'فهد', 'm', 'أنت'), n('abd', 'عبدالله', 'm', 'أبوك')], path: [], counts: { sons: 1, daughters: 0, descendants: 1 }, mother: n('mom', 'نورة', 'f', 'أمك'), spouses: [] },
  grandfather: null, fatherId: 'abd', fatherGeneration: [n('abd', 'عبدالله', 'm', 'أبوك')], siblings: [n('fahd', 'فهد', 'm', 'أنت'), n('b1', 'بدر', 'm', 'أخوك')],
  children: [{ ...n('s1', 'سعود', 'm', 'ابنك'), motherName: null, kids: 0 }],
};
const g = (list: unknown[]) => ({ count: list.length, hidden: 0, list });
const kin = { sons: g([n('s1', 'سعود', 'm', 'ابنك')]), brothers: g([{ ...n('b1', 'بدر', 'm', 'أخوك'), half: null }]), sisters: g([{ ...n('s2', 'سارة', 'f', 'أختك'), half: null }]) };
const route = vi.fn((url: string) => reply(String(url).includes('/kin/') ? kin : focus));
beforeAll(() => { (globalThis as { __kinFetch?: boolean }).__kinFetch = true; });
afterAll(() => { delete (globalThis as { __kinFetch?: boolean }).__kinFetch; });
beforeEach(() => { Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 }); vi.stubGlobal('fetch', route); try { sessionStorage.clear(); } catch { /* */ } });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); route.mockClear(); });

describe('an Arabic word is one piece of text', () => {
  it('the checker catches a stem and a suffix in two elements or two text nodes', () => {
    const host = document.createElement('div');
    host.innerHTML = '<p><b>أقارب</b>ك</p><p>إخوت<i>ه</i></p>';
    host.appendChild(document.createElement('p')).append('أخوات', 'ك');
    expect(splitWords(host)).toHaveLength(3);
    const wrapped = document.createElement('div');
    wrapped.innerHTML = '<p>أقاربك</p><p>فهد</p>';
    expect(splitWords(wrapped)).toEqual([]);
    const ok = document.createElement('div');
    ok.innerHTML = '<p>أقاربك <b>٣</b> و<b>٢</b></p><p>بـ<b>٢</b></p>';
    expect(splitWords(ok)).toEqual([]);
  });

  it('the person screen, the «المزيد» menu and the relatives sheet never cut a word', async () => {
    const { container } = render(<Root path="/tree" search="" />);
    await screen.findByRole('button', { name: '⋯ المزيد' });
    expect(splitWords(container)).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: '⋯ المزيد' }));
    expect(splitWords(document.body)).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'أقاربك' }));
    await screen.findByRole('dialog', { name: 'أقارب فهد' });
    expect(await screen.findByText(/^إخوتك وأخواتك/, { selector: 'summary' })).toBeTruthy();
    expect(splitWords(document.body)).toEqual([]);
  });

  it('no component writes a pronoun suffix as a second piece next to its stem', () => {
    const walk = (d: string): string[] => readdirSync(d).flatMap(f => { const p = join(d, f); return statSync(p).isDirectory() ? (f === '__tests__' ? [] : walk(p)) : [p]; });
    for (const f of walk(join(__dirname, '..')).filter(f => f.endsWith('.tsx'))) {
      const bad = readFileSync(f, 'utf8').split('\n').filter(l => /[ء-ي]\{his\}|\{his\}[ء-ي]/.test(l.replace(/\$\{his\}/g, '')));
      expect(bad, f).toEqual([]);
    }
  });
});
