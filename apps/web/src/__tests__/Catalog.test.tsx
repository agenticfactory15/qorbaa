import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Root } from '../Root';

// Tribe catalog screens (D-107). services/api/test/catalog.test.ts covers the server for real.
const reply = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const T = '11111111-1111-1111-1111-111111111111', F = '22222222-2222-2222-2222-222222222222';
const src = { title: 'مرجع اصطناعي', author: 'مؤلف', volume: '1', page: '12', heading: '' };
const fakhdh = {
  id: F, name: 'فخذ الثاني', kind: 'fakhdh', qurba: null,
  parents: [{ id: T, name: 'بطن الأول', kind: 'branch', claim: { id: 'a', text: 'x', status: 'approved', source: src, excerpt: null, reviewer: 'فهد', reason: 'ok' } }],
  children: [
    { id: 'c1', name: 'آل الاصطناعي', kind: 'family', inQurba: true, groupId: 'g1', otherParents: 0, sources: 1 },
    { id: 'c2', name: 'آل البعيد', kind: 'family', inQurba: false, groupId: null, otherParents: 1, sources: 1 },
  ],
  facts: [], disputed: [], linkable: [],
  pending: [{ id: 'p1', text: 'آل النموذجي من فخذ الثاني', status: 'extracted', source: src, excerpt: 'نص', reviewer: null, reason: null }],
};

describe('tribe catalog', () => {
  it('lists the tribes with how many of their families are in Qurba', async () => {
    vi.stubGlobal('fetch', vi.fn(() => reply([{ id: T, name: 'قبيلة المثال', families: 3, inQurba: 1, groupId: null, mine: true }, { id: null, name: 'قبيلة أخرى', families: 0, inQurba: 0, groupId: null, mine: false }])));
    render(<Root path="/tribes" search="" />);
    expect(await screen.findByRole('link', { name: /قبيلة المثال.*قبيلتك.*٣ عائلة في المراجع · ١ منها في قُربى/ })).toBeTruthy();
    expect(screen.getByText(/في قُربى، ولا مراجع لها بعد/)).toBeTruthy();
  });

  it('shows families in boxes marked «في قُربى» or not, the source, and lets a member review what waits', async () => {
    const fetch = vi.fn((url: string, init?: RequestInit) => String(url).includes('/review') ? reply({ status: 'approved' }) : reply(fakhdh));
    vi.stubGlobal('fetch', fetch);
    render(<Root path={`/lineage/${F}`} search="" />);
    expect(await screen.findByRole('heading', { name: 'فخذ الثاني' })).toBeTruthy();
    expect(screen.getByRole('link', { name: /آل الاصطناعي في قُربى/ })).toBeTruthy();
    expect(screen.getByRole('link', { name: /آل البعيد ليست في قُربى لها رواية أخرى/ })).toBeTruthy();
    expect(screen.getAllByText(/مرجع اصطناعي، مؤلف، ج١، ص١٢/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByText(/بانتظار المراجعة/));
    fireEvent.click(screen.getByRole('button', { name: 'اعتمد' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'راجعت المرجع' } });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'اعتمد' })); });
    const call = fetch.mock.calls.find(c => String(c[0]).includes('/review'))! as unknown[];
    expect(JSON.parse(String((call[1] as RequestInit).body))).toEqual({ decision: 'approve', reason: 'راجعت المرجع' });
  });

  it('differing narrations are listed side by side, never settled', async () => {
    const two = { ...fakhdh, kind: 'family', name: 'آل البعيد', children: [], pending: [], parents: [fakhdh.parents[0], { ...fakhdh.parents[0], id: F, name: 'فخذ الثاني', kind: 'fakhdh' }] };
    vi.stubGlobal('fetch', vi.fn(() => reply(two)));
    render(<Root path={`/lineage/${F}`} search="" />);
    expect(await screen.findByRole('heading', { name: 'روايات مختلفة في نسبها' })).toBeTruthy();
    expect(screen.getByText(/ولا نرجّح بينها/)).toBeTruthy();
    expect(screen.getByText('ليست في قُربى بعد')).toBeTruthy();
  });
  it('D-111: shows sourced biographies and searches the complete directory by aliases', async () => {
    const data = {...fakhdh, pending:[], profile:[{body:'نبذة تركيبية مسندة.',sources:[src]}],families:[
      {id:'f1',name:'آل الاصطناعي',aliases:['آل البديل'],qualifier:'موطن اصطناعي',association:'lineage'},
      {id:'f2',name:'آل التاريخي',aliases:[],qualifier:'موطن آخر',association:'historical'}]};
    vi.stubGlobal('fetch',vi.fn(()=>reply(data)));
    render(<Root path={`/lineage/${F}`} search="" />);
    expect(await screen.findByText('نبذة تركيبية مسندة.')).toBeTruthy();
    expect(screen.getByText('العوائل في المراجع (٢)')).toBeTruthy();
    expect(screen.getByText('ارتباط تاريخي؛ ليس إثبات نسب')).toBeTruthy();
    fireEvent.change(screen.getByRole('textbox',{name:'ابحث باسم العائلة أو اسمها الآخر'}),{target:{value:'البديل'}});
    expect(screen.getByRole('link',{name:'آل الاصطناعي آل البديل'})).toBeTruthy();
    expect(screen.queryByText('آل التاريخي')).toBeNull();
  });

  it('D-111: a family known only by an unsettled narration gets a biography labelled as unsettled', async () => {
    vi.stubGlobal('fetch',vi.fn(()=>reply({...fakhdh,kind:'family',children:[],profile:[],pending:[],unsettledProfile:[{id:'oral',text:'رواية اصطناعية تحتاج توثيق الموطن.',source:src,status:'disputed'}]})));
    render(<Root path={`/lineage/${F}`} search="" />);
    expect(await screen.findByRole('heading',{name:'نبذة — رواية مختلف عليها'})).toBeTruthy();
    expect(screen.getByText('رواية اصطناعية تحتاج توثيق الموطن.')).toBeTruthy();
    expect(screen.getByText(/لا تُعامل كنسب مؤكد/)).toBeTruthy();
  });

});
