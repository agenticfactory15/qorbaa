#!/usr/bin/env python3
"""Offline factual candidate extraction, never approval. Private input/cache only.
A family requires an explicit family/household type before any tribal type and an
explicit chain ending at Anazah in the same entry. Missing/ambiguous entries stay
in a review queue. Source OCR is never exported. Same-name ancestor nodes are
qualified by their remaining reported ancestry, not merged on their name alone.
"""
import argparse, hashlib, json, pathlib, re
DIGITS = str.maketrans('٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789')
def norm(s):
    return re.sub(r'\s+', ' ', re.sub(r'[\u064b-\u065f\u0670ـ]', '', s)).strip()
HEAD = re.compile(r'(?<![ء-ي])(?P<name>(?:(?:آل|ال)\s+)?(?:(?:أبا|أبو|ابن)\s+)?(?:(?:عبد|العبد|الجار)\s+)?[ء-ي]+(?:\s*\([^():]{1,28}\))?)\s*[:：]')
FAMILY = re.compile(r'\b(?:أسرة|اسرة|أسر|اسر|عائلة|حمولة)\b')
OTHER = re.compile(r'\b(?:فخذ|بطن|قبيلة|فصيلة|عشيرة|عمارة|جد)\b')
SA = ['بريدة','القصيم','عنيزة','الرس','البكيرية','الزلفي','المجمعة','حريملاء','حريملا','سدير','الرياض','الدرعية','ضرما','الحريق','نعام','ليلى','ليلا','الأفلاج','الافلاج','الهدار','القويعية','القويع','عيون الجوا','عيون الجواء','غاف الجوا','القوارة','قصيبا','الشماسية','أوثال','اوثال','الدوادمي','المذنب','أشيقر','اشيقر','شقراء','الوشم','الأحساء','الاحساء','المنطقة الشرقية','دارين','عين دار','الخبر','حائل','حايل','بقعاء','بقعا','سميرا','سميراء','قفار','الأسياح','الاسياح','الجعلة','الغاط','غسلة','القراين','القصب','القرعاء','القرعا','الشقة','الطرفية','أملج','املج','عرعر','الجوف','تيماء','خيبر','العلا','الحناكية','الحجاز','رغبة','حرمة','ملهم','البير','البرة','الشبيكية','دخنة','مبايض','الحوشانية','الضلفعة','ضراس','خب الحمر','المريدسية','الربيعية','القرينة','الشعراء','التويم','جلاجل','روضة','الرويضة','ساجر','السعودية','نجد']
FOREIGN = ['الكويت','الزبير','البصرة','بغداد','العراق','السماوة','الشنافية','سوريا','سورية','الشام','حلب','حمص','حماة','درعا','دمشق','لبنان','الأردن','اربد','أربد','فلسطين','البحرين','قطر','الإمارات','هيت','دير الزور','الرقة','تدمر']
def country(place):
    if any(w in place for w in SA): return 'SA'
    if any(w in place for w in FOREIGN): return 'other'
    return 'unknown'
def chain_parts(tail):
    chain=[]
    for group in re.split(r'\bمن\b',tail)[1:]:
        group=norm(group).strip(' .،؛·-')
        if group in ['الحاضرة','الحاضرة متفرعة','الحاضرة متفرعة من','الحاضرة متفرع','الحاضره','الحاضره متفرعة','متفرعة','أبناء','اسرة','أسرة']:continue
        group=re.sub(r'^(?:أسرة|اسرة)\s+','',group)
        if group=='عنزة':continue
        if not group or len(group)>45 or len(group.split())>5 or re.search(r'[0-9٠-٩:؛]|\b(?:بن|ومنهم|وهم|في|عن|مع|يقال|الحاضرة|هذه|ذكر|أبناء|ابناء)\b',group):return None
        group=re.sub(r'\s*\([^)]*\)\s*',' ',group).strip()
        if not group:return None
        if re.fullmatch(r'ال\S+\s+ال\S+',group) and not group.startswith(('العبد ','الجار ')):return None
        chain.append(group)
    return chain

