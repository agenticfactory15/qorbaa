import { createPool, migrate } from './db';

// Usage: DATABASE_URL=postgres://… node dist/src/db/migrate-cli.js  (back up first in production: BACKUP-AND-RESTORE.md)
void (async () => {
  const pool = createPool();
  try {
    const applied = await migrate(pool);
    console.log(applied.length ? `applied: ${applied.join(', ')}` : 'up to date');
  } finally {
    await pool.end();
  }
})();
