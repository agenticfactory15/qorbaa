"""Flag visual lookalikes without inserting people or links."""
import cv2 as cv
import numpy as np
from collections import Counter
from scipy.spatial import cKDTree

def scan(im,rows):
    boxes=np.asarray([p['bbox'] for p in rows])
    centers=(boxes[:,:2]+boxes[:,2:])/2
    sizes=boxes[:,2:]-boxes[:,:2]
    found=[]
    for kind,n in Counter(p['kind'] for p in rows).items():
        if n<10 or kind in ('annotation','script','line','limb'):continue
        ids=[j for j,p in enumerate(rows) if p['kind']==kind]
        w,h=np.median(sizes[ids],axis=0)
        if min(w,h)<6:continue
        scale=min(1,16/max(w,h),2300/max(im.shape))
        W,H=round(w*scale),round(h*scale)
        if min(W,H)<5:continue
        page=cv.resize(im,None,fx=scale,fy=scale,interpolation=cv.INTER_AREA)
        # Match each colour channel after local mean subtraction. Exclude flat patches.
        votes=np.zeros(page.shape[:2],np.uint8)
        for j in sorted(ids,key=lambda j:sum(abs(sizes[j]/[w,h]-1)))[::max(1,n//12)][:12]:
            x,y=np.rint(centers[j]*scale).astype(int)
            patch=cv.getRectSubPix(page,(W,H),(float(x),float(y)))
            if patch.std((0,1)).mean()<23:continue
            heat=cv.matchTemplate(page,patch,cv.TM_CCOEFF_NORMED)
            votes[H//2:H//2+len(heat),W//2:W//2+heat.shape[1]]+=cv.dilate((heat>.69).astype('uint8'),np.ones((3,3),np.uint8))
        tree=cKDTree(centers/[w,h])
        count,_,stats,means=cv.connectedComponentsWithStats((votes>=3).astype('uint8'))
        for i,(x,y) in enumerate(means[1:],1):
            x,y=x/scale,y/scale
            if stats[i,4]>W*H or tree.query([x/w,y/h])[0]<.61:continue
            if any(a<=x<=c and b<=y<=d for a,b,c,d in boxes):continue
            if any(abs(x-a)<w*.6 and abs(y-b)<h*.6 for a,b,*_ in found):continue
            found.append([round(x),round(y),round(w),round(h),kind])
    return found
