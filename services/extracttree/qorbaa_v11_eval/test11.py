import sys, unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from decisions import *
from vision11 import *
def row(i,n='',kind='leaf',parent=None,score=.96):
 return dict(name=n,kind=kind,id=i,score=score,parent=parent,path=[],bbox=[20,20,60,60])
def build(rows):return dict(rows=rows,root=0)
class Test(unittest.TestCase):
 def test_order(self):
    r=[row(0,'الله مد'),row(1,'الله عبد'),row(2,'الله كلمة')]
    decide(build(r));self.assertEqual([p['name'] for p in r],['مدالله','عبدالله','الله كلمة'])
 def test_rare(self):
    names='وعد غالية سليم مثنى غالي مشاعل'.split()
    r=[row(i,n,score=.56) for i,n in enumerate(names+['سعد','عالية','سليمان','مشعل']*6)]
    decide(build(r));self.assertEqual([p['name'] for p in r[:len(names)]],names)
 def test_ambiguous(self):
    a=row(0,'عبدال');decide(build([a]));self.assertEqual(a['name'],'عبدال')
 def test_review(self):
    a=row(0,'الله مد');a['approved']=True;decide(build([a]));self.assertEqual(a['name'],'الله مد')
 def test_cycle(self):
    with self.assertRaises(ValueError):graph(build([row(0,parent=1),row(1,parent=0)]))
 def test_title(self):
    t=build([row(i,n,'line',i-1 if i else None) for i,n in enumerate(['','العائلة','عمر','خالد','سعد','طلال'])])
    decide(t);self.assertEqual(t['root'],2);self.assertEqual(t['rows'][2]['affected'],4)
 def test_no_title(self):
    t=build([row(i,n,'line',i-1 if i else None) for i,n in enumerate(['الوليد','محمد','علي','خالد','سعد'])]);decide(t);self.assertEqual(t['root'],0)
 def test_order_review(self):
    t=build([row(0,'محمد',score=.4),row(1,'حمد',parent=0,score=.4),row(2,'سعد',parent=1)])
    priority(t);self.assertEqual(t['reviewOrder'],[0,1])
 def test_exemplars(self):
    r=[row(i,'بدر') for i in range(3)]+[row(3,score=.1)]
    bank={i:np.ones(5) for i in range(4)}
    consensus(r,bank);self.assertEqual(r[3]['name'],'بدر')
    r[3]=row(3,score=.1);r[0]['name']='فهد'
    consensus(r,bank);self.assertEqual(r[3]['name'],'')
 def test_edges(self):
    for mode in ['gap','crossing','connected']:
        im=np.full((220,160,3),255,np.uint8);im[38:180,37:44]=[24,30,60]
        if mode=='gap':im[90:104]=[240,180,90]
        a=row(0,'سعد');a['bbox']=[20,160,60,200]
        b=row(1,'ناصر',parent=0);b['path']=[[40,40],[40,180]]
        r=[a,b]
        if mode=='crossing':
            c=row(2,'فهد');c['bbox']=[22,80,58,115];r.append(c)
        audit(im,build(r));self.assertEqual(b['branch11'],mode)
 def test_crop(self):
    a=row(0);a['bbox']=[0,0,90,70]
    im=np.zeros((75,105,3),np.uint8);im[:]=[55,215,230];im[30:38,15:72]=0
    def mock(tasks):
        for obj,v in tasks:obj.setdefault('votes',[]).append((.95,'خالد'))
    read_final(im,build([a]),mock);self.assertEqual(a['name'],'خالد');h=a['crop11']
    a['bbox'][2]+=2;read_final(im,build([a]),mock);self.assertNotEqual(a['crop11'],h)
 def test_empty(self):
    a=row(0);a['cached']=True
    read_final(np.zeros((100,100,3),np.uint8),build([a]),lambda x:None)
    self.assertTrue(a['needsOCR']);self.assertNotIn('cached',a)
if __name__=='__main__':unittest.main()