def extract(pages, source, edition, base_url, first=250, last=573):
    # Boundaries use original offsets after removing only recurring running headers/footer lines.
    parts=[]; page_starts=[]
    for n,page in enumerate(pages,1):
        lines=[norm(x) for x in page.splitlines()]
        lines=[x for x in lines if x and not re.fullmatch(r'[٠-٩۰-۹0-9]+',x) and not re.match(r'^[أا]صدق الدلائل في [أا]نساب بني وائل',x)]
        text=' '.join(lines); page_starts.append((len(''.join(parts)),n));parts.append(text+'\n')
    text=''.join(parts)
    import bisect
    offsets=[o for o,n in page_starts]
    page_of=lambda offset: bisect.bisect_right(offsets,offset)
    matches=list(HEAD.finditer(text));facts=[];review=[];count=0
    ranks={}
    for i,m in enumerate(matches):
        if not first<=page_of(m.start())<=last:continue
        body=text[m.end():matches[i+1].start() if i+1<len(matches) else len(text)]
        rank=re.match(r'\s*(قبيلة|فخذ|بطن|فصيلة|عشيرة|عمارة)\s+من\s+',body)
        root=re.search(r'\bعنزة\b',body)
        if not rank or not root:continue
        chain=chain_parts(body[:root.end()])
        if chain is None:continue
        name=norm(re.sub(r'\([^)]*\)','',m.group('name')))
        ranks.setdefault((name,tuple(chain)),[]).append((rank.group(1),page_of(m.start())))
    for i,m in enumerate(matches):
        page=page_of(m.start())
        if page<first or page>last:continue
        count+=1;end=matches[i+1].start() if i+1<len(matches) else len(text);body=text[m.end():end];name=norm(m.group('name'))
        f=FAMILY.search(body[:180]);o=OTHER.search(body[:180]);key={'source_id':source,'digital_page':str(page),'entry_heading':name,'offset':m.start(),'entry_number':count}
        if name in ['الله','قال','القسم','أولا','ثانيا','ثالثا'] or not f or (o and o.start()<f.start()):
            review.append({**key,'state':'excluded','reason':'not explicitly a family before any tribal classification'});continue
        root=re.search(r'\bعنزة\b',body)
        if not root:
            review.append({**key,'state':'manual_review','reason':'family type found but no explicit Anazah endpoint before next heading'});continue
        fragment=body[:root.end()];end_page=page_of(m.end()+root.end()-1)
        if end_page-page>1:
            review.append({**key,'state':'manual_review','reason':'OCR entry spans more than two pages'});continue
        tail=fragment[f.end():]
        if not re.search(r'\bمن\b',tail):
            review.append({**key,'state':'manual_review','reason':'family entry lacks an explicit descent clause'});continue
        chain=chain_parts(tail)
        if chain is None:
            review.append({**key,'state':'manual_review','reason':'ancestry clause includes ambiguous OCR, prose or personal names'});continue
        place_match=re.match(r'\s*(?:في|فى)\s+(.+?)(?=\b(?:أسرة|اسرة|أسر|اسر|عائلة|حمولة)\b)',fragment)
        place=norm(place_match.group(1)).strip(' .،:') if place_match else 'الموطن غير محدد في هذا المدخل'
        if len(place)>160:review.append({**key,'state':'manual_review','reason':'ambiguous locality boundary'});continue
        aliases=[];alias=re.search(r'\(([^)]+)\)',name)
        if alias:aliases=[norm(alias.group(1))];name=norm(re.sub(r'\([^)]*\)','',name))
        parents=[]
        for j,g in enumerate(chain):
            matches_rank=ranks.get((g,tuple(chain[j+1:])),[])
            kinds={r for r,p in matches_rank}
            parent={'name_ar':g,'kind':'unknown','qualifier':'عنزة | '+' ← '.join(chain[j+1:]+['عنزة'])}
            if len(kinds)==1:
                rank,page_rank=matches_rank[0];parent['kind']='fakhdh' if rank=='فخذ' else 'branch'
                parent['source_rank']={'label':rank,'locator':f'{base_url}#digital-page={page_rank}'}
            parents.append(parent)
        label=str(page) if end_page==page else f'{page}–{end_page}'
        summary=f'يورد كتاب أصدق الدلائل أسرة {name}'+(f' في {place}' if place!='الموطن غير محدد في هذا المدخل' else '')+'، ويذكر انتسابها إلى عنزة'+(f' عبر {chain[0]}' if chain else '')+'.'
        facts.append({'edition':edition,'volume':'1','digital_page':label,'entry_heading':name,'locator':f'{base_url}#digital-page={label}&entry={count}','identity_key':f'{page}:{count}', 'source_content_hash':hashlib.sha256('PAGE_SEPARATOR'.join(pages[page-1:end_page]).encode()).hexdigest(),'extraction_method':'ocr-rule-candidate','entry':{'name_ar':name,'kind':'family','qualifier':place+' | موضع '+str(page)+':'+str(count),'scope_country':country(place),'tribe':'عنزة','classification_basis':'وصف صريح كأسرة أو حمولة في مدخل معجمي؛ مرشح OCR غير معتمد','summary_ar':summary,'lineage_chain':parents,'aliases':aliases,'places':[] if country(place)=='unknown' else [{'name_ar':place,'kind':'reported_residence'}]}})
        review.append({**key,'state':'candidate','reason':'explicit family definition and source-reported Anazah chain; image/OCR review still required','country':country(place)})
    return facts,review
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--input',required=True);p.add_argument('--output',required=True);p.add_argument('--source',default='S08');p.add_argument('--edition',required=True);p.add_argument('--url',required=True);p.add_argument('--first',type=int,default=250);p.add_argument('--last',type=int,default=573);a=p.parse_args()
    pages=pathlib.Path(a.input).read_text().split('PAGE_SEPARATOR');facts,review=extract(pages,a.source,a.edition,a.url,a.first,a.last);out=pathlib.Path(a.output);out.mkdir(parents=True,exist_ok=True)
    for name,rows in [('facts.jsonl',facts),('review-queue.jsonl',review)]:out.joinpath(name).write_text(''.join(json.dumps(r,ensure_ascii=False)+'\n' for r in rows))
    summary={'source_id':a.source,'total_digital_pages':len(pages),'dictionary_first':a.first,'dictionary_last':a.last,'headings_examined':len(review),'family_candidates':len(facts),'sa_family_candidates':sum(r['entry']['scope_country']=='SA' for r in facts),'foreign_family_candidates':sum(r['entry']['scope_country']=='other' for r in facts),'unlocated_family_candidates':sum(r['entry']['scope_country']=='unknown' for r in facts),'manual_review':sum(r['state']=='manual_review' for r in review),'approved':0,'exhaustive_family_census':False};out.joinpath('summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2));print(json.dumps(summary,ensure_ascii=False))
