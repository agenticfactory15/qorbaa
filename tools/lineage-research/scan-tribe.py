#!/usr/bin/env python3
"""Offline, resumable-by-cache page index. A mention is never a family or a lineage assertion."""
import argparse, hashlib, json, pathlib, re
p=argparse.ArgumentParser();p.add_argument('--input',required=True);p.add_argument('--source',required=True);p.add_argument('--url',required=True);p.add_argument('--output',required=True);a=p.parse_args()
rows=[];branch=re.compile(r'المصاليخ|المنابهة|العمارات|السلقا|الرولة|الفدعان|ولد علي|ولد سليمان|الهزازنة|الدهامشة|التواجرة|التواجر|أبو رباع|أبورباع|الجلاس|الحبلان|الأشاجعة|ضنا مسلم')
for n,text in enumerate(pathlib.Path(a.input).read_text().split('PAGE_SEPARATOR'),1):
    clean=re.sub(r'\s+',' ',re.sub(r'[\u064b-\u065f\u0670ـ]','',text))
    mentions=len(re.findall(r'\bعنزة\b',clean));related=sorted(set(branch.findall(clean)))
    rows.append({'source_id':a.source,'digital_page':str(n),'locator':a.url+'#digital-page='+str(n),'content_hash':hashlib.sha256(text.encode()).hexdigest(),'tribe_mentions':mentions,'related_branch_mentions':related,'state':'needs_entry_review' if mentions or related else 'no_literal_match','genealogy_approved':False})
out=pathlib.Path(a.output);out.mkdir(parents=True,exist_ok=True);out.joinpath('page-index.jsonl').write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in rows));summary={'source_id':a.source,'pages_scanned':len(rows),'tribe_mention_pages':sum(r['tribe_mentions']>0 for r in rows),'related_branch_only_pages':sum(r['tribe_mentions']==0 and bool(r['related_branch_mentions']) for r in rows),'approved':0,'exhaustive_census':False};out.joinpath('summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2));print(json.dumps(summary))
