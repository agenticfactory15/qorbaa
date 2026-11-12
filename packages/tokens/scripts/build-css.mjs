// Generates dist/tokens.css from design-system/tokens.json: light on :root, dark under prefers-color-scheme and [data-theme="dark"].
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const t = JSON.parse(readFileSync(join(here, '../../../design-system/tokens.json'), 'utf8'));
const theme = id => t.color.tokens.map(c => `  --${c.name}: ${typeof c.value === 'string' ? c.value : c.value[id]};`).join('\n');
const lengths = ['spacing', 'radius', 'size'].flatMap(f => t[f].tokens.map(x => `  --${x.name}: ${x.value};`)).join('\n');
const fonts = Object.entries(t.type.families).map(([k, v]) => `  --font-${k}: ${v};`).join('\n');
const shadow = id => (t.shadow?.tokens ?? []).map(s => `  --${s.name}: ${typeof s.value === 'string' ? s.value : s.value[id]};`).join('\n');
const css = `/* قُربى — generated from design-system/tokens.json. Do not edit. */
:root {\n${theme('light')}\n${shadow('light')}\n${lengths}\n${fonts}\n  color-scheme: light;\n}
@media (prefers-color-scheme: dark) {\n  :root:not([data-theme="light"]) {\n${theme('dark')}\n${shadow('dark')}\n  color-scheme: dark;\n  }\n}
:root[data-theme="dark"] {\n${theme('dark')}\n${shadow('dark')}\n  color-scheme: dark;\n}
`;
mkdirSync(join(here, '../dist'), { recursive: true });
writeFileSync(join(here, '../dist/tokens.css'), css);
console.log('wrote packages/tokens/dist/tokens.css');
