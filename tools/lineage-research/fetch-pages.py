#!/usr/bin/env python3
"""Resume an explicit public-page inventory. Private cache only; no access-control bypass.
HTTP errors are durable blocked checkpoints, never silently retried or counted processed.
Parsing/extraction is separate: fetched is not verified, and HTML is never exported to Git.
"""
import argparse, concurrent.futures, hashlib, json, pathlib, time, urllib.request
p=argparse.ArgumentParser();p.add_argument('--template',required=True);p.add_argument('--first',type=int,required=True);p.add_argument('--last',type=int,required=True);p.add_argument('--retry-transient',action='store_true');p.add_argument('--step',type=int,default=1);p.add_argument('--output',required=True);p.add_argument('--write',action='store_true');a=p.parse_args()
if a.step<1 or a.first<1 or a.last<a.first or '{page}' not in a.template or not a.template.startswith('https://'): p.error('explicit positive page range and {page} URL required')
if not a.write: print(json.dumps({'dry_run':True,'pages':a.last-a.first+1}));raise SystemExit
out=pathlib.Path(a.output);out.mkdir(parents=True,exist_ok=True,mode=0o700)
def fetch(n):
 meta=out/f'{n}.json'
 previous=None
 if meta.exists():
  previous=json.loads(meta.read_text())
  if not(a.retry_transient and previous['state']=='blocked' and any(code in previous.get('reason','') for code in ['502','504']) and len(previous.get('previous_attempts',[]))<2):return previous
 url=a.template.replace('{page}',str(n));r={'page':n,'url':url,'state':'blocked','checked_at':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime())}
 if previous:r['previous_attempts']=previous.get('previous_attempts',[])+[{k:v for k,v in previous.items() if k!='previous_attempts'}]
 try:
  req=urllib.request.Request(url,headers={'User-Agent':'QorbaaResearchEngine/1.0 (historical factual research)'})
  with urllib.request.urlopen(req,timeout=25) as response:
   b=response.read(2000001)
   if len(b)>2000000:raise ValueError('page size limit; no extraction')
   if 'text/html' not in response.headers.get('Content-Type',''):raise ValueError('not an HTML page')
   r.update(state='fetched',http_status=response.status,sha256=hashlib.sha256(b).hexdigest(),bytes=len(b))
   tmp=out/f'{n}.html.tmp';tmp.write_bytes(b);tmp.replace(out/f'{n}.html')
 except Exception as e:r['reason']=str(e)
 tmp=out/f'{n}.json.tmp';tmp.write_text(json.dumps(r,ensure_ascii=False));tmp.replace(meta);time.sleep(0.5);return r
with concurrent.futures.ThreadPoolExecutor(max_workers=2) as executor:
 for i,r in enumerate(executor.map(fetch,range(a.first,a.last+1,a.step)),1):
  if i%10==0 or i==len(range(a.first,a.last+1,a.step)):print(json.dumps({'completed':i,'last_page':r['page'],'last_state':r['state']}),flush=True)
