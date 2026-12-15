import sys
sys.path.insert(0,'.')
from fusion import fuse
from guard8 import guard,verify_edges
import numpy as np
r=[dict(name=n,score=.96) for n in ('عبدالرخمن','مشاعل','عبدامحسن','')]
fuse(r,[[],[],[],[(.96,'صالح')]],'عبدالرحمن مشعل مشاعل عبدالمحسن صالح'.split())
assert [p['name'] for p in r]==['عبدالرحمن','مشاعل','عبدالمحسن','صالح']
def trial(gap):
 im=np.full((120,120,3),255,np.uint8);im[10:101,49:52]=[20,35,55]
 if gap:im[36:61]=[245,186,125]
 r=[dict(id=0,bbox=[40,90,60,110],name='أ',parent=None,kind='badge'),dict(id=1,bbox=[40,0,60,20],name='ب',parent=0,kind='leaf',path=[[50,10],[50,100]])]
 t=dict(root=0,rows=r,height=120)
 guard(t);verify_edges(im,t)
 assert (r[1]['parent']==None)==gap
trial(True);trial(False)
print('PASS')
