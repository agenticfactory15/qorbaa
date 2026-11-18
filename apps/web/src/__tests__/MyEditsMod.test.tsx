import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MyEdits } from '../tree/MyEdits';
import { ModerationPage } from '../moderation/Moderation';

const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('#86 «تعديلاتي»', () => {
  const list = [
    { id: 'a', kind: 'identity_link', label: 'ربطت شخصًا مكررًا بأصله', at: '2026-11-18T10:00:00Z', state: 'pending', person: { personId: 'p1', name: 'خالد', removed: false }, added: null, reason: null, confirmations: { yes: 0, need: 1 }, refused: null, diff: [] },
    { id: 'b', kind: 'person.facts', label: 'عدّلت بيانات شخص', at: '2026-11-17T10:00:00Z', state: 'applied', person: { personId: 'p2', name: 'عبدالله', removed: false }, added: null, reason: null, confirmations: null, refused: null, diff: [{ field: 'الحالة', before: 'حي', after: 'متوفى' }] },
    { id: 'c', kind: 'relative.add_son', label: 'أضفت ابنًا', at: '2026-11-16T10:00:00Z', state: 'rejected', person: { personId: 'p3', name: 'فهد', removed: false }, added: { personId: 'p4', name: 'ماجد' }, reason: null, confirmations: null, refused: 'رفضه أحد من يحق لهم التأكيد.', diff: [] },
  ];
  it('a short list with the state; the fields that changed behind «التفاصيل»; filters', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply(list)));
    render(<MyEdits />);
    expect(await screen.findByText('١ تعديل ينتظر التأكيد.')).toBeTruthy();
    expect(screen.getByText('بانتظار التأكيد')).toBeTruthy();
    expect(screen.getByText(/أكّد ٠ من ١/)).toBeTruthy();
    expect(screen.getByText('أضفت ابنًا: ماجد')).toBeTruthy();
    expect(screen.getByText('رفضه أحد من يحق لهم التأكيد.')).toBeTruthy();
    expect(screen.getByText('التفاصيل')).toBeTruthy();
    expect(screen.getByText('حي ← متوفى')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: 'مرفوضة' }));
    expect(screen.queryByText('عدّلت بيانات شخص')).toBeNull();
    expect(screen.getByText('أضفت ابنًا: ماجد')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /أكّد|وافق|ارفض/ })).toBeNull(); // read only
  });
});

describe('#88 the family moderator\'s numbers', () => {
  it('four numbers, each opening its list from the existing queue', async () => {
    const fetch = vi.fn((url: string) => reply(String(url).includes('view=handled')
      ? { view: 'handled', counts: { open: 1, objections: 2, handled: 1, escalated: 0 }, reports: [{ id: 'r9', objectType: 'post', objectId: 'x', reason: 'سبب', state: 'hidden', excerpt: 'نص قديم', objectState: 'hidden', createdAt: '' }], objections: [] }
      : { view: 'open', counts: { open: 1, objections: 2, handled: 1, escalated: 0 }, reports: [{ id: 'r1', objectType: 'post', objectId: 'y', reason: 'سبب', state: 'open', excerpt: 'نص', objectState: 'published', createdAt: '' }], objections: [{ id: 'm1', excerpt: 'ذكرى', reasons: ['خطأ'] }, { id: 'm2', excerpt: 'أخرى', reasons: ['خطأ'] }] }));
    vi.stubGlobal('fetch', fetch);
    render(<ModerationPage />);
    expect(await screen.findByRole('tab', { name: /بلاغات مفتوحة/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: /٢\s*اعتراضات الذكريات/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'أخفِ' })).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: /عولجت/ })); });
    expect(await screen.findByText(/نص قديم/)).toBeTruthy();
    expect(screen.getByText(/أُخفي/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'أخفِ' })).toBeNull(); // handled ones are not acted on again here
  });
});
