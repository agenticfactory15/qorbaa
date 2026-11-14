// Local empty test database only. No production URL, migration of occupied DB, or implicit commit.
import {readFileSync,readdirSync} from 'node:fs';
import {connect} from './database.mjs';
const pool=await connect(process.env.LINEAGE_TEST_DATABASE_URL??'');
const c=await pool.connect();
try{
 if((await c.query("select 1 from information_schema.tables where table_schema='public' and table_type='BASE TABLE' limit 1")).rowCount)throw Error('bootstrap requires an empty public schema');
 await c.query('begin');
 const dir=new URL('../../services/api/migrations/',import.meta.url);
 for(const f of readdirSync(dir).filter(f=>/^\d{3}_.*\.sql$/.test(f)).sort())await c.query(readFileSync(new URL(f,dir),'utf8'));
 await c.query(process.argv.includes('--commit')?'commit':'rollback');console.log({committed:process.argv.includes('--commit')});
}catch(e){await c.query('rollback');throw e;}finally{c.release();await pool.end();}
