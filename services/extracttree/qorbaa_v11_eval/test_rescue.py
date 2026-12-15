import sys
sys.path.insert(0,'.')
from retry9 import retry
from local9 import rescue
from PIL import Image,ImageDraw
im=Image.new('RGB',(140,200),'white');draw=ImageDraw.Draw(im)
draw.ellipse((40,20,79,59),'yellow');draw.rectangle((50,35,70,44),'black')
q={'kind':'round','bbox':[40,20,80,60],'name':'','cached':True,'recovered':True}
def mock(tasks):
 assert len(tasks)==3
 for p,v in tasks:p.setdefault('votes',[]).append((.96,'سعيد'))
retry(im,[q],mock);assert q['name']=='سعيد' and 'cached' not in q
q['name']='';retry(im,[q],lambda tasks:None);assert q['needsOCR']
for gap in [False,True]:
 a=Image.new('RGB',(520,250),'white');d=ImageDraw.Draw(a);d.line((60,55,60,200),fill=(52,23,16),width=11)
 if gap:d.rectangle((0,99,520,110),fill='skyblue')
 rows=[dict(id=0,bbox=[39,180,81,222],kind='badge',parent=None)]
 for i in range(8):
    x=60+55*i;rows.append(dict(id=i+1,bbox=[x-16,24,x+16,56],kind='leaf',parent=None))
 rescue(a,dict(rows=rows,root=0))
 assert (rows[1]['parent']==0)==(not gap)
print('PASS')


