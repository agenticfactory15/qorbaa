"""Local rescue, RGB Pillow image. Edges require a continuous path through dark wood."""
from collections import deque
from math import hypot
from statistics import median
def geom(p):
 a,b,c,d=p['bbox'];w,h=c-a,d-b
 if p['kind']=='round' and max(w,h)<1.65*min(w,h):w=h=max(w,h)
 return (a+c)//2,(b+d)//2,w/2,h/2
def explore(im,t):
 r=t['rows'];root=t['root'];W,H=im.size
 leaves=[max(geom(p)[2:])*2 for p in r if p['kind']=='leaf']
 if root==None or len(leaves)<8:return
 unit=median(leaves);px=im.load()
 def anchored(i):
    seen=set()
    while i!=None and i not in seen:
        if i==root:return True
        seen.add(i);i=r[i]['parent']
    return False
 def wood(x,y):
    a,b,c=px[x,y][:3];return a<165 and b<111 and c<115 and a+8>=b and b+12>=c
 def search(i):
    p=r[i];x,y,w,h=geom(p);sx,sy,*_=geom(r[root]);maxlen=int(unit*32)
    if max(w,h)>2*unit:return
    if p['kind']=='round':
        span=[]
        for b in range(max(0,y-int(h*.36)),min(H,y+int(h*.36)),3):
            xx=[a for a in range(max(0,x-int(w*1.55)),min(W,x+int(w*1.55))) if px[a,b][1]>125 and px[a,b][2]<123]
            if len(xx)>w*.65 and xx[-1]-xx[0]<2.45*w:span.append((xx[0]+xx[-1])//2)
        if span and abs(median(span)-x)<.4*w:
            x=int(median(span));p['bbox']=[int(x-w),int(y-h),int(x+w),int(y+h)]
    nearby=[(j,*geom(q)) for j,q in enumerate(r) if j!=i and not q.get('excluded') and abs(geom(q)[0]-x)<maxlen+unit*2 and abs(geom(q)[1]-y)<maxlen+unit*2]
    bins={}
    for node in nearby:
        j,a,b,u,v=node
        for l in range(int(a-u-14)//32,int(a+u+14)//32+1):
            for m in range(int(b-v-14)//32,int(b+v+14)//32+1):bins.setdefault((l,m),[]).append(node)
    # Sample actual wood around the perimeter. Preserve every pixel of evidence.
    prev={};queue=deque();seen=set()
    for a in range(max(1,int(x-w-11)),min(W-1,int(x+w+12)),2):
        for b in range(max(1,int(y-h-11)),min(H-1,int(y+h+12)),2):
            if  .40<((a-x)/w)**2+((b-y)/h)**2<1.55 and wood(a,b) :
                prev[a,b]=None;queue.append((a,b,0))
    hits={}
    while queue and len(prev)<82000:
        a,b,d=queue.popleft()
        if d>maxlen:break
        stop=False
        for j,c,e,u,v in bins.get((a//32,b//32),()):
            if ((a-c)/(u+9))**2+((b-e)/(v+9))**2<=1.08:
                if r[j]['kind']=='leaf':
                    if abs(a-c)>u+4 or abs(b-e)>v+4:continue
                    def edge(X,Y):
                        if not(0<=X<W and 0<=Y<H and abs(X-c)<=u+2 and abs(Y-e)<=v+2):return False
                        R,G,B=px[X,Y][:3];return G>R*1.15 and G>B*1.2 and G>40
                    if not any(edge(a+dx,b+dy) for dx,dy in ((3,0),(-3,0),(0,3),(0,-3),(2,2),(-2,2),(2,-2),(-2,-2))):continue
                stop=True
                if j not in hits:
                    hits[j]=(a,b,d)
                    
        if stop:continue
        for da,db in [(2,0),(-2,0),(0,2),(0,-2),(2,2),(-2,2),(2,-2),(-2,-2)]:
            u,v=a+da,b+db
            if (u,v) in prev or not(0<u<W-1 and 0<v<H-1):continue
            if not wood(u,v) or not wood(a+da//2,b+db//2):continue
            if ((u-x)/w)**2+((v-y)/h)**2<.40:continue
            prev[u,v]=(a,b);queue.append((u,v,d+2))

    p['contacts10']={str(j+1):[a,b,d] for j,(a,b,d) in hits.items()}
    p['visited']=len(prev)
    if prev:p['bounds']=[min(prev,key=lambda z:z[1]),max(prev,key=lambda z:z[1]),min(prev),max(prev)]
    for j,(a,b,d) in hits.items():
        track=[]
        while True:
            track.append([a,b])
            if prev[a,b]==None:break
            a,b=prev[a,b]
        p.setdefault('traces10',{})[str(j+1)]=[[x,y]]+track[::-1]+[list(geom(r[j])[:2])]
 for i,p in enumerate(r):
    if i!=root and (p['parent']==None or p.get('audit10')) and not p.get('excluded') and p['kind'] in ('round','leaf','badge'):search(i)






