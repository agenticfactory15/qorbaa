import cv2 as cv,numpy as np,math
def add_markers(im,t):
 r=t['rows']
 if sum(p['kind']=='round' for p in r)<10:return
 mask=cv.inRange(cv.cvtColor(im,cv.COLOR_BGR2HSV),(31,40,143),(69,221,255))
 mask=cv.morphologyEx(mask,cv.MORPH_CLOSE,np.ones((5,5),np.uint8))
 found=[]
 for q in cv.findContours(mask,cv.RETR_EXTERNAL,cv.CHAIN_APPROX_SIMPLE)[0]:
    x,y,w,h=cv.boundingRect(q)
    if w<20 or not .95<w/h<1.05 or not .61<cv.contourArea(q)/(w*h)<.80:continue
    if not .8<cv.contourArea(q)/cv.contourArea(cv.convexHull(q))<.98:continue
    found.append((x,y,w,h))
 for x,y,w,h in found:
    if sum(abs(a-w)<.06*w for _,_,a,b in found)<4:continue
    cx,cy=x+w//2,y+h//2
    if any(math.dist((cx,cy),((a+c)/2,(b+d)/2))<w*.46 for a,b,c,d in (p['bbox'] for p in r)):continue
    node=dict(id=len(r),kind='badge',name='',score=0,path=[],parent=None,bbox=[x,y,x+w,y+h],added=True)
    hits=[]
    for p in r:
        if p['parent']==None or len(p['path'])<2:continue
        line=np.array(p['path'])
        if any(line[:,j].max()<a or line[:,j].min()>a+w for j,a in enumerate((x,y))):continue
        u=line[1:]-line[:-1]
        d=np.array([cx,cy])-line[:-1]
        frac=np.clip((u*d).sum(1)/np.maximum(1,(u*u).sum(1)),0,1)
        dist=np.linalg.norm(d-u*frac[:,None],axis=1)
        if dist.min()<.54*w:hits.append((p,int(dist.argmin())))
    if hits and len({p['parent'] for p,i in hits})==1:
        p,i=hits[0];node.update(parent=p['parent'],path=[[cx,cy]]+p['path'][i+1:],recoveredEdge=True)
        for p,i in hits:p.update(parent=node['id'],path=p['path'][:i+1]+[[cx,cy]],recoveredEdge=True)
    r.append(node)

