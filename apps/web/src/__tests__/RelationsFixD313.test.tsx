// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RelationsFix } from '../tree/RelationsFix';
import type { PersonRelation, RelationsApi } from '../tree/api';
import { ApiError } from '../auth/api';

// D-313 (owner, 2026-12-19): «علاقاته»: a wrong link is undone without removing anyone; a marriage is ended. Synthetic names.
afterEach(cleanup);
const P = '33333333-3333-4333-8333-333333333333';
const rows = (): PersonRelation[] => [
  { id: 'r-mother', kind: 'mother', personId: 'm', name: 'هند', ended: false, disputed: false, canFix: true },
  { id: 'r-wife', kind: 'spouse', personId: 'w', name: 'سارة', ended: false, disputed: false, canFix: true },
  { id: 'r-father', kind: 'father', personId: 'f', name: 'خالد', ended: false, disputed: false, canFix: false },
  { id: 'r-old', kind: 'spouse', personId: 'o', name: 'نوف', ended: true, disputed: true, canFix: false },
];
function fake(over: Partial<RelationsApi> = {}): RelationsApi {
  return { list: vi.fn(async () => rows()), remove: vi.fn(async () => ({ ok: true })), end: vi.fn(async () => ({ ok: true })), ...over };
}

describe('D-313: «علاقاته» in the edit screen', () => {
  it('lists each link; only those he may correct have buttons; ended and disputed are said', async () => {
    render(<RelationsFix personId={P} gender="m" api={fake()} />);
    const mother = await screen.findByTestId('rel-r-mother');
    expect(mother.textContent).toContain('أمه:');
    expect(mother.textContent).toContain('هند');
    expect(screen.getByTestId('rel-r-father').querySelector('button')).toBeNull();
    expect(screen.getByTestId('rel-r-old').textContent).toMatch(/انتهى الزواج.*عليها خلاف مسجّل/);
    expect(screen.getByTestId('rel-r-old').querySelector('button')).toBeNull();
    // «انتهى الزواج» only for an ongoing marriage.
    expect(screen.getByTestId('rel-r-wife').textContent).toContain('انتهى الزواج');
    expect(mother.textContent).not.toContain('انتهى الزواج');
  });

  it('«ليست صحيحة» asks once, sends the reason, and refreshes the tree', async () => {
    const api = fake(); const changed = vi.fn();
    render(<RelationsFix personId={P} gender="m" api={api} onChanged={changed} />);
    const mother = await screen.findByTestId('rel-r-mother');
    fireEvent.click(mother.querySelector('button')!);
    expect(mother.textContent).toContain('ويبقى الاثنان في الشجرة');
    fireEvent.change(screen.getByLabelText(/السبب/), { target: { value: 'أُضيف لأم غير أمه' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'نعم، ليست صحيحة' })); });
    expect(api.remove).toHaveBeenCalledWith(P, 'r-mother', 'أُضيف لأم غير أمه');
    expect(changed).toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toBe('فُكّت العلاقة.');
  });

  it('«انتهى الزواج» asks once and records the end, with no reason (owner 2026-12-19)', async () => {
    const api = fake();
    render(<RelationsFix personId={P} gender="m" api={api} />);
    const wife = await screen.findByTestId('rel-r-wife');
    fireEvent.click(Array.from(wife.querySelectorAll('button')).find(b => b.textContent === 'انتهى الزواج')!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'نعم، انتهى الزواج' })); });
    expect(api.end).toHaveBeenCalledWith(P, 'r-wife');
    expect(screen.queryByRole('button', { name: 'طلاق' })).toBeNull();
  });

  it('says why the server refused, and shows nothing when there are no links', async () => {
    const api = fake({ remove: vi.fn(async () => { throw new ApiError(403, 'not_allowed'); }) });
    render(<RelationsFix personId={P} gender="f" api={api} />);
    const mother = await screen.findByTestId('rel-r-mother');
    expect(mother.textContent).toContain('أمها:');
    fireEvent.click(mother.querySelector('button')!);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'نعم، ليست صحيحة' })); });
    expect(screen.getByRole('alert').textContent).toContain('مشرف العائلة أو من أضافها');
    cleanup();
    const { container } = render(<RelationsFix personId={P} gender="m" api={fake({ list: vi.fn(async () => []) })} />);
    await act(async () => {});
    expect(container.textContent).toBe('');
  });
});
