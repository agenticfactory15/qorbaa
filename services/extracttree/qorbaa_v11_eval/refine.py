from visual import tile,language
import cv2 as cv,numpy as np
from collections import Counter
def refine(im,t):
 r=t['rows'];H,W=im.shape[:2];child=Counter(p['parent'] for p in r)
 for p in r:
    x,y,a,b=p['bbox'];d=max(a-x,b-y)
    if p['kind']=='annotation':p['excluded']=True
    if p['kind'] in ('round','badge','plaque') and not p['name'] and not child[p['id']] and p['id']!=t['root']:
        patch=im[y:b,x:a];h,w=patch.shape[:2]
        Y,X=np.ogrid[:h,:w];center=((X-w/2)/w)**2+((Y-h/2)/h)**2<.14
        z=cv.cvtColor(patch,cv.COLOR_BGR2GRAY)
        ink=cv.Canny(z,80,160)
        border=min(x/W,y/H,(W-a)/W,(H-b)/H)<.064
        if (border and min(h,w)<.025*min(W,H)) or (border and p['kind']=='badge') or (ink[center].mean()<3 and p['parent']==None):
            p['excluded']=True
    n=language(p)
    if n:p.update(proposed=n,check_spelling=True)
    if p['kind'] in ('paint','round','leaf'):
        q,ang=tile(im,p);p['angle']=ang
 return t
def extra_views(im,p):
 q,angle=tile(im,p)
 if p['kind']=='round':
    y,x=np.ogrid[:144,:144];border=(x-72)**2+(y-72)**2>44**2
    z=q.max(2).copy();z[border]=255
    return [z[30:114,30:114]]
 if p['kind'] not in ('paint','leaf'):return []
 b,g,r=cv.split(q)
 y,x=np.ogrid[:144,:144]
 ink=(np.minimum(np.minimum(r,b),g) if p['kind']=='paint' else np.minimum(r,g)).astype(float)
 ink=np.clip((ink-140)*2.8,0,255).astype('uint8')
 ink[((x-72)/51)**2+((y-72)/24)**2>1]=0
 yy,xx=np.where(ink>95)
 if len(xx)<20:return []
 z=255-ink[yy.min():yy.max()+1,xx.min():xx.max()+1]
 z=cv.copyMakeBorder(z,5,5,6,6,cv.BORDER_CONSTANT,value=255)
 return [z,cv.rotate(z,cv.ROTATE_180)]
