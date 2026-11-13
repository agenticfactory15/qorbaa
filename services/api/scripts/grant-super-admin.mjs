// Operator only: grants the super admin role to the account of a person (or an account id). Run on the server, never from the app.
// Usage: pnpm --filter @qurba/api build && DATABASE_URL=… node scripts/grant-super-admin.mjs <person-or-account-uuid>
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { createPool } = require('../dist/db/db.js');
const id = process.argv[2];
if (!/^[0-9a-f-]{36}$/.test(id ?? '')) { console.error('usage: grant-super-admin.mjs <uuid>'); process.exit(2); }
const pool = createPool();
try {
  const r = await pool.query('select coalesce((select account_id from person where id = $1), (select id from account where id = $1)) as acc', [id]);
  const acc = r.rows[0]?.acc;
  if (!acc) throw new Error('no account for this id');
  await pool.query(`insert into role_assignment (account_id, role, scope_type) values ($1, 'super_admin', 'global')`, [acc]);
  await pool.query(`insert into audit_log (actor_account_id, action, object_ref) values (null, 'role.grant_super_admin_cli', $1)`, [`account:${acc}`]);
  console.log('super admin granted to account', acc);
} finally { await pool.end(); }
