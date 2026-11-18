import { createPool } from '../db/db';
import { backupStatus, recordCheck } from './ops';

// #81: run by the server's backup jobs (ops/oracle/runtime/backup/), never by hand to fake a result.
//   node dist/ops/ops-cli.js record backup ok --bytes=123 --tables=80
//   node dist/ops/ops-cli.js record restore_test fail --note="pg_restore failed"
//   node dist/ops/ops-cli.js status
const args = process.argv.slice(2);
const opt = (k: string) => args.find(a => a.startsWith(`--${k}=`))?.slice(k.length + 3);
void (async () => {
  const pool = createPool();
  try {
    if (args[0] === 'record' && args[1] && (args[2] === 'ok' || args[2] === 'fail')) {
      await recordCheck(pool, args[1], args[2] === 'ok', { bytes: opt('bytes') ? Number(opt('bytes')) : undefined, tables: opt('tables') ? Number(opt('tables')) : undefined, note: opt('note') });
      console.log('recorded');
    } else if (args[0] === 'status') console.log(JSON.stringify(await backupStatus(pool), null, 2));
    else { console.error('usage: ops-cli.js record backup|offsite|restore_test ok|fail [--bytes=N] [--tables=N] [--note=…] | status'); process.exitCode = 2; }
  } catch (e) { console.error(String((e as Error).message)); process.exitCode = 1; } finally { await pool.end(); }
})();
