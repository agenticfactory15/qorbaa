// #260 REC-05/REC-13: initial tree load against PostgreSQL, per build, on the same synthetic tree (D-057; seed-large.mjs).
// Times the services behind the first tree screen (GET /api/tree/focus/:me and /api/tree/recent) and the search,
// cold (first call, empty kinship cache) and warm (5 calls), and counts SQL queries per call.
// Usage: DATABASE_URL=postgres://…/<db> node tools/recovery/bench-tree-db.cjs <services/api dist dir> [label]
process.env.NODE_ENV = 'production'; process.env.PUSH_WORKER = 'off'; process.env.MAINTENANCE_WORKER = 'off';
process.env.NOTES_KEY ??= 'bench-only-synthetic-key-not-a-secret-0000000000';
const path = require('node:path');
const dist = path.resolve(process.argv[2]);
const label = process.argv[3] ?? dist;
const { NestFactory } = require(require.resolve('@nestjs/core', { paths: [dist] }));
const { AppModule } = require(path.join(dist, 'app.module.js'));
const { PG } = require(path.join(dist, 'db', 'db.js'));
const { TreeService } = require(path.join(dist, 'tree', 'tree.service.js'));

(async () => {
  const app = await NestFactory.createApplicationContext(AppModule, { logger: false });
  const pool = app.get(PG);
  let queries = 0;
  const q = pool.query.bind(pool);
  pool.query = (...a) => { queries++; return q(...a); };
  const { rows: [me] } = await q('select p.id as person, p.account_id as account, (select count(*)::int from person) as persons from person p where p.account_id is not null limit 1');
  const tree = app.get(TreeService);
  const time = async (name, fn) => {
    const out = [];
    for (let i = 0; i < 6; i++) {
      queries = 0;
      const t = process.hrtime.bigint();
      await fn();
      out.push({ ms: Number(process.hrtime.bigint() - t) / 1e6, queries });
    }
    const warm = out.slice(1).map(x => x.ms).sort((a, b) => a - b);
    return { name, coldMs: Math.round(out[0].ms), warmMedianMs: Math.round(warm[2]), warmMaxMs: Math.round(warm[4]), queries: out[1].queries };
  };
  const res = [];
  res.push(await time('focus(me)', () => tree.focus(me.account, me.person)));
  res.push(await time('recent', () => tree.recent(me.account)));
  res.push(await time('search «محمد»', () => tree.search(me.account, 'محمد')));
  console.log(JSON.stringify({ label, persons: me.persons, rss_MB: Math.round(process.memoryUsage().rss / 1048576), res }));
  await app.close();
})().catch(e => { console.error(e); process.exit(1); });
