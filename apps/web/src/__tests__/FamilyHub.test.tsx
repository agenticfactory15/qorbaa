import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FamilyHub } from '../tree/FamilyHub';
import { VEILED_NOTE } from '../privacy/veiled';

// D-295 (6), D-298 (synthetic names): «عائلتي» gathers each family destination once, in four groups; role entries follow
// the server's flags; the import comes first while the tree is almost empty.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const family = (total: number) => ({ id: 'fam', kind: 'family', name: 'الاصطناعي', generations: 3, founder: null, stats: { total, alive: total, deceased: 0, men: total, women: 0, registered: 1, cities: [] }, about: null, parent: null, subgroups: [] });
const hub = (o: { canImport?: boolean; canSettings?: boolean; total?: number; alone?: boolean; familyId?: string | null } = {}) => {
  vi.stubGlobal('fetch', vi.fn(() => reply(family(o.total ?? 40))));
  render(<FamilyHub person={{ id: 'me1', family: 'الاصطناعي', familyId: o.familyId === undefined ? 'fam' : o.familyId, tribe: null, alone: o.alone }}
    canImport={o.canImport ?? false} canSettings={o.canSettings ?? false} onShare={() => undefined} />);
};
const hrefs = () => [...document.querySelectorAll('a')].map(a => a.getAttribute('href'));

describe('D-298: the «عائلتي» hub', () => {
  it('a member: four plain groups, each destination once, no management group', async () => {
    hub();
    await screen.findByText(/٤٠ اسمًا/);
    for (const g of ['عن العائلة', 'الشجرة والتعديلات', 'الدعوة']) expect(screen.getByRole('navigation', { name: g })).toBeTruthy();
    expect(screen.queryByRole('navigation', { name: 'الإدارة' })).toBeNull();
    const all = hrefs();
    expect(new Set(all).size).toBe(all.length);
    for (const h of ['/family/fam', '/family/fam/in-laws', '/elders', '/relatives/city', '/tree/family-connections', '/tribes', '/tree/changes?family=fam', '/tree/edits', '/approvals', '/tree/quality', '/tree/print?root=me1', '/invite']) expect(all).toContain(h);
    for (const h of ['/family-settings?family=fam', '/family-setup', '/import']) expect(all).not.toContain(h);
  });
  it('a moderator with a full tree: management holds settings, setup and import; no banner', async () => {
    hub({ canImport: true, canSettings: true });
    await screen.findByText(/٤٠ اسمًا/);
    const admin = screen.getByRole('navigation', { name: 'الإدارة' });
    expect([...admin.querySelectorAll('a')].map(a => a.getAttribute('href'))).toEqual(['/family-settings?family=fam', '/family-setup', '/import']);
    expect(screen.queryByRole('heading', { name: 'عندك شجرة العائلة في ملف؟' })).toBeNull();
  });
  it('an almost empty tree: the import comes first, once', async () => {
    hub({ canImport: true, total: 6 });
    expect(await screen.findByRole('heading', { name: 'عندك شجرة العائلة في ملف؟' })).toBeTruthy();
    await waitFor(() => expect(hrefs().filter(h => h === '/import')).toHaveLength(1));
  });
  it('his own small tree (server flag) shows the banner before the family loads; never without the right to import', async () => {
    hub({ canImport: true, alone: true, familyId: null });
    expect(screen.getByRole('heading', { name: 'عندك شجرة العائلة في ملف؟' })).toBeTruthy();
    cleanup();
    hub({ canImport: false, alone: true, total: 3 });
    await screen.findByText(/٣ أسماء/);
    expect(hrefs()).not.toContain('/import');
  });
  it('item 30: the «كريمة» note says names follow her choice or her family\'s setting, and links nowhere', () => {
    expect(VEILED_NOTE).toBe('يظهر اسمها لمن تختارهم هي، وإن لم تختر فحسب إعداد عائلتها. ويراها غيرهم باسم «كريمة».');
  });
});
