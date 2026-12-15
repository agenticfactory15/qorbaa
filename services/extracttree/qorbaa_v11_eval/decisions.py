"""Tree-local evidence. No GEDCOM input, persistent state, or document identifiers."""
from collections import Counter, defaultdict,deque
from pathlib import Path
import unicodedata,math
def key(s):
 return ''.join(x for x in unicodedata.normalize('NFKC',s).translate(str.maketrans('أإآى','اااي')) if x.isalpha() and x!='ـ')
def dictionary():
 more='مثنى غالي وعد غالية سليم وليد الوليد البراء مؤيد حكيم إلياس إياد جواد خيال سفيان جهاد بسام أديب حسام مالك مراد المثنى أيوب هيثم آسر غسان يونس كنان وسيم وجيه زكريا طرفة لمى عبير فلوة خولة صيتة مي ريوف دانة وفاء بسمة زبيدة نجد أمل ديما سهام جواهر أسماء فاتن ديار منال مشاعل فهيد تالا دانا سلمى رائد رغد وعد شهد أحمد سلطان روضة سحر عهد رنا عبدالعظيم عبدالصمد مدالله عطالله عطاءالله جارالله هبةالله فضل الله نورالله سيفالله زين عمر عبدالله عبيدالله عبدالرحيم عبدالرزاق عبدالودود عبدالمجيد عبدالعزيز عبدالغفور عبدالخالق عبداللطيف عبدالملك عبدالحميد عبدالرحمن عبدالوهاب عبدالرحيم عبدالرحمان عبدالمحسن عبدالجليل عبدالعليم عبدالباسط عبدالرؤوف عبدالهادي صقر صلاح صابر طاهر فرح هيفاء هناء جود العنود نجلاء عائض غانم خليل طلال مريم الهنوف حصة فهدة سعاد سيد هلال باسل هادي نايف فؤاد ناصر منصور زيد عمر يحيى ياسر ياسين عيسى فراس فيصل ثامر ماجد حمود نواف تامر يزيد فهد مروان سعد سعود سالم محمد حمد صالح حماد يوسف عبدالله غازي ناصر'
 return {key(n):n for n in (Path(__file__).with_name('names8.txt').read_text('utf-8-sig')+' '+more).split()}
def graph(t):
 r=t['rows'];children=defaultdict(list)
 for i,p in enumerate(r):
    if p['id']!=i:raise ValueError('Unstable IDs')
    j=p['parent']
    if j!=None:
        if not 0<=j<len(r):raise ValueError('Missing parent')
        children[j].append(i)
 count=[len(children[i]) for i in range(len(r))]
 todo=deque(i for i,n in enumerate(count) if not n)
 sizes=[int(not p.get('excluded')) for p in r]
 seen=0
 while todo:
    i=todo.popleft();seen+=1;j=r[i]['parent']
    if j!=None:
        sizes[j]+=sizes[i];count[j]-=1
        if not count[j]:todo.append(j)
 if seen!=len(r):raise ValueError('Ancestry cycle')
 return children,sizes
def use(p,n,rule):
 if p.get('approved') or key(n)==key(p['name']):return
 p.setdefault('prior11',p['name']);p.setdefault('scoreBefore11',p['score'])
 p.update(name=n,method11=rule,check_spelling=True,score=min(.76,p['score'] or .5))
def suggest(p,n):
 p['suggestions']=list(dict.fromkeys([n]+p.get('suggestions',[])))[:6]
def roots(t,lex):
 r=t['rows'];old=t['root'];ch,sizes=graph(t)
 if old==None:return
 i=old;trail=[]
 while len(trail)<8:
    p=r[i];n=key(p['name'])
    kids=[j for j in ch[i] if not r[j].get('excluded') and sizes[j]>=max(3,.85*(sizes[i]-1))]
    if len(kids)!=1 or p.get('approved') or n in lex:break
    j=kids[0];child=r[j]
    if child.get('approved'):break
    blank=p['kind']=='line' and not n and child['kind']=='line'
    family=n.startswith(('ال','بني','اسرة','عائلة')) and (p['kind']=='line' and child['kind']=='line' or p['kind']=='badge' and child['kind']=='script')
    if not (blank or family):break
    trail.append(i);i=j
 if not trail or not (key(r[i]['name']) in lex or r[i]['kind']=='script'):return
 t['rootReview']={'previous':old,'candidate':i,'possibleTitles':trail}
 q=r[i];q['priorLink11']=[q['parent'],q.get('path',[])];q.update(parent=None,path=[],check_spelling=True)
 for j in trail:r[j].update(excluded=True,role11='title')
 t.update(root=i,base=i,support=sizes[i],converged=sizes[i]>.5*len(r))
def subseq(a,b):
 it=iter(b);return all(x in it for x in a)
