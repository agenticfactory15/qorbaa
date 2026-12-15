import app,time,tempfile,sys,json
from pathlib import Path
from fresh import *
with tempfile.TemporaryDirectory() as d:
 app.projects=Path(d);c=app.app.test_client()
 with open('synthetic.png','rb') as stream:
    key=c.post('/jobs',data={'file':(stream,'synthetic.png')}).json
 url='/jobs/'+key
 for _ in range(300):
    t=c.get(url).json
    if t['state']!='running':break
    time.sleep(.1)
 assert t['state']=='ready',t
 print([(p['name'],p['parent']) for p in t['rows']])
 assert len(t['rows'])==7 and [p['parent'] for p in t['rows']]==[4,4,5,5,6,6,None]
 assert c.get(url+'/ged').status_code==409
 assert c.post(url+'/edit',json={'id':6,'name':'test','parent':1,'rev':0}).status_code==400
 for rev,i in enumerate([6,4,0]):
    r=t['rows'][i]
    assert c.post(url+'/edit',json={'id':i,'name':r['name'],'parent':r['parent'],'rev':rev}).status_code==200
 Path('approved.ged').write_bytes(c.get(url+'/ged').data)
 print('verified')

