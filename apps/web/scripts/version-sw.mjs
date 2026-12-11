import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const dist = new URL('../dist/', import.meta.url);
const worker = new URL('sw.js', dist);
const hash = createHash('sha256');
for (const file of ['index.html', 'launch.js', 'icons/qurba-192.png', 'icons/qurba-favicon.svg', 'sw.js']) {
  hash.update(createHash('sha256').update(await readFile(new URL(file, dist))).digest());
}
const revision = hash.digest('hex').slice(0, 16);
const source = await readFile(worker, 'utf8');
const html = await readFile(new URL('index.html', dist), 'utf8');
const entryAssets = [...new Set([...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(match => match[1]))];
const output = source.replace(/(qurba-(?:shell|assets)-v3)'/g, (_, cacheName) => `${cacheName}-${revision}'`)
  .replace(/const PRECACHE = (\[[^;]+\]);/, (_, precache) => `const PRECACHE = [...${precache}, ...${JSON.stringify(entryAssets)}];`);
await writeFile(worker, output);
