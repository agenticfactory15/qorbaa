import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FamilyChangesPage, FamilyChangesSection } from '../tree/FamilyChanges';

const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const item = (id: string, over: Record<string, unknown> = {}) => ({
  id, kind: 'person.facts', label: 'تعديل بيانات شخص', at: '2026-11-17T10:30:00Z', state: 'applied',
  person: { personId: 'p-' + id, name: 'عبدالله الاصطناعي' }, actor: { personId: 'a1', name: 'فهد الاصطناعي' },
  kinship: { scope: 'immediate', scopeLabel: 'أسرته المباشرة', title: 'أبوه' },
  details: { diff: [{ field: 'الحالة', before: 'حي', after: 'متوفى' }], reason: null, revertedAt: null }, ...over,
});

describe('«التعديلات» in «عائلتي»', () => {
  it('owner, 2026-12-01: a page of its own for the family in the link, with its title and a way back', async () => {
    const f = vi.fn((_url: string) => reply({ familyId: 'f9', items: [item('1')], next: null }));
    vi.stubGlobal('fetch', f);
    render(<FamilyChangesPage search="?family=f9" />);
    expect(await screen.findByRole('heading', { name: 'تعديلات الشجرة' })).toBeTruthy();
    expect(String(f.mock.calls[0]![0])).toContain('family=f9');
    expect(screen.getByRole('link', { name: 'رجوع إلى الشجرة' }).getAttribute('href')).toBe('/tree');
  });

  it('shows who, whom, when, the current kinship and the values behind «التفاصيل»; no filters and no undo', async () => {
    const f = vi.fn((_url: string) => reply({ familyId: 'f1', items: [item('1'), item('2', { state: 'reverted', person: { personId: null, name: 'قريب' }, actor: { personId: null, name: 'أحد الأعضاء' }, kinship: null, details: { diff: [], reason: null, revertedAt: '2026-11-18T10:00:00Z' } })], next: null }));
    vi.stubGlobal('fetch', f);
    render(<FamilyChangesSection familyId="f1" />);
    expect(await screen.findAllByText('تعديل بيانات شخص')).toHaveLength(2);
    expect(String(f.mock.calls[0]![0])).toContain('/api/changes/family?family=f1');
    expect(screen.getByText('تم التراجع')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'عبدالله الاصطناعي' }).getAttribute('href')).toBe('/tree/p-1');
    expect(screen.getByRole('link', { name: 'فهد الاصطناعي' }).getAttribute('href')).toBe('/tree/a1');
    expect(screen.getByText('قريب', { exact: false }).closest('a')).toBeNull(); // hidden: no link
    expect(screen.getByText(/صلة القرابة الحالية: أبوه · أسرته المباشرة/)).toBeTruthy();
    expect(screen.getByText('حي ← متوفى')).toBeTruthy();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.queryByRole('button', { name: /تراجع|تراجُع|المزيد/ })).toBeNull();
  });

  it('«المزيد» appends the next page without repeats; an error offers a retry', async () => {
    const f = vi.fn((url: string) => String(url).includes('cursor=c1')
      ? reply({ familyId: 'f1', items: [item('2'), item('3')], next: null })
      : reply({ familyId: 'f1', items: [item('1'), item('2')], next: 'c1' }));
    vi.stubGlobal('fetch', f);
    render(<FamilyChangesSection familyId="f1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'المزيد' }));
    await waitFor(() => expect(screen.getAllByText('تعديل بيانات شخص')).toHaveLength(3));
    expect(screen.queryByRole('button', { name: 'المزيد' })).toBeNull();
    cleanup();
    vi.stubGlobal('fetch', vi.fn(() => reply({}, 500)));
    render(<FamilyChangesSection familyId="f1" />);
    expect(await screen.findByRole('button', { name: 'أعد المحاولة' })).toBeTruthy();
  });

  it('an empty family log says so', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ familyId: 'f1', items: [], next: null })));
    render(<FamilyChangesSection familyId="f1" />);
    expect(await screen.findByText('لا تعديلات بعد.')).toBeTruthy();
  });
});
