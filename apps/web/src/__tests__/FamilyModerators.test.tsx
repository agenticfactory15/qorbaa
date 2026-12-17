import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FamilyModeratorsSection } from '../governance/FamilyModerators';
import { FamilySettingsPage } from '../governance/Governance';

// «مشرفو العائلة» (D-295 (5), D-299, D-304): several moderators per family, no maximum, never none. Synthetic data (D-057).
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const mod = (personId: string, name: string, me = false) => ({ personId, name, me, since: '2026-12-15T00:00:00.000Z' });
const data = (moderators: ReturnType<typeof mod>[], canManage = true) => ({ family: 'f1', name: 'الاصطناعي', canManage, moderators });

describe('«مشرفو العائلة»', () => {
  it('the only moderator cannot step down and is told to add another first; a member only reads the list', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply(data([mod('p1', 'خالد', true)]))));
    render(<FamilyModeratorsSection family="f1" />);
    expect(await screen.findByRole('heading', { name: 'مشرفو العائلة' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'تنحَّ عن الإشراف' })).toBeNull();
    expect(screen.getByText(/أنت المشرف الوحيد/)).toBeTruthy();
    cleanup();
    vi.stubGlobal('fetch', vi.fn(() => reply(data([mod('p1', 'خالد'), mod('p2', 'فهد')], false))));
    render(<FamilyModeratorsSection family="f1" />);
    expect(await screen.findByText('فهد')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /أزل من المشرفين|تنحَّ/ })).toBeNull();
    expect(screen.queryByLabelText(/أضف مشرفًا/)).toBeNull();
  });

  it('a moderator removes a co-moderator after a confirmation; the server\'s «last_moderator» refusal is explained', async () => {
    const f = vi.fn((u: string, i?: RequestInit) => {
      if (i?.method === 'POST' && String(u).endsWith('/moderators/p2/remove')) return reply({ ok: true });
      if (i?.method === 'POST' && String(u).endsWith('/moderators/step-down')) return reply({ error: 'last_moderator' }, 409);
      return reply(data([mod('p1', 'خالد', true), mod('p2', 'فهد')]));
    });
    vi.stubGlobal('fetch', f);
    render(<FamilyModeratorsSection family="f1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'أزل من المشرفين' }));
    expect(screen.getByText(/ينتهي إشراف فهد/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'أكّد الإزالة' }));
    expect(await screen.findByText('أُزيل من المشرفين.')).toBeTruthy();
    expect(f.mock.calls.some(c => String(c[0]) === '/api/families/f1/moderators/p2/remove')).toBe(true);
    // A concurrent step-down by the other moderator made this one the last: the server refuses, the screen says why.
    fireEvent.click(await screen.findByRole('button', { name: 'تنحَّ عن الإشراف' }));
    fireEvent.click(screen.getByRole('button', { name: 'أكّد التنحي' }));
    expect(await screen.findByText(/أنت آخر مشرف للعائلة/)).toBeTruthy();
  });

  it('no maximum (D-304): at six moderators a moderator can still add another, and no limit is mentioned', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply(data(['a', 'b', 'c', 'd', 'e', 'f'].map((k, i) => mod(k, `اسم ${k}`, i === 0))))));
    render(<FamilyModeratorsSection family="f1" />);
    expect(await screen.findByText(/للعائلة ٦ مشرفين\./)).toBeTruthy();
    expect(screen.getByLabelText(/أضف مشرفًا/)).toBeTruthy();
    expect(screen.queryByText(/الحد الأعلى|على الأكثر/)).toBeNull();
  });

  it('family settings send the edited version; another moderator\'s save in between reloads his version', async () => {
    const r = (scope: string, approval: string) => ({ scope, approval });
    const flexible = Object.fromEntries(['family_name', 'add_paternal', 'add_completion', 'name_paternal', 'name_completion', 'facts', 'status_first', 'status_sensitive', 'relation_change', 'remove', 'merge', 'import', 'content', 'direct_help']
      .map(k => [k, k === 'family_name' || k === 'import' ? r('MODERATOR', 'DIRECT') : r('ALL', 'DIRECT')]));
    const balanced = { ...flexible, content: r('ALL', 'MODERATOR_APPROVAL') };
    const settings = (version: number, rules = flexible) => ({ family: 'f1', name: 'الاصطناعي', mode: 'flexible', modeLabel: 'مرنة', version, rules, canEdit: true, templates: { flexible, balanced, conservative: balanced } });
    let gets = 0;
    const f = vi.fn((u: string, i?: RequestInit) => {
      if (String(u).includes('/moderators')) return reply(data([mod('p1', 'خالد', true), mod('p2', 'فهد')]));
      if (i?.method === 'PUT') return reply({ error: 'policy_changed', version: 2 }, 409);
      return reply(gets++ === 0 ? settings(1) : settings(2, balanced));
    });
    vi.stubGlobal('fetch', f);
    render(<FamilySettingsPage search="?family=f1" />);
    fireEvent.click(await screen.findByRole('radio', { name: /متوازنة/ }));
    fireEvent.click(screen.getByRole('button', { name: 'احفظ الإعدادات' }));
    expect(await screen.findByText(/غيّر مشرف آخر الإعدادات/)).toBeTruthy();
    const put = f.mock.calls.find(c => c[1]?.method === 'PUT')!;
    expect(JSON.parse(String(put[1]!.body)).expectedVersion).toBe(1);
    await waitFor(() => expect(gets).toBe(2));
    expect(await screen.findByRole('heading', { name: 'مشرفو العائلة' })).toBeTruthy();
  });
});
