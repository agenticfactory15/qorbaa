import cv2 as cv,numpy as np,math
from collections import Counter
def views(im,p):
 x,y,a,b=p['bbox']; h,w=b-y,a-x
 if min(w,h)<10:return
 q=im[y:b,x:a]
 Y,X=np.ogrid[:h,:w];dist=((X-w/2)/w)**2+((Y-h/2)/h)**2
 B,G,R=cv.split(q);m=dist<.13
 color=np.median(q[m],axis=0)
 if color[1]>175 and color[2]>145 or color[0]>120 and color[1]>160:
    ink=np.clip((float(max(color))*.76-q.max(2).astype(float))*2.8,0,255)
 elif p['kind']=='paint':
    ink=np.clip((q.min(2).astype(float)-123)*2.5,0,255)
 else:ink=np.clip((R.astype(float)-max(120,color[2]+40))*2.8,0,255)
 ink[dist>.212]=0
 n,L,stats,c=cv.connectedComponentsWithStats((ink>85).astype('uint8'))
 keep=[i for i in range(1,n) if stats[i,4]>=max(2,h*w*.00033) and ((c[i,0]/w-.5)**2+(c[i,1]/h-.5)**2)<.16]
 if not keep:return
 mask=np.isin(L,keep).astype('uint8')
 yy,xx=np.where(mask)
 if len(xx)<10:return
 ink[cv.dilate(mask,np.ones((3,3),'uint8'))==0]=0
 eig,V=np.linalg.eigh(np.cov(xx,yy));angle=(math.degrees(math.atan2(*V[:,1][::-1]))+90)%180-90
 if p['kind'] in ('round','badge','line','script') or eig[1]<1.42*eig[0] or abs(angle)<9:angle=0
 side=220
 for ang in dict.fromkeys([angle,0 if abs(angle)<21 else angle]):
    mat=cv.getRotationMatrix2D((w/2,h/2),ang,200/math.hypot(w,h));mat[:,2]+=[110-w/2,110-h/2]
    z=cv.warpAffine(ink.astype('uint8'),mat,(side,side),flags=cv.INTER_CUBIC)
    ys,xs=np.where(z>96)
    if len(xs)<10:continue
    t=z[ys.min():ys.max()+1,xs.min():xs.max()+1]
    for v in ([t] if p.get('score',0)>=.65 else [t,cv.addWeighted(t,1.9,cv.GaussianBlur(t,(0,0),1.7),-.9,0)]):
        pad=max(3,round(.13*len(t)))
        u=255-cv.copyMakeBorder(v,pad,pad,pad,pad,cv.BORDER_CONSTANT,value=0)
        yield u
        if ang:yield u[::-1,::-1]
def readings(im,rows):
 from fresh import infer
 from multi import common,norm
 native={norm(p['name']) for p in rows if p.get('score',0)>.90 and norm(p.get('name',''))}
 known=common|native
 out=[{} for p in rows]
 todo_idx=[]
 for i,p in enumerate(rows):
     if p.get('score',0)>=0.82 and norm(p.get('name','')) in known and p.get('kind') not in ('script','limb','box','badge'):
         out[i]['votes']=list(p.get('votes',[]))
     else:
         todo_idx.append(i)
 for start in range(0,len(todo_idx),80):
    items=[(out[i],q) for i in todo_idx[start:start+80] for q in views(im,rows[i])]
    if items:infer(items)
 return [p.get('votes',[]) for p in out]
