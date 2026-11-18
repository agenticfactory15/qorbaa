// Builds index.html (one self-contained page) from src.html and the design-system tokens.
// Usage: node prototype/person-card-r1/build.mjs   (run `pnpm --filter @qurba/tokens build` first)
import { readFileSync, writeFileSync } from 'node:fs';
const here = p => new URL(p, import.meta.url);
const tokens = readFileSync(here('../../packages/tokens/dist/tokens.css'), 'utf8');
writeFileSync(here('./index.html'), readFileSync(here('./src.html'), 'utf8').replace('/*TOKENS*/', tokens));
console.log('prototype/person-card-r1/index.html written');
