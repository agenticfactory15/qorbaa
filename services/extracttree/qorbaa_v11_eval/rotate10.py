from math import atan2,degrees
from PIL import Image,ImageOps
def align(im,p):
 a,b,c,d=p['bbox'];w,h=c-a,d-b
 if min(w,h)<9 or p['kind']!='leaf':return
 x,y=(a+c)//2,(b+d)//2;rad=int(max(w,h)*.77)
 q=im.crop((x-rad,y-rad,x+rad,y+rad));px=q.load()
 ink=[(i,j) for j in range(max(0,rad-h//2),min(2*rad,rad+h//2)) for i in range(max(0,rad-w//2),min(2*rad,rad+w//2)) if ((i-rad)/w)**2+((j-rad)/h)**2<.204 and max(px[i,j][:3])<106]
 if len(ink)<22:return
 X,Y=zip(*ink);cx=sum(X)/len(X);cy=sum(Y)/len(Y)
 xx=sum((i-cx)**2 for i in X);yy=sum((j-cy)**2 for j in Y);xy=sum((i-cx)*(j-cy) for i,j in ink)
 if ((xx-yy)**2+4*xy**2)**.5<.25*(xx+yy):return
 angle=round(degrees(atan2(2*xy,xx-yy))/2)
 if abs(angle)<10:return
 return q.rotate(angle,resample=Image.Resampling.BICUBIC,fillcolor='white'),angle
def rotated_votes(im,rows,infer):
 import numpy as np
 jobs=[];groups=[]
 for p in rows:
    if p.get('excluded') or p.get('name'):continue
    result=align(im,p)
    if not result:continue
    q,ang=result;p['rotation10']=ang;entry={};groups.append((p,entry))
    r=q.width//2;u=int(.59*r);v=int(.25*r)
    cut=q.crop((r-u,r-v,r+u,r+v)).getchannel('G')
    for level in (115,145):
        z=cut.point(lambda n:max(0,min(255,128+4*(n-level))))
        z=ImageOps.expand(z,4,255)
        jobs.extend((entry,np.asarray(t)) for t in (z,z.rotate(180)))
 if jobs:infer(jobs)
 for p,entry in groups:
    from collections import Counter
    vs=entry.get('votes',[]);p['rotationVotes']=vs
    top=Counter(s for c,s in vs if c>.85).most_common()
    if top and top[0][1]>=2 and (len(top)==1 or top[1][1]<top[0][1]) and not p['name']:
        p.update(name=top[0][0],score=max(c for c,s in vs if s==top[0][0]),check_spelling=True)
