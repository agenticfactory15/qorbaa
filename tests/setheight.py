import sys,re
f,old,new=sys.argv[1],sys.argv[2],sys.argv[3]
s=open(f,encoding='utf8').read()
a=f'width: 390px; height: {old}px; position: relative'; b=f'"height":{old}}}}}'
assert s.count(a)==1 and s.count(b)==1, (f, s.count(a), s.count(b))
s=s.replace(a,f'width: 390px; height: {new}px; position: relative').replace(b,f'"height":{new}}}}}')
open(f,'w',encoding='utf8').write(s); print('ok',f,old,'->',new)
