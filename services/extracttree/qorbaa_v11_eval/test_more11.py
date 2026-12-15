import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from test11 import row,build
from vision11 import *
from decisions import decide
from rotate10 import align
from PIL import Image,ImageDraw
class More(unittest.TestCase):
 def test_angle(self):
    q=Image.new('RGB',(140,140),'yellow')
    ImageDraw.Draw(q).rectangle((66,30,74,110),'black')
    self.assertEqual(abs(align(q,dict(kind='leaf',bbox=[20,20,120,120]))[1]),90)
 def test_stack(self):
    q=np.full((96,96,3),(30,213,235),dtype=np.uint8)
    q[26:38,26:70]=0;q[58:70,20:74]=0
    self.assertIn('lines1',dict(views(q)))
 def test_evidence(self):
    q=np.full((80,90,3),(20,220,240),dtype=np.uint8)
    q[32:46,21:68]=0
    m=np.hstack([q]*4)
    rows=[row(i,'بدر' if i<3 else '',score=.97 if i<3 else 0) for i in range(4)]
    for i,p in enumerate(rows):p['bbox']=[90*i,0,90*(i+1),80]
    read_final(m,build(rows),lambda jobs:None)
    self.assertEqual(rows[-1]['name'],'بدر')
    self.assertEqual(rows[-1]['prototypeIDs'],[0,1,2])
 def test_root_hint(self):
    rows=[row(0,'العم','badge'),row(1,'ع','script',0),row(2,'ن','script',1)]
    rows.extend(row(i,'عمر',parent=2) for i in range(3,8))
    t=build(rows);decide(t);self.assertEqual(t['root'],1)
    self.assertEqual(rows[1]['name'],'ع')
    self.assertIn('عمر',rows[1]['suggestions'])
 def test_link(self):
    r=[row(0,'غسان'),row(1,'صالح',parent=0)]
    t=build(r);decide(t);self.assertEqual(r[1]['parent'],0)
if __name__=='__main__':unittest.main()
