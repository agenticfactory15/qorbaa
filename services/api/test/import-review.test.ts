/* eslint-disable @typescript-eslint/no-explicit-any */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ged } from '@qurba/gedcom';
import { rollbackPreview, planned, resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// WP1 review follow-ups: a body choice changed after the plan refuses the commit (D08); the undo of an import does not
// duplicate a link that is already in the tree (D-152). Synthetic names only (D-057).
const file = ged([
  { x: '@I1@', name: 'فهد', sex: 'M', birt: '1990' }, { x: '@I2@', name: 'ظافر', sex: 'M', birt: '2015' }, { x: '@I3@', name: 'ظاهر', sex: 'M', birt: '2016' },
], [{ x: '@F1@', h: '@I1@', c: ['@I2@', '@I3@'] }]);

describe.skipIf(!testUrl)('WP1 review follow-ups', () => {
  const ctx = {} as Ctx;
  beforeAll(async () => { Object.assign(ctx, await startApp()); });
  afterAll(async () => { await ctx.app?.close(); });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const anchor = () => ({ anchorXref: '@I1@', anchorPersonId: ctx.demo.persons.fahd });
  async function upload() {
    const c = await verified(ctx, 'fahd');
    const id = (await ctx.http().post('/api/imports?name=family.ged').set('cookie', c).set('content-type', 'application/octet-stream').send(Buffer.from(new TextEncoder().encode(file)))).body.id as string;
    return { c, id };
  }
  const n = async (sql: string, args: unknown[] = []) => Number((await ctx.pool.query(sql, args)).rows[0].n);

  it('D08: a body choice changed after the plan (a person left out) is refused as plan_changed and writes nothing', async () => {
    const { c, id } = await upload();
    const { planHash } = await planned(ctx, c, id, { ...anchor(), skip: [] });
    const before = await n('select count(*)::int as n from person_record');
    const stale = await ctx.http().post(`/api/imports/${id}/commit`).set('cookie', c).send({ ...anchor(), skip: ['@I3@'], planHash });
    expect(stale.status).toBe(409);
    expect(stale.body.error).toBe('plan_changed');
    expect(await n('select count(*)::int as n from person_record')).toBe(before);
    // Planned with the same choice, it commits, and he is left out.
    const ok = await ctx.http().post(`/api/imports/${id}/commit`).set('cookie', c).send(await planned(ctx, c, id, { ...anchor(), skip: ['@I3@'] }));
    expect(ok.status).toBe(200);
    expect(await n(`select count(*)::int as n from person_record where import_batch_id = $1 and legacy_id = '@I3@'`, [id])).toBe(0);
  });

  it('D-152: undo keeps a member with his link to the anchor once, when the same link already exists in the tree', async () => {
    const { c, id } = await upload();
    expect((await ctx.http().post(`/api/imports/${id}/commit`).set('cookie', c).send(await planned(ctx, c, id, anchor()))).status).toBe(200);
    const kid = (await ctx.pool.query(`select person_id from person_record where import_batch_id = $1 and legacy_id = '@I2@'`, [id])).rows[0].person_id as string;
    const acc = (await ctx.pool.query('insert into account default values returning id')).rows[0].id as string;
    await ctx.pool.query('update person set account_id = $2 where id = $1', [kid, acc]);
    // The same father link, already recorded on فهد's own record.
    await ctx.pool.query(`insert into relation (type, from_record, to_record, status)
                          select 'PARENT_OF', f.id, k.id, 'confirmed' from person_record f, person_record k
                           where f.person_id = $1 and f.import_batch_id is null and k.import_batch_id = $2 and k.legacy_id = '@I2@'`, [ctx.demo.persons.fahd, id]);
    const rb = await ctx.http().post(`/api/imports/${id}/rollback`).set('cookie', c).send({ confirm: true, fingerprint: (await rollbackPreview(ctx.http, c, id)).fingerprint });
    expect(rb.status).toBe(200);
    expect(rb.body.rollback.keptPeople).toEqual([{ personId: kid, reason: 'member' }]);
    const links = `select count(*)::int as n from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record
                    where r.type = 'PARENT_OF' and fp.person_id = $1 and tp.person_id = $2`;
    expect(await n(links, [ctx.demo.persons.fahd, kid])).toBe(1);
    expect(await n(`select count(*)::int as n from relation r join person_record fp on fp.id = r.from_record where fp.import_batch_id = $1`, [id])).toBe(0);
  });

  it('D-152: undo moves the kept line onto the anchor\'s own record when no such link exists yet', async () => {
    const { c, id } = await upload();
    expect((await ctx.http().post(`/api/imports/${id}/commit`).set('cookie', c).send(await planned(ctx, c, id, anchor()))).status).toBe(200);
    const kid = (await ctx.pool.query(`select person_id from person_record where import_batch_id = $1 and legacy_id = '@I2@'`, [id])).rows[0].person_id as string;
    const acc = (await ctx.pool.query('insert into account default values returning id')).rows[0].id as string;
    await ctx.pool.query('update person set account_id = $2 where id = $1', [kid, acc]);
    expect((await ctx.http().post(`/api/imports/${id}/rollback`).set('cookie', c).send({ confirm: true, fingerprint: (await rollbackPreview(ctx.http, c, id)).fingerprint })).status).toBe(200);
    const own = (await ctx.pool.query(`select r.from_record, fp.import_batch_id from relation r join person_record fp on fp.id = r.from_record join person_record tp on tp.id = r.to_record
                                         where r.type = 'PARENT_OF' and fp.person_id = $1 and tp.person_id = $2`, [ctx.demo.persons.fahd, kid])).rows;
    expect(own).toHaveLength(1);
    expect(own[0].import_batch_id).toBeNull(); // his own record, not one an import brought
  });
});
