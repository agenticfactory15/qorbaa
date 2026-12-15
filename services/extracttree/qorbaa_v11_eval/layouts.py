"""Additional layout inference for diagrams with no conventional green markers."""
import cv2 as cv
import numpy as np
from collections import Counter

def coloured(im):
    hsv=cv.cvtColor(im,cv.COLOR_BGR2HSV)
    h,s,v=cv.split(hsv)
    candidates=[]
    for c in cv.findContours(((s>68)&(v>95)).astype('uint8'),cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE)[0]:
        x,y,w,t=cv.boundingRect(c)
        if min(w,t)<15 or w>im.shape[1]*.48 or t>im.shape[0]*.35:continue
        if not .55<w/t<6 or cv.contourArea(c)<.56*w*t:continue
        candidates.append((x,y,w,t,c))
    if len(candidates)<3:return [],None,0
    mode=Counter(round(np.log(q[3])*4) for q in candidates).most_common(1)[0][0]
    rows=[]
    for x,y,w,t,c in candidates:
        if abs(np.log(t)*4-mode)>1.35:continue
        inner=im[y:y+t,x:x+w]
        p=dict(kind='marker',bbox=[x,y,x+w,y+t],contour=cv.convexHull(c))
        if np.median(inner.max(2))<180 and (inner.min(2)>201).mean()>.012:p['paint']=True
        rows.append(p)
    wood=((v<156)|((s<50)&(v<194))).astype('uint8')
    return rows,wood,float(np.exp(mode/4))

def orient(rows,u,default):
    y=np.array([(p['bbox'][1]+p['bbox'][3])/2 for p in rows])
    top=sum(y<=min(y)+.66*u);bottom=sum(y>=max(y)-.66*u)
    if top==1 and bottom>=2:return 'top'
    if bottom==1 and top>=2:return 'bottom'
    return default

def review(rows,root,u):
    from multi import common,norm
    from difflib import get_close_matches
    from scipy.spatial import cKDTree
    xy=np.array([[(a+c)/2,(b+d)/2] for a,b,c,d in (p['bbox'] for p in rows)])
    tree=cKDTree(xy)
    for p in rows:
        n=norm(p['name'])
        if n and n not in common and len(n)>=4 and not p.get('approved'):
            guesses=get_close_matches(n,sorted(common),n=3,cutoff=.74)
            if guesses:p.update(suggestions=guesses,check_spelling=True)
        j=p['parent']
        if j is None:continue
        i=p['id'];points=np.asarray(p['path'],float)
        flags=[]
        if len(points)<2:flags.append('missing')
        else:
            lengths=np.linalg.norm(np.diff(points,axis=0),axis=1)
            d=np.r_[0,np.cumsum(lengths)]
            samples=np.linspace(0,d[-1],max(3,int(d[-1]/max(2,u*.1))+1))
            curve=np.stack([np.interp(samples,d,z) for z in points.T],axis=1)
            dist,nearest=tree.query(curve)
            if np.any((nearest!=i)&(nearest!=j)&(dist<.33*u)):flags.append('skip')
            stride=max(1,int(.52*u/max(1,samples[1])))
            delta=curve[stride:]-curve[:-stride]
            if len(delta)>stride and np.any((delta[stride:]*delta[:-stride]).sum(1)<-.02*u*u):flags.append('turn')
            if d[-1]>max(u*2,1.75*np.linalg.norm(xy[i]-xy[j])):flags.append('detour')
        if flags:p.update(risks=flags,flag=' / '.join(flags))
