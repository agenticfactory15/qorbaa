// @vitest-environment jsdom
import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { fill, heading, searchMyPlace, tap, tearDown, toVerify } from './parityMemberHarness';

// Owner report 2026-12-13: with several matches the journey asked for the grandfather, then stopped with «ما زال في العائلة
// أكثر من شخص…». It must keep asking for the next name up, on the same screen, until one person is left, and the member may
// add higher names himself. POST /api/join/match answers {match:'many', ask:N} when the N-th name can still tell them apart.
afterEach(tearDown);

describe('several people share the names', () => {
  it('asks for the 4th name on the same screen and sends it as ancestors, until one person is left', async () => {
    const w = await toVerify();
    w.on('POST /api/join/match', ({ body: b }) =>
      !b.name.grandfather ? { match: 'many', ask: 3 } : !b.name.ancestors ? { match: 'many', ask: 4 } : { match: 'one', tier: 'exact' });
    await searchMyPlace();
    await heading('بقي اسم جدك');
    await fill('اسم جدك', 'سالم');
    await tap('متابعة');
    await fill(/الاسم الرابع/, 'ناصر');
    expect(screen.queryByText(/لا تكفي الأسماء المسجّلة/)).toBeNull();
    await tap('متابعة');
    await heading('وجدنا مكانًا مطابقًا لاسمك');
    const calls = w.find('POST', '/api/join/match');
    expect(calls[2]!.body.name).toMatchObject({ given: 'فيصل', father: 'عبدالرحمن', grandfather: 'سالم', ancestors: ['ناصر'] });
  });

  it('lets the member add a higher name himself before searching again', async () => {
    const w = await toVerify();
    w.on('POST /api/join/match', ({ body: b }) =>
      !b.name.grandfather ? { match: 'many', ask: 3 } : b.name.ancestors?.length === 2 ? { match: 'one', tier: 'exact' } : { match: 'many', ask: null });
    await searchMyPlace();
    await heading('بقي اسم جدك');
    await fill('اسم جدك', 'سالم');
    await tap('أضف اسمًا أعلى في نسبك');
    await fill(/الاسم الرابع/, 'ناصر');
    await tap('أضف اسمًا أعلى في نسبك');
    await fill(/الاسم الخامس/, 'محمد');
    await tap('متابعة');
    await heading('وجدنا مكانًا مطابقًا لاسمك');
  });

  it('says plainly when the recorded names cannot tell them apart', async () => {
    const w = await toVerify();
    w.on('POST /api/join/match', ({ body: b }) => (!b.name.grandfather ? { match: 'many', ask: 3 } : { match: 'many', ask: null }));
    await searchMyPlace();
    await heading('بقي اسم جدك');
    await fill('اسم جدك', 'سالم');
    await tap('متابعة');
    expect(await screen.findByText(/لا تكفي الأسماء المسجّلة للتمييز بينهم/)).toBeTruthy();
  });
});
