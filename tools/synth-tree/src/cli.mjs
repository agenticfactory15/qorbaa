#!/usr/bin/env node
// Usage: node tools/synth-tree/src/cli.mjs <size> <outDir> [seed]
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { generate, toCsv } from './generate.mjs';

const [size = '10000', out = 'synth-out', seed = '1448'] = process.argv.slice(2);
const { persons, relations, stats } = generate({ size: Number(size), seed: Number(seed) });
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'persons.csv'), toCsv(persons, ['id', 'gender', 'given', 'family', 'gen', 'birth_year', 'life_status', 'registered']));
writeFileSync(join(out, 'relations.csv'), toCsv(relations, ['id', 'type', 'from', 'to', 'status']));
writeFileSync(join(out, 'stats.json'), JSON.stringify(stats, null, 2));
console.log(JSON.stringify(stats));
