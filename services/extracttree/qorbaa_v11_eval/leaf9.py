from local9 import geom,median
def missing(im,t):
 r=t['rows'];leaves=[max(geom(p)[2:])*2 for p in r if p['kind']=='leaf']
 if len(leaves)<8 or len(leaves)<.84*len(r):return []
 u=median(leaves);s=max(2,int(u/28));W,H=im.size;px=im.load();seen=set();out=[]
 def green(x,y):
    a,b,c=px[x,y][:3];return b>45 and b>a*1.38 and b>c*1.32 and b<207
 for p in list(r):
    if p['parent']!=None or p.get('excluded') or p['kind']!='leaf':continue
    x,y,*_=geom(p)
    for a in range(max(1,int((x-3*u)/s)),min(W//s,int((x+3*u)/s)),3):
        for b in range(max(1,int((y-3*u)/s)),min(H//s,int((y+3*u)/s)),3):
            if (a,b) in seen or not green(a*s,b*s):continue
            stack=[(a,b)];points=[]
            while stack and len(points)<5000:
                i,j=stack.pop()
                if (i,j) in seen or not (0<i<W//s and 0<j<H//s):continue
                seen.add((i,j))
                if not green(i*s,j*s):continue
                points.append((i*s,j*s));stack.extend([(i+1,j),(i-1,j),(i,j-1),(i,j+1)])
            if sum(px[X,Y][0]<100 for X,Y in points)<.7*len(points):continue
            if not .22*u*u<len(points)*s*s<1.1*u*u:continue
            X,Y=zip(*points);l,h,c,d=min(X),min(Y),max(X),max(Y)
            if not .63*u<max(c-l,d-h)<1.41*u or min(c-l,d-h)<.48*u:continue
            if any(abs((l+c)/2-i)<.55*u and abs((h+d)/2-j)<.55*u for i,j,_,_ in map(geom,r)):continue
            q=dict(id=len(r),bbox=[l,h,c+1,d+1],kind='leaf',parent=None,path=[],score=0,name='',foundInk=True)
            r.append(q);out.append(q)
 return out

