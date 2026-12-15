import cv2 as cv,numpy as np,math
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import dijkstra
from collections import Counter

def repair(im,t):
 r=t['rows'];root=t['root'];H,W=im.shape[:2]
 if root is None:return
 def reaches(i):
    seen=set()
    while i!=None and i not in seen:
        if i==root:return True
        seen.add(i);i=r[i]['parent']
    return False
 # Second pass for the drawing styles with dark strokes on a pale background.
 if not any(p['kind']=='leaf' for p in r):return
 u=np.median([max(a-x,b-y) for x,y,a,b in (p['bbox'] for p in r if p['kind']=='leaf')])
 scale=min(1,29/u,3600/max(H,W))
 raw=cv.resize(im,None,fx=scale,fy=scale,interpolation=cv.INTER_AREA)
 b,g,red=cv.split(raw)
 ink=((red<240)&(g<155)&(b<142)&(red.astype(int)+12>=g)&(g.astype(int)+12>=b)).astype('uint8')
 if ink.mean()>.29:return
 m=cv.morphologyEx(ink,cv.MORPH_CLOSE,np.ones((3,3),np.uint8))
 ids=np.zeros(m.shape,np.int32);pts=[]
 for i,p in enumerate(r):
    x,y,a,c=p['bbox'];pt=(round((x+a)*scale/2),round((y+c)*scale/2));pts.append(pt)
    if p.get('excluded'):continue
    rad=(round((a-x)*scale*.51),round((c-y)*scale*.51))
    if p['kind']=='round' and max(rad)>min(rad)*1.25:rad=(round(max(rad)*1.35),)*2
    cv.ellipse(ids,pt,rad,0,0,360,i+1,-1)
 m[ids>0]=1
 _,labels=cv.connectedComponents(m)
 group=labels[pts[root][1],pts[root][0]]
 if not group:return
 major=np.mean([p['kind']=='leaf' for p in r])>.84
 if not major:m=(labels==group).astype('uint8')
 Y,X=np.nonzero(m)
 if len(X)>2600000:return
 grid=np.full(m.shape,-1,np.int32);grid[Y,X]=np.arange(len(X))
 weight=1+4/(.4+cv.distanceTransform(m,cv.DIST_L2,3)[Y,X])
 weight[(ids[Y,X]==0)&(ink[Y,X]==0)]+=9
 src=[];dst=[];w=[]
 for dy,dx in [(1,0),(0,1),(1,1),(1,-1)]:
    a=grid[:-dy or None,max(0,-dx):min(grid.shape[1],grid.shape[1]-dx)]
    b=grid[dy:,max(0,dx):grid.shape[1]+min(0,dx)]
    valid=(a>=0)&(b>=0);A=a[valid];B=b[valid]
    src.append(A);dst.append(B);w.append((weight[A]+weight[B])*math.hypot(dx,dy))
 graph=coo_matrix((np.concatenate(w),(np.concatenate(src),np.concatenate(dst))),shape=(len(X),len(X))).tocsr()
 if major:
    seeds=[grid[y,x] for j,(x,y) in enumerate(pts) if reaches(j) and grid[y,x]>=0]
    dist,prev,_=dijkstra(graph,directed=False,indices=seeds,min_only=True,return_predecessors=True)
 else:dist,prev=dijkstra(graph,directed=False,indices=grid[pts[root][1],pts[root][0]],return_predecessors=True)
 for i,p in enumerate(r):
    if p['parent']!=None or reaches(i) or p.get('excluded'):continue
    v=grid[pts[i][1],pts[i][0]];track=[]
    p['dist']=int(dist[v]) if v>=0 and np.isfinite(dist[v]) else -1
    while v>=0:
        x,y=X[v],Y[v];track.append((x,y));j=int(ids[y,x])-1
        if j>=0 and j!=i:
            p['test']=[j+1,reaches(j),r[j].get('terminal'),len(track)]
            if not reaches(j) or (r[j].get('terminal') and not (major and pts[j][1]>pts[i][1]+u*scale*.6)) or len(track)>20*u*scale:break
            track.append(pts[j])
            line=cv.approxPolyDP(np.array(track,np.float32)/float(scale),1.6,False).reshape(-1,2).round().astype(int)
            # Verify the centreline in the original. Do not bridge white or sky.
            z=np.vstack([np.linspace(a,b,max(2,int(max(abs(b-a))))).round().astype(int) for a,b in zip(line,line[1:])])
            inside=np.zeros(len(z),bool)
            for q in (p,r[j]):
                l,h,a,c=q['bbox'];pad=round(.42*abs((a-l)-(c-h))) if q['kind']=='round' else 0; l-=pad;a+=pad;inside|=(z[:,0]>=l-2)&(z[:,0]<=a+2)&(z[:,1]>=h-2)&(z[:,1]<=c+2)
            B,G,R=im[z[:,1],z[:,0]].astype(int).T
            bad=~inside&((G>166)|(B>145)|(G>R+20))
            streak=max(map(len,''.join('x' if v else ' ' for v in bad).split()),default=0)
            p['test']+=[streak,round(float(bad.mean()),3)]
            if major and pts[j][1]<pts[i][1]-u*scale*.8:break
            if streak>min(5,max(3,u*.07)) or bad.mean()>.045:
                p.update(rejected=line.tolist())
                break
            p.update(parent=j,path=line.tolist(),recoveredEdge=True,flag='Check restored path')
            break
        v=prev[v]





