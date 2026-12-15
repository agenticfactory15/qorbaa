from collections import Counter
def guard(tree):
 r=tree['rows'];root=tree['root']
 if root is None:return
 child=Counter(p['parent'] for p in r)
 def center(p):
    a,b,c,d=p['bbox'];return ((a+c)/2,(b+d)/2)
 # Determine the orientation from the anchor, never from a document name.
 y=center(r[root])[1]
 upright=y>tree['height']*.66
 for p in r:
    a,b,c,d=p['bbox'];i=p['id'];j=p['parent']
    if i==root or p['kind'] not in ('leaf','badge','round','plaque'):continue
    if not child[i] and not p['name'].strip() and (max(c-a,d-b)>5*min(c-a,d-b) or upright and b>y or p['kind']=='badge' and j!=None and r[j]['kind']=='leaf'):
        p['excluded']=True
        p.update(parent=None,path=[],flag='No ink and implausible geometry')
    elif j!=None and upright and center(r[j])[1]<center(p)[1]:
        p['directionConflict']=True
        p['risks']=list(dict.fromkeys(p.get('risks',[])+['direction']))
        p['check_spelling']=True
def verify_edges(im,tree):
 import cv2 as cv,numpy as np
 r=tree['rows']
 for p in r:
    j=p['parent']
    if j==None or p['kind'] not in ('leaf','badge','round') or len(p.get('path',[]))<2:continue
    a,b,c,d=p['bbox'];x,y,u,v=r[j]['bbox']
    # Test continuity outside the two labels, not a line between their centres.
    pts=np.asarray(p['path'],dtype=int)
    left,top=np.maximum(pts.min(0)-6,0);right,bottom=pts.max(0)+7
    if (right-left)*(bottom-top)>6000000:continue
    patch=im[top:bottom,left:right]
    if not patch.size:continue
    B,G,R=cv.split(patch)
    mask=((G<125)&(R<172)&(B<151)&(cv.subtract(G,R)<13)).astype('uint8')
    near=cv.dilate(mask,cv.getStructuringElement(cv.MORPH_ELLIPSE,(7,7)))
    run=gap=0
    for s,t in zip(pts,pts[1:]):
        for X,Y in np.linspace(s,t,max(1,max(abs(t-s))),endpoint=False).round().astype(int):
            if a<=X<c and b<=Y<d or x<=X<u and y<=Y<v:continue
            run=0 if 0<=Y-top<len(near) and 0<=X-left<near.shape[1] and near[Y-top,X-left] else run+1
            gap=max(gap,run)
    p['unsupportedPixels']=gap
    if gap>max(5,.08*min(c-a,d-b)):
        p.update(candidate=j,probe=p['path'],gap=gap,stop='gap',parent=None,path=[],flag='Unsupported branch segment')
    elif p.get('directionConflict') and tree.get('strictBottom'):
        p.update(candidate=j,probe=p['path'],stop='gate',parent=None,path=[],flag='Parent above child')

