#!/usr/bin/env python3
"""Resumable offline mention index, NOT a genealogy/family classifier.
Records every cached page and its hash, including zero-match pages. No source prose
is emitted. Names containing Khalid alone do not match the tribe expression.
"""
import argparse,html,json,pathlib,re,hashlib
p=argparse.ArgumentParser();p.add_argument('--source',choices=['S01','S04'],required=True);p.add_argument('--input',required=True);p.add_argument('--output',required=True);a=p.parse_args()
out=pathlib.Path(a.output);out.mkdir(parents=True,exist_ok=True)
def clean(s):return re.sub(r'\s+',' ',re.sub(r'[\u064b-\u065f\u0670ـ]','',html.unescape(re.sub('<[^>]+>',' ',s)))).strip()
def hit(s):return len(re.findall(r'\b(?:بني|بنو)\s+خالد\b',clean(s)))
rows=[];seen=set()
if a.source=='S01':
 for n,body in enumerate(pathlib.Path(a.input).read_text().split('PAGE_SEPARATOR'),1):rows.append({'source_id':'S01','digital_page':str(n),'mentions':hit(body),'content_hash':hashlib.sha256(body.encode()).hexdigest(),'review_status':'unreviewed','locator':f'https://aljam3.com/ar/48648/85640/{n}'})
else:
 for file in sorted(pathlib.Path(a.input).glob('*.html'),key=lambda p:int(p.stem)):
  for attrs,body in re.findall(r'<article\s+([^>]*data-seq="\d+"[^>]*)>(.*?)</article>',file.read_text(),re.S):
   get=lambda k:re.search(k+r'="([^"]*)"',attrs).group(1)
   seq=get('data-seq')
   if seq in seen:continue
   seen.add(seq);titles=[]
   for m in re.finditer(r'<h[23][^>]*data-line="(\d+)"[^>]*>(.*?)</h[23]>',body,re.S):
    tail=re.split(r'<h[23]\b',body[m.end():],maxsplit=1)[0]
    if hit(tail):titles.append({'heading':clean(m.group(2)),'line':m.group(1),'status':'mention_only_not_family_classified'})
   rows.append({'source_id':'S04','digital_page':seq,'volume':get('data-vol'),'printed_page':get('data-print-page'),'mentions':hit(body),'headings_to_review':titles,'content_hash':hashlib.sha256(body.encode()).hexdigest(),'review_status':'unreviewed','locator':'https://almusannif.com/books/معجم-اسر-بريده/read?p='+seq})
# Deterministic replace, no network or original state mutation. Reruns resume from cache.
(out/'mention-index.jsonl').write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in rows))
summary={'source_id':a.source,'pages_scanned':len(rows),'pages_with_tribe_mentions':sum(r['mentions']>0 for r in rows),'mentions':sum(r['mentions'] for r in rows),'genealogy_approved':0,'scope_exhausted':False}
(out/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2));print(json.dumps(summary))