def language(t,lex):
 r=t['rows'];ch,sizes=graph(t)
 freq=Counter(key(p['name']) for p in r if p['score']>=.85 and not p.get('excluded'))
 groups=['جحخ','دذ','رز','سش','صض','طظ','عغ','فق','بتثني']
 def near(x,y):return any(x in s and y in s for s in groups)
 for p in r:
    if p.get('approved') or p.get('excluded'):continue
    raw=p['name'];n=key(raw)
    if not n or n in lex:continue
    bits=raw.split()
    if len(bits)==2 and key(bits[0])=='الله' and key(bits[1]+bits[0]) in lex:
        use(p,lex[key(bits[1]+bits[0])],'line-order');continue
    if n in ('عبد','عبدال','عبدالـ'):continue
    if p['kind']=='line' and len(n)>=4:
        tail=[m for m in lex if m.endswith(n) and 0<len(m)-len(n)<=3 and freq[m]>=1]
        if len(tail)==1 and not freq[n]>1:
            suggest(p,lex[tail[0]])
            if freq[tail[0]]>=2:use(p,lex[tail[0]],'suffix');continue
    if len(n)<3:
        # Never silently infer a short trunk name. Offer reviewed alternatives.
        if p['kind']=='script' and ch[p['id']]:
            clue=n
            if p['id']==t['root'] and t.get('rootReview'):
                title=key(r[t['rootReview']['previous']]['name'])
                if title.startswith('ال'):clue=title[2:]
            choices=[m for m in lex if len(clue)>=2 and m.startswith(clue[:1]) and subseq(clue,m) and freq[m]>=2]
            for m in sorted(choices,key=lambda m:(freq[m],m))[-3:]:suggest(p,lex[m])
            # If root script node has a family title (e.g. آل صالح) AND visual readings11 corroborate the same 2-letter prefix (e.g. صار), accept it!
            if p['id']==t['root'] and t.get('rootReview') and clue in lex and len(clue)>=3:
                r11=p.get('readings11',[])
                if any(c>=.55 and key(s).startswith(clue[:2]) for _,c,s in r11):
                    use(p,lex[clue],'script-title')
        continue
    options=[]
    for m in lex:
        if len(m)==len(n):
            diff=[(x,y) for x,y in zip(n,m) if x!=y]
            if len(diff)==1:
                cost=.5 if near(*diff[0]) else 1
            elif len(diff)==2 and len(n)>=4 and freq[m]>=5 and (near(*diff[0]) or near(*diff[1])) and n[:2]==m[:2]:
                # High-frequency page name with 2 confused trailing chars (e.g., shadda-confused دختي -> دخيل)
                cost=.95 if (near(*diff[0]) and near(*diff[1])) else 1.15
            else:continue
        elif len(m)==len(n)+1 and subseq(n,m):cost=.74 if m.startswith(n) else .96
        elif len(n)>=3 and len(m)==len(n)+2 and (m.startswith(n) or len(n)>=4 and m.endswith(n)):cost=1.2
        else:continue
        options.append((cost-.085*min(4,math.log2(1+freq[m])),m))
    if not options:continue
    options.sort();cost,m=options[0];margin=options[1][0]-cost if len(options)>1 else 1
    suggest(p,lex[m])
    if margin<.15 or freq[n]>=3 and (len(n)<4 or freq[m]<4*freq[n]):continue
    prefix=m.startswith(n) and len(n)>=3 and (freq[m]>=2 or len(n)>=4)
    if prefix or (len(n)>=4 and m.endswith(n) and freq[m]) or (len(n)>=4 and freq[m]>=8 and cost<=.69) or (len(n)>=4 and freq[m]>=5 and p['score']<.72 and cost<=.88 and margin>=.25) or (len(n)>=4 and m.endswith(n) and len(m)-len(n)==2 and margin>.4 and p['kind']=='line') or (cost<.77 and freq[m]>=2 and p['score']<.93 and (len(n)>=4 or margin>.35)):
        use(p,lex[m],'partial' if len(n)<len(m) else 'letters')
def priority(t):
 ch,sizes=graph(t);r=t['rows']
 for i,p in enumerate(r):
    issues=[]
    if not key(p['name']):issues.append('empty')
    if p.get('method11'):issues.append('inferred')
    if p.get('branch11') in ['gap','crossing','ambiguous']:issues.append(p['branch11'])
    if p.get('directionConflict'):issues.append('direction')
    if p.get('risks'):issues.append('geometry')
    if p['parent']==None and i!=t['root']:issues.append('disconnected')
    if p['score']<.86:issues.append('low')
    if i==t['root'] and t.get('rootReview'):issues.append('root')
    p.update(affected=sizes[i],issues11=issues,priority=0 if p.get('approved') or p.get('excluded') else sizes[i]*(len(issues)+int('empty' in issues)+int('gap' in issues)))
 t['reviewOrder']=sorted((i for i,p in enumerate(r) if p['priority']),key=lambda i:-r[i]['priority'])
def decide(t):
 lex=dictionary();roots(t,lex);language(t,lex);priority(t);return t


# Letters that differ only by their dots, or by a tail, are cheap to confuse in small calligraphy.
_SAME_SHAPE=[set(g) for g in ('بتثنيى','جحخ','دذ','رز','سش','صض','طظ','عغ','فق','هة','لا')]
def _cost(x,y):
 if x==y:return 0
 return .35 if any(x in g and y in g for g in _SAME_SHAPE) else 1
def _edits(a,b):
 if abs(len(a)-len(b))>2:return 9
 prev=[float(i) for i in range(len(b)+1)]
 for i,x in enumerate(a,1):
    cur=[float(i)]
    for j,y in enumerate(b,1):cur.append(min(prev[j]+1,cur[j-1]+1,prev[j-1]+_cost(x,y)))
    prev=cur
 return prev[-1]
def snap(t):
 """A reading outside the name list that is one letter (two for long names) from exactly one listed name is that
 name. The change stays visible for review (method11, prior11), and approved readings are never touched."""
 lex=dictionary()
 for p in t['rows']:
    k=key(p['name'])
    if p.get('excluded') or p['kind'] in ('line','limb') or len(k)<3 or k in lex:continue
    limit=2.1 if len(k)>=7 else 1.05
    best=sorted((_edits(k,x),x) for x in lex if abs(len(x)-len(k))<=limit)
    if best and best[0][0]<=limit and (len(best)==1 or best[1][0]>best[0][0]+.3):use(p,lex[best[0][1]],'lexicon-snap')
