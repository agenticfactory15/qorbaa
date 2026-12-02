// Writes out/<name>.srt from an episode's timeline (the same cues as the burned-in captions).
// Usage: node --experimental-strip-types scripts/series-srt.mjs ep1
const ep = process.argv[2];
const mod = await import(new URL(`../src/series/${ep}.ts`, import.meta.url));
const cues = mod[`${ep.toUpperCase()}_CUES`];
const ts = s => { const ms = Math.round(s * 1000); const h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60, sec = Math.floor(ms / 1000) % 60, r = ms % 1000; return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')},${String(r).padStart(3, '0')}`; };
const out = cues.map((c, i) => `${i + 1}\n${ts(c.from)} --> ${ts(c.to)}\n${c.text}\n`).join('\n');
(await import('node:fs')).writeFileSync(new URL(`../out/qurba-series-${ep}.srt`, import.meta.url), out);
console.log(cues.length, 'cues');
