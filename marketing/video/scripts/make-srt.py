#!/usr/bin/env python3
"""Writes out/qurba-ad.ar.srt from the cues in src/timeline.ts (the same cues burned into the film)."""
import re, pathlib
root = pathlib.Path(__file__).resolve().parent.parent
src = (root / 'src/timeline.ts').read_text(encoding='utf8')
cues = []
for m in re.finditer(r"clip\('(v\d+)', ([\d.]+), [\d.]+, \[(.*?)\]\),\n", src, re.S):
    at = float(m.group(2))
    for a, b, text in re.findall(r"\[([\d.]+), ([\d.]+), '([^']*)'\]", m.group(3)):
        cues.append((at + float(a), at + float(b) + 0.2, text))
cues.sort()
def ts(s):
    ms = round(s * 1000); h, ms = divmod(ms, 3600000); m_, ms = divmod(ms, 60000); s_, ms = divmod(ms, 1000)
    return f'{h:02}:{m_:02}:{s_:02},{ms:03}'
out = []
for i, (a, b, text) in enumerate(cues, 1):
    nxt = cues[i][0] if i < len(cues) else b
    out.append(f'{i}\n{ts(a)} --> {ts(min(b, nxt - 0.02))}\n‫{text}‬\n')
(root / 'out').mkdir(exist_ok=True)
(root / 'out/qurba-ad.ar.srt').write_text('\n'.join(out), encoding='utf8')
print(len(cues), 'cues')
