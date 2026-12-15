"""Run comparison from a prior snapshot or a new trusted local image, then score."""
import argparse,json,sys,copy
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from measure11 import compare
from evaluate import report
from decisions import key
def evaluate(snapshot=None,reference=None,source=None,page=1):
 if source:
    from fresh import render,extract
    from hybrid import improve
    im=render(source,page-1)
    t=improve(im,extract(im,'auto','auto'),source,page-1,'auto')
    scores=dict(mode='fresh',after=report(t,reference) if reference else None)
 else:
    scores,t=compare(snapshot,reference);scores['mode']='cached'
 changes=[dict(position=i+1,old=p['prior11'],new=p['name'],affected=p['affected'],method=p['method11']) for i,p in enumerate(t['rows']) if p.get('method11')]
 scores['changes']=sorted(changes,key=lambda p:-p['affected'])
 scores['rootReview']=t.get('rootReview')
 scores['top']=[dict(position=i+1,affected=t['rows'][i]['affected'],issues=t['rows'][i]['issues11'],name=t['rows'][i]['name'],suggestions=t['rows'][i].get('suggestions',[])) for i in t['reviewOrder'][:10]]
 scenario=copy.deepcopy(t);hints=[]
 for p in scenario['rows']:
    if not p.get('excluded') and p['kind']=='script' and len(key(p['name']))<3 and p.get('suggestions') and not p.get('approved'):
        p['name']=p['suggestions'][0];hints.append(p['id']+1)
 if hints and reference:scores['hypothetical']={'positions':hints,'metrics':report(scenario,reference)}
 return scores,t
if __name__=='__main__':
 parser=argparse.ArgumentParser();mode=parser.add_mutually_exclusive_group(required=True)
 mode.add_argument('--snapshot');mode.add_argument('--source')
 parser.add_argument('--reference');parser.add_argument('--page',type=int,default=1);parser.add_argument('--out',required=True)
 a=parser.parse_args();out=Path(a.out);out.mkdir(parents=True,exist_ok=False)
 scores,t=evaluate(a.snapshot,a.reference,a.source,a.page)
 for name,obj in [('scores',scores),('tree',t)]: (out/(name+'.json')).write_text(json.dumps(obj,ensure_ascii=False,indent=1),'utf8')
 print(scores['mode'],scores['after'])
