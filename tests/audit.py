"""Static audit of the .dc.html screens: broken links, self-links, and buttons with no action."""
import json, os, re, sys
from html.parser import HTMLParser

PROJ = sys.argv[1]
files = sorted(f for f in os.listdir(PROJ) if f.endswith('.dc.html'))
canvas = json.load(open(os.path.join(PROJ, 'canvas.json'), encoding='utf-8'))
report = {'broken_links': [], 'self_links': [], 'dead_buttons': [], 'unlisted': [], 'unreachable': []}
inbound = {f: set() for f in files}

class P(HTMLParser):
    def __init__(self, fname):
        super().__init__(convert_charrefs=True)
        self.f = fname; self.stack = []; self.cur = None
    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'a':
            h = a.get('href', '')
            if h.endswith('.dc.html'):
                if h not in files: report['broken_links'].append((self.f, h))
                elif h == self.f: self.cur = ['self', '']
                else: inbound[h].add(self.f)
            elif not h:
                self.cur = ['nohref', '']
        if tag == 'button':
            if 'onclick' not in a and a.get('type') != 'submit':
                self.cur = ['deadbtn', '']
    def handle_data(self, d):
        if self.cur is not None: self.cur[1] += d
    def handle_endtag(self, tag):
        if self.cur and tag in ('a', 'button'):
            kind, txt = self.cur; txt = re.sub(r'\s+', ' ', txt).strip()[:40]
            if kind == 'self': report['self_links'].append((self.f, txt))
            elif kind == 'deadbtn': report['dead_buttons'].append((self.f, txt or '(icon)'))
            self.cur = None

for f in files:
    src = open(os.path.join(PROJ, f), encoding='utf-8').read()
    body = src.split('<script type="text/x-dc"')[0]
    P(f).feed(body)
    if f not in canvas['boards']: report['unlisted'].append(f)
for f, srcs in inbound.items():
    if not srcs and f not in ('Main.dc.html', 'Avatar.dc.html'): report['unreachable'].append(f)
for k, v in report.items():
    print(f'== {k} ({len(v)})')
    for x in v: print('  ', x)

import sys
if report.get('broken_links') or report.get('dead_buttons') or report.get('unlisted'):
    sys.exit(1)
