'use strict';

const { spawn, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { existsSync, readFileSync } = require('node:fs');
const { createServer } = require('node:net');
const path = require('node:path');
const { testDatabase } = require('./e2e-gate.cjs');

const repo = path.resolve(__dirname, '../..');
const api = path.join(repo, 'services/api');
const origin = 'http://127.0.0.1:8080';
const supervised = [];
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) =>
  /^(PATH|SYSTEMROOT|WINDIR|COMSPEC|TMP|TEMP|TMPDIR|HOME|USERPROFILE|LOCALAPPDATA|APPDATA|LANG)$/i.test(k)));
for (const k of ['QORBAA_E2E_PLAYWRIGHT', 'QORBAA_E2E_CHROMIUM', 'QORBAA_E2E_OUTPUT', 'PLAYWRIGHT_BROWSERS_PATH']) {
  if (process.env[k]) env[k] = process.env[k];
}

function capture(args, cwd) {
  try {
    return execFileSync(process.execPath, args, { cwd, env, encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
  } catch {
    // Never echo raw seed output or credentials into CI.
    throw new Error('Failed to run ' + args[0]);
  }
}

async function portFree(port) {
  const probe = createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen({ host: '127.0.0.1', port, exclusive: true }, resolve);
  });
  await new Promise((resolve, reject) => probe.close(error => error ? reject(error) : resolve()));
}

function start(args, cwd, startupLine) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'ignore'] });
  const processState = { child, listening: false, failed: false };
  let buffer = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', text => {
    buffer = (buffer + text).slice(-8192);
    processState.listening ||= buffer.includes(startupLine);
  });
  child.on('error', () => { processState.failed = true; });
  const finished = new Promise(resolve => {
    child.once('close', resolve);
    child.once('error', resolve);
  });
  supervised.push({ child, finished });
  return processState;
}

async function health(url, state) {
  for (let i = 0; i < 60; i++) {
    if (state.failed || state.child.exitCode !== null || state.child.signalCode !== null) {
      throw new Error('Local process exited: ' + url);
    }
    if (state.listening) {
      try {
        const response = await fetch(url, { signal: AbortSignal.timeout(1000) });
        if (response.ok) return;
      } catch {}
    }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error('Local health check did not become ready: ' + url);
}

async function shutdown() {
  await Promise.all(supervised.reverse().map(async ({ child, finished }) => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    child.kill();
    const deadline = setTimeout(() => child.kill('SIGKILL'), 3000);
    try { await finished; } finally { clearTimeout(deadline); }
  }));
}

async function main() {
  const db = testDatabase(process.env.QORBAA_E2E_DATABASE_URL);
  const evidence = process.env.QORBAA_E2E_OUTPUT;
  if (!evidence || !path.isAbsolute(evidence) || existsSync(evidence)) {
    throw new Error('Set QORBAA_E2E_OUTPUT to a fresh absolute path.');
  }
  await Promise.all([portFree(3100), portFree(8080)]);
  const { randomBytes } = require('node:crypto');
  Object.assign(env, { DATABASE_URL: db, QORBAA_E2E_DATABASE_URL: db, APP_ORIGIN: origin, WEB_ORIGIN: origin,
    HOST: '127.0.0.1', PORT: '3100', NODE_ENV: 'test', NOTES_KEY: randomBytes(32).toString('base64'),
    PUSH_WORKER: 'off', MAINTENANCE_WORKER: 'off' });
  // The acceptance harness mutates data. Start only with a newly provisioned empty database.
  capture(['-e', "const pg=require('pg'); const client=new pg.Client({connectionString:process.env.DATABASE_URL}); (async()=>{await client.connect(); try {const q=await client.query('select count(*)::int as n from information_schema.tables where table_schema = current_schema()');if(q.rows[0].n!==0)process.exitCode=1;}finally{await client.end()}})().catch(()=>process.exitCode=1);"], api);
  capture(['dist/db/migrate-cli.js'], api);
  const seed = capture(['dist/dev/seed-demo.js'], api);
  const token = seed.match(/\/i\/([A-Za-z0-9_-]+)/);
  if (!token) throw new Error('Synthetic seed did not produce the expected invite.');
  const tokens = JSON.parse(capture(['ops/acceptance/e2e-tokens.cjs', api], repo));
  tokens.fahd = token[1];
  if (['fahd', 'noura', 'salman'].some(k => typeof tokens[k] !== 'string' || !/^[A-Za-z0-9_-]+$/.test(tokens[k]))) {
    throw new Error('Synthetic invite format was not recognized.');
  }
  const service = start(['dist/main.js'], api, 'qurba-api listening on 127.0.0.1:3100');
  await health('http://127.0.0.1:3100/healthz', service);
  const proxy = start(['ops/acceptance/e2e-serve.cjs', path.join(repo, 'apps/web/dist')], repo, 'web on 127.0.0.1:8080');
  await health(origin + '/healthz', proxy);
  const journey = spawn(process.execPath, ['ops/acceptance/e2e-journeys.cjs', repo, JSON.stringify(tokens)], {
    cwd: repo, env, stdio: 'ignore',
  });
  const timeout = setTimeout(() => journey.kill(), 300_000);
  let code;
  try { [code] = await once(journey, 'exit'); }
  finally { clearTimeout(timeout); }
  const summary = JSON.parse(readFileSync(path.join(evidence, 'gate-summary.json'), 'utf8'));
  console.log('Synthetic browser acceptance:', JSON.stringify(summary));
  if (code !== 0 || summary.ok !== true) process.exitCode = 1;
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(shutdown);
