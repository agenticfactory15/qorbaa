#!/usr/bin/env python3
"""Offline parsers for S02/S04 public reader snapshots. Candidates, never approvals.
All enumerated pages remain in review: this is not an assertion of perfect OCR/recall.
"""
import argparse,hashlib,html,json,pathlib,re
p=argparse.ArgumentParser();p.add_argument('--source',choices=['S02','S04'],required=True);p.add_argument('--cache',required=True);p.add_argument('--output',required=True);a=p.parse_args();out=pathlib.Path(a.output);out.mkdir(parents=True,exist_ok=True)
def clean(s):return re.sub(r'\s+',' ',re.sub(r'[\u064b-\u065f\u0670ـ]','',html.unescape(re.sub('<[^>]+>',' ',s)))).strip()
def tribe_of(s):
 patterns=[('بني تميم',r'(?:من|الى|إلى)\s+(?:بني |بنو )?تميم\b'),('بني خالد',r'(?:من|الى|إلى)\s+(?:قبيلة )?(?:بني|بنو) خالد\b'),('عتيبة',r'(?:من|الى|إلى)\s+(?:قبيلة )?عتيبة\b'),('شمر',r'(?:من|الى|إلى)\s+(?:قبيلة )?شمر\b')]
 ts=[t for t,pat in patterns if re.search(pat,s)];return ts[0] if len(ts)==1 else None
facts=[];inventory=[];seen=set()
sa_places=['بريدة','القصيم','الزلفي','عنيزة','الرياض','الوشم','سدير','حائل','حايل','بقعا','البكيرية','المريدسية','الحمر','الصباخ','الطرفية','الربيعية','المجمعة','أشيقر','خضيرا','الحجاز','الطائف','نجد','قفار','ثادق','شقراء','خب ','الأحساء']
for file in sorted(pathlib.Path(a.cache).glob('*.json'),key=lambda p:int(p.stem)):
 meta=json.loads(file.read_text());n=meta['page'];url=meta['url'];base={'edition':'الأولى 1401هـ / 1981م؛ بحسب خزانة وتراث' if a.source=='S02' else 'الأولى 1431هـ / 2010م؛ بحسب بيانات قارئ المصنف','volume':'1' if a.source=='S02' else 'غير مثبت','digital_page':str(n),'entry_heading':'صفحة '+str(n),'locator':url}
 if meta['state']!='fetched':inventory.append({**base,'state':'blocked','reason':meta.get('reason','unavailable')});continue
 s=file.with_suffix('.html').read_text()
 if a.source=='S02':
  label=re.search(r'data-r="label">(.*?)</span>',s,re.S)
  if label:
   actual=re.sub(r'[^0-9]','',clean(label.group(1)).translate(str.maketrans('٠١٢٣٤٥٦٧٨٩','0123456789')))
   if actual in seen:continue
   seen.add(actual);base={**base,'printed_page':actual,'digital_page':actual,'locator':url.rsplit('/',1)[0]+'/'+actual}
  m=re.search(r'<div class="txt" id="txt">(.*?)</div>',s,re.S)
  if not m:inventory.append({**base,'state':'manual_review','reason':'reader body not recognized'});continue
  blocks=[]
  for i,body in enumerate(re.findall(r'<p[^>]*>(.*?)</p>',m.group(1),re.S)):
   text=clean(body);label,sep,rest=text.partition(':')
   if sep and 1<len(label)<50:blocks.append((i+1,label,rest))
  pages=[(base,blocks,m.group(1))]
 else:
  pages=[]
  for attrs,body in re.findall(r'<article\s+([^>]*data-seq="\d+"[^>]*)>(.*?)</article>',s,re.S):
   get=lambda name: re.search(name+r'="([^"]*)"',attrs).group(1)
   seq=get('data-seq')
   if seq in seen:continue
   seen.add(seq);b={**base,'digital_page':seq,'printed_page':get('data-print-page'),'volume':get('data-vol'),'locator':url.split('?')[0]+'?p='+seq}
   blocks=[]
   # Exact h2 boundaries, not bibliography/person names embedded in narrative paragraphs.
   matches=list(re.finditer(r'<h[23][^>]*data-line="(\d+)"[^>]*>(.*?)</h[23]>',body,re.S))
   for i,m in enumerate(matches):
    title=clean(m.group(2)).strip(' :؛·-');tail=body[m.end():matches[i+1].start() if i+1<len(matches) else len(body)]
    blocks.append((m.group(1),title,clean(tail)))
   pages.append((b,blocks,body))
 for b,blocks,raw_body in pages:
  found=0
  for offset,name,text in blocks:
   if len(name)>45 or len(name.split())>3 or not re.search('[ء-ي]',name):continue
   if name.startswith(('أوراق','اوراق','وثائق','ذكر','رسالة','وفاة','نهاية','من ','أما ','اما ','عبد ')):continue
   tribe=tribe_of(text[:800])
   if not tribe or clean(name) in [tribe,'تميم','بنو خالد','بني خالد','عتيبة','شمر']:continue
   if a.source=='S04' and not re.search(r'\b(?:أسرة|اسرة|أسر|اسر|متفرع(?:ة|ون))\b',text[:450]):continue
   loc=re.search(r'(?:من أهل|من اهل|أهل|اهل|في)\s+(.{2,80}?)(?=،|\.|\s+وهم|\s+يرجع|$)',text[:450]);place=loc.group(1).strip() if loc else 'الموطن غير مثبت في المقطع'
   country='SA' if any(v in place for v in sa_places) else 'other' if any(v in place for v in ['الكويت','العراق','قطر','الزبير','الشام']) else 'unknown'
   kind='family' if a.source=='S04' else 'fakhdh' if 'فخذ' in text[:100] else 'branch'
   if name in ['التميمي','العتيبي','الشمري','الخالدي']:kind='nisba_label'
   # No silent merge when towns/names match: the source entry's line is its identity.
   locator=b['locator']+'#line='+str(offset)
   facts.append({**b,'entry_heading':name,'locator':locator,'source_content_hash':hashlib.sha256(raw_body.encode()).hexdigest(),'extraction_method':'html-rule-candidate','entry':{'name_ar':name,'qualifier':place,'kind':kind,'scope_country':country,'tribe':tribe,'classification_basis':'مقترح من عنوان مستقل ونسبة صريحة؛ ليس اعتمادًا بشريًا','summary_ar':f'يسجل المقطع {name} مع انتساب مروي إلى {tribe}؛ الموطن في المقطع: {place}.','disputed':bool(re.search('اختلف|وقيل|يقال|خطأ|غلط',text[:450]))}});found+=1
  inventory.append({**b,'state':'manual_review','reason':f'page body scanned; {found} candidate entries; continuation/type/recall need review'})
for name,rows in [('facts.jsonl',facts),('inventory.jsonl',inventory)]: (out/name).write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in rows))
print(json.dumps({'source':a.source,'enumerated_pages':len(inventory),'candidate_entries':len(facts),'sa_family_candidates':sum(r['entry']['kind']=='family' and r['entry']['scope_country']=='SA' for r in facts)}))
