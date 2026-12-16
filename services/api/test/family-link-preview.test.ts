import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { iconVersion } from '../src/family-apps/icon-version';
import { resetDb, startApp, testUrl, verified, type Ctx } from './helpers';

// Owner decision 2026-12-12 (D-290): a family invite link shared in WhatsApp shows the family's name, not Qurba's generic
// preview. Link-preview crawlers on /f/:slug are routed by the edge to GET /api/og/f/:slug. The preview carries the family
// name (or the published family app's name and icon on its own host) and nothing personal: no member names, no counts.
describe.skipIf(!testUrl)('family link preview for WhatsApp (D-290)', () => {
  const ctx = {} as Ctx;
  let prevApps: string | undefined;
  beforeAll(async () => {
    prevApps = process.env.FAMILY_APPS_ENABLED;
    process.env.APP_ORIGIN = 'http://localhost';
    process.env.FAMILY_APPS_ENABLED = '1';
    Object.assign(ctx, await startApp());
  });
  afterAll(async () => {
    await ctx.app?.close();
    delete process.env.APP_ORIGIN;
    if (prevApps === undefined) delete process.env.FAMILY_APPS_ENABLED; else process.env.FAMILY_APPS_ENABLED = prevApps;
  });
  beforeEach(async () => { ctx.demo = await resetDb(ctx.pool); });
  const meta = (html: string, prop: string) => html.match(new RegExp(`<meta property="${prop}" content="([^"]*)"`))?.[1];

  async function share() {
    const c = await verified(ctx, 'fahd');
    const shared = await ctx.http().post('/api/family/share').set('cookie', c).send({ slug: 'ExampleFamily' }).expect(200);
    // The share screen shows the same preview the crawler gets.
    expect(shared.body.preview).toEqual({ title: 'عائلة الاصطناعي في قُربى', description: 'انضم إلى شجرة عائلتك ومجتمعها' });
    return c;
  }

  it('names the family once, with Qurba\'s image, and nothing personal', async () => {
    await share();
    const r = await ctx.http().get('/api/og/f/ExampleFamily').expect(200);
    expect(r.headers['content-type']).toMatch(/^text\/html/);
    expect(meta(r.text, 'og:title')).toBe('عائلة الاصطناعي في قُربى');
    expect(meta(r.text, 'og:description')).toBe('انضم إلى شجرة عائلتك ومجتمعها');
    expect(meta(r.text, 'og:image')).toBe('http://localhost/og-image.png');
    expect(meta(r.text, 'og:url')).toBe('http://localhost/f/ExampleFamily');
    const names = (await ctx.pool.query<{ given: string }>('select given from person_name')).rows.map(n => n.given);
    for (const given of names) expect(r.text).not.toContain(given);
    expect(r.text).not.toMatch(/[0-9٠-٩]+ (فردًا|اسمًا|أفراد)/);
  });

  it('does not double «عائلة» when the stored name already starts with it', async () => {
    const c = await share();
    await ctx.pool.query(`update kin_group set name = 'عائلة الاصطناعي'
      where id = (select group_id from membership where person_id = $1 and basis = 'lineage')`, [ctx.demo.persons.fahd]);
    expect(c).toBeTruthy();
    const r = await ctx.http().get('/api/og/f/ExampleFamily').expect(200);
    expect(meta(r.text, 'og:title')).toBe('عائلة الاصطناعي في قُربى');
  });

  it('an unknown or malformed link gets Qurba\'s generic preview, not an error page', async () => {
    for (const slug of ['NoSuchFamily', 'bad%20name']) {
      const r = await ctx.http().get(`/api/og/f/${slug}`).expect(200);
      expect(meta(r.text, 'og:title')).toBe('قُربى: صِل رحمك');
    }
  });

  it('escapes the family name', async () => {
    await share();
    await ctx.pool.query(`update kin_group set name = '"><script>x</script>'
      where id = (select group_id from membership where person_id = $1 and basis = 'lineage')`, [ctx.demo.persons.fahd]);
    const r = await ctx.http().get('/api/og/f/ExampleFamily').expect(200);
    expect(r.text).not.toContain('<script>x');
    expect(r.text).toContain('&quot;&gt;&lt;script&gt;');
  });

  it('on the published family app\'s own host, uses the app\'s name and icon', async () => {
    const c = await share();
    const account = (await ctx.pool.query('select account_id from person where id=$1', [ctx.demo.persons.fahd])).rows[0].account_id;
    const group = (await ctx.pool.query("select group_id from membership where person_id=$1 and basis='lineage' and status='active'", [ctx.demo.persons.fahd])).rows[0].group_id;
    await ctx.pool.query("insert into role_assignment(account_id,role,scope_type,scope_id) values($1,'family_moderator','group',$2)", [account, group]);
    await ctx.http().put(`/api/family-apps/${group}/draft`).set('cookie', c).send({ subdomainLabel: 'example-app', branding: { name: 'تطبيق الفحص', shortName: 'الفحص', themeColor: '#123E3A' } }).expect(200);
    await ctx.http().post(`/api/family-apps/${group}/publish`).set('cookie', c).send({}).expect(200);
    const { rows: [app] } = await ctx.pool.query<{ id: string; branding: Record<string, unknown> }>('select id, branding from family_app where kin_group_id = $1', [group]);
    const r = await ctx.http().get('/api/og/f/ExampleFamily').set('host', 'example-app.localhost').expect(200);
    expect(meta(r.text, 'og:title')).toBe('تطبيق الفحص');
    // Lead, owner ruling 2026-12-16 (D-273): icon addresses carry ?v= from the stored icon, so a new logo is a new address.
    expect(meta(r.text, 'og:image')).toBe(`http://example-app.localhost/api/family-apps/${app!.id}/icon/512.png?v=${iconVersion(app!.branding)}`);
    // Another family's link on this app's host never borrows the app's identity.
    const general = await ctx.http().get('/api/og/f/NoSuchFamily').set('host', 'example-app.localhost').expect(200);
    expect(meta(general.text, 'og:title')).toBe('قُربى: صِل رحمك');
  });

  // Owner decision 2026-12-13: the app's own address is the invitation. Crawlers of that address get the app's name and icon.
  it('the app address previews with the app\'s name and icon; Qurba\'s own address keeps the generic preview', async () => {
    const c = await share();
    const account = (await ctx.pool.query('select account_id from person where id=$1', [ctx.demo.persons.fahd])).rows[0].account_id;
    const group = (await ctx.pool.query("select group_id from membership where person_id=$1 and basis='lineage' and status='active'", [ctx.demo.persons.fahd])).rows[0].group_id;
    await ctx.pool.query("insert into role_assignment(account_id,role,scope_type,scope_id) values($1,'family_moderator','group',$2)", [account, group]);
    await ctx.http().put(`/api/family-apps/${group}/draft`).set('cookie', c).send({ subdomainLabel: 'example-app', branding: { name: 'تطبيق الفحص', shortName: 'الفحص', themeColor: '#123E3A' } }).expect(200);
    await ctx.http().post(`/api/family-apps/${group}/publish`).set('cookie', c).send({}).expect(200);
    const { rows: [app] } = await ctx.pool.query<{ id: string; branding: Record<string, unknown> }>('select id, branding from family_app where kin_group_id = $1', [group]);
    const r = await ctx.http().get('/api/og/app').set('host', 'example-app.localhost').expect(200);
    expect(meta(r.text, 'og:title')).toBe('تطبيق الفحص');
    // Lead, owner ruling 2026-12-16 (D-273): icon addresses carry ?v= from the stored icon, so a new logo is a new address.
    expect(meta(r.text, 'og:image')).toBe(`http://example-app.localhost/api/family-apps/${app!.id}/icon/512.png?v=${iconVersion(app!.branding)}`);
    expect(meta(r.text, 'og:url')).toBe('http://example-app.localhost/');
    const general = await ctx.http().get('/api/og/app').set('host', 'localhost').expect(200);
    expect(meta(general.text, 'og:title')).toBe('قُربى: صِل رحمك');
  });

  // Owner report 2026-12-14: he chose a palm logo, but WhatsApp showed the generic circles. The wizard sends the chosen logo
  // drawn as PNG; the icon endpoint serves it when it is a real PNG of the right size, otherwise the generic icon.
  it('serves the logo drawn by the wizard as the app icon, and only a real square PNG of the right size', async () => {
    const { deflateSync } = await import('node:zlib');
    const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
    const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcT[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
    const chunk = (t: string, d: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const tc = Buffer.concat([Buffer.from(t), d]); const k = Buffer.alloc(4); k.writeUInt32BE(crc(tc)); return Buffer.concat([l, tc, k]); };
    const png = (size: number) => { const h = Buffer.alloc(13); h.writeUInt32BE(size, 0); h.writeUInt32BE(size, 4); h[8] = 8; h[9] = 2;
      const raw = Buffer.alloc((size * 3 + 1) * size, 7); for (let y = 0; y < size; y++) raw[y * (size * 3 + 1)] = 0;
      return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', h), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]); };
    const url = (b: Buffer) => 'data:image/png;base64,' + b.toString('base64');
    const c = await share();
    const account = (await ctx.pool.query('select account_id from person where id=$1', [ctx.demo.persons.fahd])).rows[0].account_id;
    const group = (await ctx.pool.query("select group_id from membership where person_id=$1 and basis='lineage' and status='active'", [ctx.demo.persons.fahd])).rows[0].group_id;
    await ctx.pool.query("insert into role_assignment(account_id,role,scope_type,scope_id) values($1,'family_moderator','group',$2)", [account, group]);
    const p512 = png(512), p192 = png(192);
    await ctx.http().put(`/api/family-apps/${group}/draft`).set('cookie', c).send({ subdomainLabel: 'example-app',
      branding: { name: 'تطبيق الفحص', shortName: 'الفحص', logoMode: 'symbol', symbol: 2, iconPng: url(p512), iconPng192: url(p192) } }).expect(200);
    await ctx.http().post(`/api/family-apps/${group}/publish`).set('cookie', c).send({}).expect(200);
    const { rows: [app] } = await ctx.pool.query<{ id: string }>('select id from family_app where kin_group_id = $1', [group]);
    const get = async (spec: string) => (await ctx.http().get(`/api/family-apps/${app!.id}/icon/${spec}`).buffer(true).parse((res, cb) => { const d: Buffer[] = []; res.on('data', (x: Buffer) => d.push(x)); res.on('end', () => cb(null, Buffer.concat(d))); }).expect(200)).body as Buffer;
    expect((await get('512.png')).equals(p512)).toBe(true);
    expect((await get('192.png')).equals(p192)).toBe(true);
    // A PNG of the wrong size is not served as the icon: the generic one is.
    await ctx.pool.query("update family_app set branding = jsonb_set(branding, '{iconPng}', to_jsonb($2::text)) where id = $1", [app!.id, url(p192)]);
    expect((await get('512.png')).equals(p192)).toBe(false);
  });
});
