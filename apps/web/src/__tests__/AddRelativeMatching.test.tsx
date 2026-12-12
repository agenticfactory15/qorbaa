import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AddRelativeSheet } from '../tree/TreeActions';
import type { RelationKind } from '../tree/api';

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }));
const base = { id: 'node', name: 'اسم تجريبي', gender: 'm' as const, hasFather: false, hasMother: false };
const familyInput = /اسم عائلة القريب/;
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('smart relative entry (D-169)', () => {
  it.each<{ relation: RelationKind; gender: 'm' | 'f'; ask: boolean }>([
    { relation: 'father', gender: 'm', ask: false },
    { relation: 'son', gender: 'm', ask: false },
    { relation: 'daughter', gender: 'm', ask: false },
    { relation: 'mother', gender: 'm', ask: true },
    { relation: 'wife', gender: 'm', ask: true },
    { relation: 'husband', gender: 'f', ask: true },
    { relation: 'milk_mother', gender: 'm', ask: true },
    { relation: 'daughter', gender: 'f', ask: true },
  ])('uses the correct family scope for $relation from $gender', ({ relation, gender, ask }) => {
    vi.stubGlobal('fetch', vi.fn(() => json([])));
    render(<AddRelativeSheet node={{ ...base, gender }} initial={relation} onClose={() => {}} onAdded={() => {}} />);
    expect(!!screen.queryByLabelText(familyInput)).toBe(ask);
  });

  it('owner, 2026-12-01: a son of a man is never asked his family name, even when the family is not recorded', async () => {
    const f = vi.fn(() => json({ family: null, father: null, mother: null }));
    vi.stubGlobal('fetch', f);
    render(<AddRelativeSheet node={base} initial="son" onClose={() => {}} onAdded={() => {}} />);
    await act(async () => { await new Promise(r => setTimeout(r, 0)); });
    expect(f).toHaveBeenCalled();
    expect(screen.queryByLabelText(familyInput)).toBeNull();
  });

  it('infers a sibling’s family until the user selects a maternal-only sibling', () => {
    vi.stubGlobal('fetch', vi.fn(() => json([])));
    render(<AddRelativeSheet node={{ ...base, hasFather: true, hasMother: true }} initial="sister" onClose={() => {}} onAdded={() => {}} />);
    // #260 F3-07: the parent is chosen explicitly (radios replace the «يشتركان في الأب» checkbox that defaulted to yes).
    fireEvent.click(screen.getByLabelText('من أبيه وأمه'));
    expect(screen.queryByLabelText(familyInput)).toBeNull();
    fireEvent.click(screen.getByLabelText('من أمه فقط'));
    expect(screen.getByLabelText(familyInput)).toBeTruthy();
  });

  it('uses the selected father for a child added from the mother, then offers a family when he is unknown', () => {
    vi.stubGlobal('fetch', vi.fn(() => json([])));
    render(<AddRelativeSheet node={{ ...base, gender: 'f', spouses: [{ id: 'known-father', name: 'زيد' }] }}
      initial="daughter" onClose={() => {}} onAdded={() => {}} />);
    expect(screen.queryByLabelText(familyInput)).toBeNull();
    fireEvent.click(within(screen.getByRole('group', { name: 'من أبوه؟' })).getByLabelText('لا أعرف'));
    expect(screen.getByLabelText(familyInput)).toBeTruthy();
  });

  it('asks for the next name and offers an explicit link to the unique match', async () => {
    const request = vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/add-options')) return json({ father: null, mother: null, otherWivesOfFather: [], motherlessChildren: [], hidden: 0 });
      const payload = JSON.parse(String(init?.body));
      // WP2 (C2): the preview reports the match; the save after «أكّد الربط» links it.
      if (!url.endsWith('/preview')) return json({ name: 'ريم', matched: true, personId: 'existing', alive: true });
      if (payload.name.grandfather) return json({ outcome: 'will_link_existing', relationText: 'زوجة اسم تجريبي', needsApproval: false, fingerprint: 'fp' });
      return json({ outcome: 'ask_more_names', relationText: 'زوجة اسم تجريبي', needsApproval: false, ask: 3, reason: { error: 'relative_ask_name', ask: 3 } });
    });
    vi.stubGlobal('fetch', request);
    render(<AddRelativeSheet node={base} initial="wife" onClose={() => {}} onAdded={() => {}} />);
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'ريم' } });
    fireEvent.change(screen.getByLabelText('اسم أب القريب'), { target: { value: 'زيد' } });
    fireEvent.click(screen.getByRole('button', { name: 'ابحث عن القريب' }));
    fireEvent.change(await screen.findByLabelText('اسم جد القريب'), { target: { value: 'عمرو' } });
    fireEvent.click(screen.getByRole('button', { name: 'ابحث عن القريب' }));
    expect(await screen.findByText('وجدنا سجلًا مطابقًا. تُربط الصلة به، ولا يُنشأ سجل مكرر.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'أكّد الربط' }));
    expect(await screen.findByText('رُبطت الصلة بالسجل الموجود.')).toBeTruthy();
  });

  it('asks before adding a second wife with the same name (D-133), and adds only on «شخص آخر»', async () => {
    const bodies: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
      if (url.endsWith('/add-options')) return json({ father: null, mother: null, otherWivesOfFather: [], motherlessChildren: [], hidden: 0 });
      if (url.endsWith('/invite')) return json({}); // superseded by prototype parity #265 (rel-done): the personal invitation is prepared as soon as the result shows; it is not a preview or a save
      const payload = JSON.parse(String(init?.body));
      bodies.push(payload);
      // WP2 (C2): the question comes from the preview (its existing code in `reason`); the save follows «أكّد الإضافة».
      if (!url.endsWith('/preview')) return json({ name: 'ريم', matched: false, personId: 'new-wife', alive: true });
      if (!payload.options.sameNameOk) return json({ outcome: 'already_linked', relationText: 'زوجة اسم تجريبي', needsApproval: false, reason: { error: 'same_name', personId: 'old-wife', hidden: false } });
      return json({ outcome: 'will_create', relationText: 'زوجة اسم تجريبي', needsApproval: false, fingerprint: 'fp' });
    }));
    render(<AddRelativeSheet node={base} initial="wife" onClose={() => {}} onAdded={() => {}} />);
    fireEvent.change(screen.getByLabelText('الاسم الأول'), { target: { value: 'ريم' } });
    fireEvent.click(screen.getByRole('button', { name: 'ابحث عن القريب' }));
    const ask = await screen.findByRole('alertdialog', { name: 'الاسم موجود' });
    expect(ask.textContent).toContain('في الشجرة زوجة له اسمها «ريم». هل هي الشخص نفسه؟');
    fireEvent.click(within(ask).getByRole('button', { name: 'نعم، هي نفسها، لا تضفها' }));
    expect(await screen.findByText('لم نُضف أحدًا، فهو مسجّل في الشجرة من قبل.')).toBeTruthy();
    expect(bodies).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'ابحث عن القريب' }));
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'لا، شخص آخر بالاسم نفسه، أضفه' }));
    fireEvent.click(await screen.findByRole('button', { name: 'أكّد الإضافة' }));
    expect(await screen.findByText('أُضيف ريم إلى الشجرة.')).toBeTruthy();
    expect(bodies.at(-1)).toMatchObject({ options: { match: 'search', sameNameOk: true } });
  });

  // Owner, 2026-11-25: the father is never asked when he is already known.
  it('shows the known father as text and asks no father name: a son of a man, a child of a wife with her husband chosen', () => {
    vi.stubGlobal('fetch', vi.fn(() => json([])));
    const { unmount } = render(<AddRelativeSheet node={{ ...base, name: 'خالد' }} initial="son" onClose={() => {}} onAdded={() => {}} />);
    expect(screen.queryByLabelText('اسم أب القريب')).toBeNull();
    expect(screen.getByText('الأب: خالد')).toBeTruthy();
    unmount();
    render(<AddRelativeSheet node={{ ...base, gender: 'f', spouses: [{ id: 'h', name: 'زيد' }] }} initial="daughter" onClose={() => {}} onAdded={() => {}} />);
    expect(screen.queryByLabelText('اسم أب القريب')).toBeNull();
    expect(screen.getByText('الأب: زيد')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('group', { name: 'من أبوه؟' })).getByLabelText('لا أعرف'));
    expect(screen.queryByText('الأب: زيد')).toBeNull();
    expect(screen.getByLabelText('اسم أب القريب')).toBeTruthy();
  });

  it('still asks for the father of a wife, who has none here', () => {
    vi.stubGlobal('fetch', vi.fn(() => json([])));
    render(<AddRelativeSheet node={base} initial="wife" onClose={() => {}} onAdded={() => {}} />);
    expect(screen.getByLabelText('اسم أب القريب')).toBeTruthy();
  });
});
