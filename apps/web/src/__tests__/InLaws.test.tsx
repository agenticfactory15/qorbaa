import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InLawsPage } from '../pages/InLaws';
import { VEILED_NOTE } from '../privacy/veiled';
import { route } from '../frame/analytics';

// D-298 «أصهار العائلة» (synthetic names): two lists of families with a count, couples on tap; «كريمة» has no link.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const data = {
  family: { id: 'fam', name: 'الاصطناعي' },
  daughters: [{ key: 'n:المثالي', name: 'المثالي', couples: [{ ours: { personId: null, name: 'كريمة بنت عبدالله' }, theirs: { personId: 'm1', name: 'ماجد بن حمد' } }] }],
  sons: [
    { key: 'g:x', name: 'التجريبي', couples: [{ ours: { personId: 'f1', name: 'فهد بن عبدالله' }, theirs: { personId: 'w1', name: 'ريم بنت منصور' } }, { ours: { personId: 'f2', name: 'سلمان بن خالد' }, theirs: { personId: 'w2', name: 'أروى بنت سالم' } }] },
    { key: 'none', name: 'لم تُذكر العائلة', couples: [{ ours: { personId: 'f3', name: 'خالد بن سعد' }, theirs: { personId: 'w3', name: 'لمى' } }] },
  ],
};

describe('D-298: «أصهار العائلة»', () => {
  it('two plain lists, each family with its count; tapping shows the couples; «كريمة» links nowhere', async () => {
    const f = vi.fn(() => reply(data));
    vi.stubGlobal('fetch', f);
    render(<InLawsPage id="fam" />);
    expect(await screen.findByRole('heading', { name: 'أصهار عائلة الاصطناعي' })).toBeTruthy();
    expect(String((f.mock.calls[0] as unknown[])[0])).toContain('/api/groups/fam/in-laws');
    const daughters = screen.getByRole('region', { name: 'تزوّجوا من بناتنا' });
    const sons = screen.getByRole('region', { name: 'تزوّجنا من بناتهم' });
    expect(daughters.textContent).toContain('عائلة المثالي · زيجة واحدة');
    expect(sons.textContent).toContain('عائلة التجريبي · زيجتان');
    expect(sons.textContent).toContain('لم تُذكر العائلة · زيجة واحدة');
    expect(sons.textContent).not.toContain('عائلة لم تُذكر');
    fireEvent.click(screen.getByText('عائلة المثالي'));
    expect(screen.getByText('كريمة بنت عبدالله').closest('a')).toBeNull();
    expect(screen.getByRole('link', { name: 'ماجد بن حمد' }).getAttribute('href')).toBe('/tree/m1');
    expect(screen.getByText(VEILED_NOTE)).toBeTruthy();
  });
  it('empty lists say so; a refused family page says it is not available', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply({ family: data.family, daughters: [], sons: [] })));
    render(<InLawsPage id="fam" />);
    expect(await screen.findByText('لم تُسجَّل في الشجرة زيجات لبنات العائلة من عائلات أخرى.')).toBeTruthy();
    expect(screen.queryByText(VEILED_NOTE)).toBeNull();
    cleanup();
    vi.stubGlobal('fetch', vi.fn(() => reply({ error: 'not_found' }, 404)));
    render(<InLawsPage id="other" />);
    expect(await screen.findByRole('heading', { name: 'غير متاح' })).toBeTruthy();
  });
  it('analytics keeps the route only, never the family id', () => {
    expect(route('/family/11111111-2222-3333-4444-555555555555/in-laws')).toBe('/family/:id/in-laws');
  });
});
