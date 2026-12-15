import numpy as np
from scipy.spatial import cKDTree

def restore(rows,root,im):
    # Only reverse a run of repeated circles if an uninterrupted dark red-brown
    # stroke connects it to a rooted chain and the existing route leaves the root.
    if root is None:return
    xy=np.array([[(a+c)//2,(b+d)//2] for a,b,c,d in (p['bbox'] for p in rows)])
    candidates=[i for i,p in enumerate(rows) if p.get('repeated') and p['kind']=='round']
    if len(candidates)<4:return
    graph={i:[] for i in candidates}
    size=np.median([rows[i]['bbox'][2]-rows[i]['bbox'][0] for i in candidates])
    for u,v in cKDTree(xy[candidates]).query_pairs(1.64*size):
        i,j=candidates[u],candidates[v]
        if np.linalg.norm(xy[i]-xy[j])<1.08*size:continue
        x,y=np.linspace(xy[i],xy[j],101).round().astype(int)[46:55].T
        b,g,r=im[y,x].astype(int).T
        if ((r>g*1.45)&(r>b*1.6)&(r<180)).mean()>.8:
            graph[i].append(j);graph[j].append(i)
    def rooted(i):
        while i!=None and i!=root:i=rows[i]['parent']
        return i==root
    for start in candidates:
        if len(graph[start])!=1 or not rooted(start):continue
        run=[start]
        while len(run)<=len(graph):
            nxt=[j for j in graph[run[-1]] if j not in run]
            if len(nxt)!=1:break
            run.append(nxt[0])
        if len(run)<4:continue
        if np.linalg.norm(xy[start]-xy[root])>=np.linalg.norm(xy[run[-1]]-xy[root]):continue
        if rows[start]['parent'] in run:continue
        cur=rows[start]['parent']
        while cur!=None and cur not in run:cur=rows[cur]['parent']
        if cur!=None:continue
        for a,b in zip(run,run[1:]):
            if rows[b]['parent']!=a:
                rows[b].update(parent=a,path=xy[[b,a]].tolist(),flag='Check continuous circular chain')


