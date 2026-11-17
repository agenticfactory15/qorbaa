// Builds index.html (one self-contained page) from src.html, the design-system tokens and the icons of the games
// prototype. Usage: node prototype/home-ihsan-r1/build.mjs   (run `pnpm --filter @qurba/tokens build` first)
import { readFileSync, writeFileSync } from 'node:fs';
const here = p => new URL(p, import.meta.url);
const tokens = readFileSync(here('../../packages/tokens/dist/tokens.css'), 'utf8');
const games = readFileSync(here('../games-r1/src.html'), 'utf8');
const icons = games.slice(games.indexOf('const ICON = {'), games.indexOf('\n', games.indexOf('const LOGO = ')) + 1);
writeFileSync(here('./index.html'), readFileSync(here('./src.html'), 'utf8').replace('/*TOKENS*/', tokens).replace('/*ICONS*/', icons));
console.log('prototype/home-ihsan-r1/index.html written');
