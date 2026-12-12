// Test helper (P3 parity tests): reads a stylesheet as text so structural CSS guards can run in jsdom, which does not lay out.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const appCss = (): string => readFileSync(resolve(process.cwd(), 'src/styles/app.css'), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');

/** Top-level rules only (no @media): [selectors, declarations] in source order. */
function topRules(css: string): [string[], Record<string, string>][] {
  const out: [string[], Record<string, string>][] = [];
  let i = 0;
  while (i < css.length) {
    const open = css.indexOf('{', i);
    if (open < 0) break;
    const head = css.slice(i, open).trim();
    let depth = 1, j = open + 1;
    while (j < css.length && depth > 0) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
    const body = css.slice(open + 1, j - 1);
    if (!head.startsWith('@')) {
      const decl: Record<string, string> = {};
      for (const d of body.split(';')) { const k = d.indexOf(':'); if (k > 0) decl[d.slice(0, k).trim()] = d.slice(k + 1).trim(); }
      out.push([head.split(',').map(s => s.trim().replace(/\s+/g, ' ')), decl]);
    }
    i = j;
  }
  return out;
}

/** The declarations of an exact selector, later rules overriding earlier ones (the cascade for equal specificity). */
export function declarationsOf(css: string, selector: string): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const [sels, decl] of topRules(css)) if (sels.includes(selector)) Object.assign(merged, decl);
  return merged;
}

export const pxOf = (v: string | undefined): number | null => { const m = /^(\d+(?:\.\d+)?)px$/.exec((v ?? '').trim()); return m ? Number(m[1]) : null; };
