import fresh,multi
import numpy as np,cv2 as cv
from layouts import review
def mock(im,r):
    for p in r:p.update(name='محمد',score=.91)
def trial():
    fresh.read=mock;multi.reread=lambda *a:None
    for c in [None,False,(210,85,145),(215,115,50)]:
        for flip in [False,True]:
            a=np.full((640,1080,3),255,np.uint8)
            xy=[(540,80),(260,285),(820,285),(120,540),(395,540),(680,540),(955,540)]
            for i in range(1,7):cv.line(a,xy[i],xy[(i-1)//2],(35,35,35),6)
            for x,y in xy:
                if not c:
                    if c is None:cv.rectangle(a,(x-78,y-27),(x+78,y+27),(255,255,255),-1)
                    cv.rectangle(a,(x-78,y-27),(x+78,y+27),(0,0,0),4)
                else:cv.ellipse(a,(x,y),(76,32),0,0,360,c,-1)
                cv.putText(a,'abc',(x-24,y+10),0,.9,(0,0,0),2)
            if flip:a=cv.flip(a,0);xy=[(x,639-y) for x,y in xy]
            t=fresh.extract(a);r=t['rows']
            ids=[int(np.argmin(np.linalg.norm(np.array(xy)-fresh.center(p),axis=1))) for p in r]
            edges={(ids[p['id']],ids[p['parent']]) for p in r if p['parent']!=None}
            print(c,flip,ids,edges,flush=True)
            assert sorted(ids)==list(range(7))
            assert edges=={(i,(i-1)//2) for i in range(1,7)}
    rows=[dict(id=i,name='عبداللا',parent=None,bbox=[x-10,y-10,x+10,y+10]) for i,(x,y) in enumerate([(0,0),(100,0),(50,0)])]
    rows[0].update(parent=1,path=[[0,0],[100,0]])
    review(rows,1,20)
    assert 'skip' in rows[0]['risks'] and 'عبدالله' in rows[0]['suggestions']
    assert rows[0]['name']=='عبداللا'
if __name__=='__main__':trial()

