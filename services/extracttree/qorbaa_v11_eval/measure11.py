import json,sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from decisions import decide,graph,key
from evaluate import report
from collections import Counter
def compare(baseline,ged=None):
 t=json.loads(Path(baseline).read_text('utf-8-sig'));r=t['rows']
 before=report(t,ged) if ged else None
 decide(t)
 after=report(t,ged) if ged else None
 _,sizes=graph(t)
 return dict(before=before,after=after,root=t['root']+1 if t['root']!=None else None,methods=Counter(p.get('method11') for p in r if p.get('method11')),pending=len(t['reviewOrder']),attached=sizes[t['root']] if t['root']!=None else 0,count=len(r)),t
if __name__=='__main__':
 s,t=compare(sys.argv[1],sys.argv[2] if len(sys.argv)>2 else None)
 print(json.dumps(s,ensure_ascii=False))
 if len(sys.argv)>3:Path(sys.argv[3]).write_text(json.dumps(t,ensure_ascii=False),'utf8')
