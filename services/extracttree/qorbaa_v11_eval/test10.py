import sys
sys.path.insert(0,'.')
from PIL import Image,ImageDraw
from rotate10 import align
from explore10 import explore
im=Image.new('RGB',(140,140),'yellow')
d=ImageDraw.Draw(im);d.rectangle((66,30,74,110),'black')
q,a=align(im,dict(kind='leaf',bbox=[20,20,120,120]))
assert abs(a)==90
for gap in [False,True]:
 im=Image.new('RGB',(460,280),'white');d=ImageDraw.Draw(im)
 d.line((50,51,50,229),fill=(42,28,28),width=9)
 if gap:d.rectangle((0,115,200,150),fill='skyblue')
 rows=[dict(kind='badge',bbox=[30,210,70,250],parent=None)]
 for i in range(8):rows.append(dict(kind='leaf',bbox=[34+50*i,24,66+50*i,56],parent=None))
 rows.append(dict(kind='badge',bbox=[30,261,70,279],parent=0))
 explore(im,dict(rows=rows,root=0))
 assert ('1' in rows[1]['contacts10'])!=gap
 assert '10' not in rows[1]['contacts10']
print('PASS')
