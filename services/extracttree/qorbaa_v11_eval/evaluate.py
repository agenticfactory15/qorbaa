from pathlib import Path
from collections import Counter
import re,json,unicodedata,sys
def norm(s):
 return ''.join(c for c in unicodedata.normalize('NFKC',s).translate(str.maketrans('أإآى','اااي')) if c.isalpha() and c!='ـ')
def reference(path):
 data=Path(path).read_text('utf-8-sig')
 names={};fathers={}
 for record in re.split(r'(?m)^0 ',data):
    tag=record.splitlines()[0] if record else ''
    if tag.endswith(' INDI'):
        names[tag.split()[0]]=re.search(r'(?m)^1 NAME (.+)',record)[1].split('/')[0].strip()
    if tag.endswith(' FAM'):
        dad=re.search(r'(?m)^1 HUSB (\S+)',record)
        if dad:
            for c in re.findall(r'(?m)^1 CHIL (\S+)',record):fathers[c]=dad[1]
 return {i:(n,fathers.get(i)) for i,n in names.items()}
def paths(r):
 out=[]
 for i in r:
    path=[]
    while i!=None:
        n,i=r[i];path.append(norm(n))
        if len(path)>len(r):raise ValueError('Cycle')
    out.append(tuple(path))
 return out
def report(tree,ged):
 a=paths({r['id']:(r['name'],r['parent']) for r in tree['rows']})
 b=paths(reference(ged));metrics={}
 for n in [1,2,None]:
    x,y=[Counter(p[:n] for p in seq if n!=2 or len(p)>1) for seq in (a,b)]
    count=sum((x&y).values())
    metrics[str(n)]=[count,sum(x.values()),sum(y.values()),round(200*count/(sum(x.values())+sum(y.values())),2)]
 return metrics
if __name__=='__main__':print(report(json.loads(Path(sys.argv[1]).read_text('utf8')),sys.argv[2]))
