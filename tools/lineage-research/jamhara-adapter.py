#!/usr/bin/env python3
"""Offline OCR candidate extraction from the publicly linked S01 txt.
Every page remains reviewable; conservative locality/heading/descent patterns only.
"""
import argparse,hashlib,json,pathlib,re
p=argparse.ArgumentParser();p.add_argument('--input',required=True);p.add_argument('--output',required=True);a=p.parse_args();raw=pathlib.Path(a.input).read_text();pages=raw.split('PAGE_SEPARATOR');out=pathlib.Path(a.output);out.mkdir(parents=True,exist_ok=True)
def norm(s):return re.sub(r'[\u064b-\u065f\u0670ـ]','',s).strip()
facts=[];inventory=[];reject=[]
for n,page in enumerate(pages,1):
 url=f'https://aljam3.com/ar/48648/85640/{n}';base={'edition':'طبعة مزيدة ومنقحة؛ صفحة الحقوق تذكر الأولى 1401 والثانية 1409؛ رقم النسخة يحتاج تثبيتًا','volume':'غير مثبت','digital_page':str(n),'entry_heading':'صفحة '+str(n),'locator':url}
 lines=[norm(x) for x in page.splitlines() if norm(x)];found=0
 for i,line in enumerate(lines):
  # A local family entry must have its own locality and short heading, followed by explicit descent.
  if not re.match(r'^في\s+\S',line) or ' من ' in line or len(line)>90:continue
  for j in range(i+1,min(i+4,len(lines))):
   name=lines[j]
   if not re.search(r'[ء-ي]',name) or name.startswith(('ابناء ','أبناء ','بنو ','بني ','من ')) or len(name)>55 or len(name.split())>5 or re.match(r'^(في |من |ومن |قال |وذكر |واحد|أسر|اسر|هم |وهم |،|\(|[0-9٠-٩])',name):continue
   tail=[]
   for v in lines[j+1:min(j+8,len(lines))]:
    if v.startswith('في '):break
    tail.append(v)
   ancestry=' '.join(tail)
   if not re.match(r'^(من |، من |يرجع نسب|أبناء عم|ابناء عم)',ancestry):continue
   tribes=[t for t,pat in [('بني تميم',r'\bتميم\b'),('بني خالد',r'\b(?:بني|بنو) خالد\b'),('عتيبة',r'\bعتيبة\b'),('شمر',r'\bشمر\b')] if re.search(pat,ancestry)]
   if len(tribes)!=1:reject.append({'page':n,'heading':name,'reason':'ambiguous or absent explicit target tribe'});continue
   tribe=tribes[0];kind='family'
   if name in ['التميمي','الخالدي','العتيبي','الشمري']:kind='nisba_label'
   elif re.match(r'^(بنو |بني )',name) or name in ['الوهبة','الجبور','المهاشير','الأساعدة','الدعوم','المنعات','المزاريع','المشارفة','العرينات','الحفاة','العمور']:kind='branch'
   name=re.sub(r'[()\[\]«»]','',name).strip();place=line.removeprefix('في ').strip()
   if not name or not place:continue
   other=any(w in place for w in ['الكويت','الزبير','بغداد','البصرة','قطر','البحرين'])
   sa=any(w in place for w in ['سدير','القصيم','بريدة','عنيزة','الزلفي','الرياض','المجمعة','الخبراء','البكيرية','حايل','حائل','شقراء','الوشم','أشيقر','اشيقر','العودة','روضة','عشيرة','الحوطة','نجد','ثرمدا','حريملا','الاحساء','الأحساء','الدرعية','الغاط','الرس','قفار','رغبة','القرعاء','الشرقية','المذنب'])
   country='SA' if sa else 'other' if other else 'unknown'
   # Locality text is original fact, not a geographic inference from a nisba.
   facts.append({**base,'extraction_method':'ocr-rule-candidate','entry_heading':name,'locator':url+f'#line={j+1}','source_content_hash':hashlib.sha256(page.encode()).hexdigest(),'entry':{'name_ar':name,'qualifier':place,'kind':kind,'scope_country':country,'tribe':tribe,'classification_basis':'مرشح OCR: موطن مستقل ثم عنوان قصير ونسبة صريحة في كتاب الأسر؛ لم يعتمد بشريًا','summary_ar':f'يسجل النص اسم {name} في {place} مع رواية انتساب إلى {tribe}؛ يلزم فحص صورة المدخل قبل الاعتماد.','disputed':bool(re.search('قيل|يقال|والظاهر|اختلف|وقيل',ancestry))}});found+=1;break
 inventory.append({**base,'state':'manual_review','reason':f'full OCR page scanned; {found} candidate entries; OCR recall/heading boundaries not certified'})
for name,rows in [('facts.jsonl',facts),('inventory.jsonl',inventory),('rejected-patterns.jsonl',reject)]: (out/name).write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in rows))
print(json.dumps({'pages':len(pages),'candidates':len(facts),'sa_family_candidates':sum(r['entry']['kind']=='family' and r['entry']['scope_country']=='SA' for r in facts)}))
