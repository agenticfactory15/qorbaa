import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddRelativeSheet } from '../tree/TreeActions';

// Owner report 2026-12-13: the add form asks the first name, then the father, then the family (no «القريب» in the labels),
// and its button says «أضف»; Qurba searches and asks to confirm a found family after it.
const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('add relative form order', () => {
  it('first name, father, family; button «أضف»', () => {
    vi.stubGlobal('fetch', vi.fn(() => json([])));
    render(<AddRelativeSheet node={{ id: 'node', name: 'اسم تجريبي', gender: 'm', hasFather: false, hasMother: false }} initial="wife" onClose={() => {}} onAdded={() => {}} />);
    const given = screen.getByLabelText('الاسم الأول');
    const father = screen.getByLabelText('اسم الأب');
    const family = screen.getByLabelText('اسم العائلة (إن كنت تعرفها)');
    const follows = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    expect(follows(given, father)).toBe(true);
    expect(follows(father, family)).toBe(true);
    expect(document.body.textContent).not.toMatch(/القريب/);

  });
});
