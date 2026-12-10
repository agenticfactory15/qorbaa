import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ged } from '@qurba/gedcom';
import { planned, resetDb, startApp, testUrl, type Ctx } from './helpers';

// Owner's three reports after importing his own file (synthetic data only, D-057): the «started alone» card stayed after
// an import, the father from the file was not found above him, and the family page counted two names.
describe.skipIf(!testUrl)('a member who started alone and imports his own file', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const http = () => ctx.http();
  const cookieOf = (r: { headers: Record<string, unknown> }) => String(r.headers['set-cookie']).split(';')[0]!;
  const upload = (c: string, text: string) => http().post('/api/imports?name=family.ged').set('cookie', c).set('content-type', 'application/octet-stream').send(Buffer.from(new TextEncoder().encode(text)));
  // خالد signs up alone with his father سعد. The file has him, his father, his grandfather منصور, two uncles and his children.
  const file = (sur: string) => ged([
    { x: '@I1@', name: 'خالد', sur, sex: 'M', birt: '1990' }, { x: '@I2@', name: 'سعد', sur, sex: 'M', birt: '1960' }, { x: '@I3@', name: 'منصور', sur, sex: 'M', deat: true },
    { x: '@I4@', name: 'ناصر', sur, sex: 'M', birt: '1962' }, { x: '@I5@', name: 'بدر', sur, sex: 'M', birt: '1965' }, { x: '@I6@', name: 'فيصل', sur, sex: 'M', birt: '2015' },
    { x: '@I7@', name: 'هند', sur: 'الغامدي', sex: 'F', birt: '1992' },
  ], [{ x: '@F1@', h: '@I3@', c: ['@I2@', '@I4@', '@I5@'] }, { x: '@F2@', h: '@I2@', c: ['@I1@'] }, { x: '@F3@', h: '@I1@', w: '@I7@', c: ['@I6@'] }]);

  for (const sur of ['', 'الفلاني', 'الدخيل']) {
    it(`alone card, father from the file and family count (file surname «${sur || 'none'}»)`, async () => {
      const s = await http().post('/api/join/start').send({ family: 'الفلاني', noTribe: true, gender: 'm', name: { given: 'خالد', father: 'سعد' } });
      const c = cookieOf(s);
      const before = (await http().get('/api/tree/focus/me').set('cookie', c)).body;
      expect(before.person.alone).toBe(true);
      const g = (await http().get('/api/groups/mine').set('cookie', c)).body.find((x: { kind: string }) => x.kind === 'family').id as string;
      const total = async () => (await http().get(`/api/groups/${g}`).set('cookie', c)).body.stats.total as number;
      expect(await total()).toBe(2);
      const groupsBefore = (await ctx.pool.query(`select count(*)::int as n from kin_group where kind = 'family'`)).rows[0].n;
      const id = (await upload(c, file(sur))).body.id;
      const r = await http().post(`/api/imports/${id}/commit`).set('cookie', c).send(await planned(ctx, c, id, { anchorXref: '@I1@', anchorPersonId: before.me }));
      expect(r.body.state).toBe('committed');
      const pend = (await http().get('/api/changes/pending').set('cookie', c)).body;
      for (const p of pend) await http().post(`/api/changes/${p.id}/answer`).set('cookie', c).send({ answer: 'yes' });
      const after = (await http().get('/api/tree/focus/me').set('cookie', c)).body;
      const fathers = (await ctx.pool.query(`select p.id from person p join person_name n on n.person_id = p.id where n.given = 'سعد' and p.component_id = (select component_id from person where id = $1)`, [before.me])).rows;
      expect(after.person.alone).toBe(false); // owner's report (a): his own import's people are relatives, not «nobody»
      // (b) D-095: the father from the file is the father already above him, once; the grandfather and uncles hang from him.
      expect(after.person.nasab.map((n: { name: string }) => n.name)).toEqual(['خالد', 'سعد', 'منصور']);
      expect(after.fatherGeneration.map((n: { name: string }) => n.name).sort()).toEqual(['بدر', 'ناصر', 'سعد'].sort());
      expect(after.fatherId).toBe(before.fatherId);
      expect(fathers).toHaveLength(1);
      // (c) D-193: the whole line is in his family whatever surname the file gives it (or none), in his own group.
      expect(await total()).toBe(6);
      expect((await ctx.pool.query(`select count(*)::int as n from kin_group where kind = 'family'`)).rows[0].n).toBe(groupsBefore); // خالد, سعد, منصور, ناصر, بدر and فيصل; the wife of another family keeps her own (D-193)
    });
  }
});
