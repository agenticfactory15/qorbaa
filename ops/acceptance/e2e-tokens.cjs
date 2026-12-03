const { resolve } = require('node:path');
const { testDatabase } = require('./e2e-gate.cjs');
const path = resolve(process.argv[2] || 'services/api');
const { createPool } = require(path + '/dist/db/db');
const { InvitesService } = require(path + '/dist/invites/invites.service');
(async () => {
  const pool = createPool(testDatabase(process.env.QORBAA_E2E_DATABASE_URL || process.env.DATABASE_URL));
  const inviter = (await pool.query(`select account_id from person where account_id is not null limit 1`)).rows[0].account_id;
  const out = {};
  for (const [key, given] of [['noura', 'نورة'], ['salman', 'سلمان']]) {
    const id = (await pool.query(`select p.id from person p join person_name n on n.person_id = p.id where n.given = $1 and p.account_id is null limit 1`, [given])).rows[0].id;
    out[key] = await new InvitesService(pool).createPersonal(inviter, id, given);
  }
  console.log(JSON.stringify(out));
  await pool.end();
})();
