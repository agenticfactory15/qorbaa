from explore10 import geom,explore,hypot,median
from expand10 import expand
def improve_paths(im,t):
 from scope10 import scope
 r=t['rows'];baseline=[p.copy() for p in r];px=im.load();W,H=im.size
 if t['root']==None:return
 leaves=[2*max(geom(p)[2:]) for p in r if p['kind']=='leaf']
 if len(leaves)<.84*len(r) or len(leaves)<8:return
 u=median(leaves);rx,ry,*_=geom(r[t['root']])
 def revise(p):
    x,y,w,h=geom(p)
    if p['kind']=='leaf' and h>.53*u and w<h and sum(1 for X in range(x-int(w*.8),x+int(w*.8),4) for Y in range(y-int(h*.7),y+int(h*.7),4) if 0<=X<W and 0<=Y<H and px[X,Y][0]>125 and px[X,Y][1]>129 and px[X,Y][2]<120)>.032*w*h:
        p.update(kind='round',reclassified=True)
    if not p['name'] and p['kind']=='badge' and w>.8*u:
        def green(a,b):
            R,G,B=px[a,b][:3];return G>65 and R<95 and G>1.45*R and G>1.23*B
        pts=[(a,b) for a in range(int(x-u*.23),int(x+u*.23)) for b in range(int(y-u*.23),int(y+u*.23)) if 0<=a<W and 0<=b<H and green(a,b)]
        if not pts:return
        seen=set();stack=[min(pts,key=lambda q:hypot(q[0]-x,q[1]-y))]
        while stack and len(seen)<u*u*1.6:
            a,b=stack.pop()
            if (a,b) in seen or not (0<=a<W and 0<=b<H) or not green(a,b):continue
            seen.add((a,b));stack.extend([(a+1,b),(a,b+1),(a-1,b),(a,b-1)])
        if .18*u*u<len(seen)<u*u*1.4:
            X,Y=zip(*seen)
            if max(max(X)-min(X),max(Y)-min(Y))<1.5*u:
                p.update(kind='leaf',bbox=[min(X),min(Y),max(X)+1,max(Y)+1],recut=True,foundInk=True)
                j=p['id']
                for _ in range(4):
                    if j==None:break
                    r[j]['audit10']=True;j=r[j]['parent']
    elif p['kind']=='round' and abs(w-(p['bbox'][2]-p['bbox'][0])/2)>4:
        span=[]
        for b in range(max(0,y-10),min(H,y+10),3):
            A=[a for a in range(max(0,int(x-w*1.55)),min(W,int(x+w*1.55))) if px[a,b][1]>126 and px[a,b][2]<124]
            if len(A)>w and A[-1]-A[0]<2.4*w:span.append((A[0]+A[-1])//2)
        if span and abs(median(span)-x)<w*.48:
            x=int(median(span));p['bbox']=[int(x-w),int(y-h),int(x+w),int(y+h)]
 for p in r:revise(p)
 for p in r:
    if p['kind']=='round' and p['parent']!=None and r[p['parent']]['kind']=='leaf':p['audit10']=True
 for i,p in enumerate(r):
    path=[];v=i
    while v!=None and v not in path:path.append(v);v=r[v]['parent']
    if len(path)>15:
        for j in path:
            if r[j]['kind']=='leaf':r[j]['audit10']=True
    if p.get('directionConflict') and p['parent']!=None and hypot(geom(p)[0]-rx,geom(p)[1]-ry)<hypot(geom(r[p['parent']])[0]-rx,geom(r[p['parent']])[1]-ry):
        p['audit10']=True
 expand(im,t)
 explore(im,t)
 for i,p in enumerate(r):
    x,y,w,h=geom(p);options=[]
    for j,line in p.get('traces10',{}).items():
        j=int(j)-1;q=r[j];a,b,U,V=geom(q);dx,dy=line[1][0]-x,line[1][1]-y;ex,ey=line[-2][0]-a,line[-2][1]-b
        def cos(c,d,g,h):return (c*g+d*h)/max(1,hypot(c,d)*hypot(g,h))
        approach=cos(ex,ey,a-rx,b-ry);depart=cos(dx,dy,rx-x,ry-y)
        advance=hypot(x-rx,y-ry)-hypot(a-rx,b-ry)
        if advance<.09*u or depart<.1 or approach<.06:continue
        length=len(line)*2
        if length>1.7*hypot(a-x,b-y):continue
        score=depart+approach+.45*min(1.5,U*V/(w*h))-.00027*length+.65*(length<.6*u)+.45*(q['kind'] in ('round','badge') and U>=.55*u)+.38*(q['kind'] in ('round','badge'))+.25*(not q.get('terminal'))
        options.append((round(score,3),j,line))
    options.sort(reverse=True)
    p['options10']=[(score,j+1) for score,j,line in options[:5]]
    if not options:continue
    score,j,line=options[0]
    if p['parent']!=None and not p.get('recut'):
        # Recheck existing paths conservatively. Prefer the first inline label.
        if len(options)>1 and score-options[1][0]<.15 and len(options[1][2])<.54*len(line) and options[1][0]>2.4:
            score,j,line=options[1]
            options=[(score,j,line)]
        inverted=bool(p.get('directionConflict') and hypot(x-rx,y-ry)<hypot(geom(r[p['parent']])[0]-rx,geom(r[p['parent']])[1]-ry))
        min_replace=1.75 if inverted else 2.35
        if not p.get('reclassified') and not r[j].get('reclassified') and score<min_replace:continue
        target=j;visited=set()
        while target!=None and target not in visited and target!=t['root']:
            visited.add(target);target=r[target]['parent']
        if target!=t['root'] and not r[j].get('foundInk'):continue
    if score<1.32:continue
    if len(options)>1 and score-options[1][0]<.13:
        if p['parent']==None and score>=1.55:
            if len(options[1][2])<.75*len(line):score,j,line=options[1]
        else:continue
    v=j;seen={i}
    while v!=None and v not in seen:seen.add(v);v=r[v]['parent']
    if v!=None:continue
    p.update(parent=j,path=line,local10=True,recoveredEdge=True,flag='Check traced connection',stop='',probe=[])
 for p in r:
    for key in ('contacts10','traces10','bounds','visited'):p.pop(key,None)




 scope(r,baseline)
