#!/usr/bin/env python3
"""Conservative offline adapter for the *family-entry chapter* of book 8479.
Retains the original only in the private fetch cache. Emits original factual summaries,
source page + heading + offset, and review-only structured suggestions. Never approves.
"""
import argparse, html, json, pathlib, re
p=argparse.ArgumentParser();p.add_argument('--cache',required=True);p.add_argument('--output',required=True);a=p.parse_args();cache=pathlib.Path(a.cache);out=pathlib.Path(a.output);out.mkdir(parents=True,exist_ok=True)
facts=[];inventory=[];calibration=[]
def clean(s):return re.sub(r'[\u064b-\u065f\u0670ـ]','',html.unescape(re.sub('<[^>]+>','',s))).strip()
for n in range(1,177):
 meta=cache/f'{n}.json'
 if not meta.exists():r={'url':f'https://thahabi.org/book/8479/read/{n}','state':'pending','reason':'not fetched'}
 else:r=json.loads(meta.read_text())
 base={'edition':'نسخة ذهبي الرقمية؛ الطبعة غير مثبتة','volume':'غير مثبت','digital_page':str(n),'entry_heading':'صفحة '+str(n),'locator':r['url']}
 if r['state']!='fetched':inventory.append({**base,'state':'blocked' if r['state']=='blocked' else 'pending','reason':r.get('reason','unavailable')});continue
 s=(cache/f'{n}.html').read_text();m=re.search(r'<section data-page="'+str(n)+r'"[^>]*>(.*?)</section>',s,re.S)
 if not m:inventory.append({**base,'state':'manual_review','reason':'source layout not recognized; no main page section'});continue
 spans=[(int(o),clean(t)) for o,t in re.findall(r'<span data-o="(\d+)">(.*?)</span>',m.group(1),re.S)]
 if n<64 or n>171:inventory.append({**base,'state':'manual_review','reason':'read context/bibliography outside family-entry chapter; no family inferred'});continue
 found=0
 for i,(offset,title) in enumerate(spans):
  if not re.match(r'^[·•]\s*[^:]{2,70}$',title):continue
  name=re.sub(r'^[·•]\s*','',title).strip();body=[]
  for _,t in spans[i+1:]:
   if t.startswith(('·','•')):break
   body.append(t)
  first=' '.join(body[:2]);res=re.match(r'^في\s+(.+?)(?=\s+من\s|،|\.\s|$)',first)
  if not res:continue
  locations=re.findall(r'\(([^)]+)\)',res.group(1))
  locations=[x for x in locations if not re.search(r'[¬0-9٠-٩]',x)]
  if not locations:continue
  sa={'الزلفي','الأسياح','بريدة','عنيزة','حائل','حايل','بقعا','بقعاء','الرياض','الغاط','أرطاوي الرقاص','خضيرا','رواق','المذنب','الجوف','روضة المستجدة','طريف','الروضة','القصيم','أم حزم','الرس','الربيعية','الطائف','أرطاوي','الدمام'}
  country='SA' if any(x in sa for x in locations) else 'other' if all(x in {'الكويت','الزبير','البصرة','بغداد'} for x in locations) else 'unknown'
  if country=='unknown':continue
  kind='nisba_label' if name=='الأسعدي' else 'branch' if re.match(r'^آل .+ بن ',name) else 'family'
  qualifier='، '.join(locations);url=r['url']+f'#offset={offset}'
  parent=re.search(r'من\s*\(([^)]+)\)',first)
  chain=[]
  if parent and parent.group(1) not in {'الأساعدة','عتيبة'}:chain.append({'name_ar':parent.group(1),'kind':'unknown'})
  chain.append({'name_ar':'الأساعدة','kind':'branch'})
  facts.append({**base,'root_evidence_page':'26','root_evidence_locator':'https://thahabi.org/book/8479/read/26','extraction_method':'html-rule-candidate','source_content_hash':r.get('sha256'),'entry_heading':name,'locator':url,'entry':{'name_ar':name,'qualifier':qualifier,'kind':kind,'scope_country':country,'tribe':'عتيبة','classification_basis':'عنوان مدخل مستقل في فصل الأسر الأسعدية المتحضرة مع موطن صريح؛ النوع مرشح للمراجعة','summary_ar':f'يعرض فصل حاضرة الأساعدة مدخل {name} في {qualifier}؛ تبقى تفاصيل الفرع قيد المراجعة.','lineage_chain':chain}})
  calibration.append({'page':n,'heading':name,'offset':offset,'locator':url,'review_status':'parser_suggestion_not_human_checked','geographic_scope':country,'kind':kind});found+=1
 inventory.append({**base,'state':'manual_review','reason':'family chapter parsed; continuation and unrecognized passages still require review; extracted headings='+str(found)})
for name,rows in [('facts.jsonl',facts),('inventory.jsonl',inventory),('calibration.jsonl',calibration)]:
 (out/name).write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in rows))
print(json.dumps({'family_entry_suggestions':len(facts),'page_inventory':len(inventory),'sa_family_suggestions':sum(r['entry']['kind']=='family' and r['entry']['scope_country']=='SA' for r in facts)}))
