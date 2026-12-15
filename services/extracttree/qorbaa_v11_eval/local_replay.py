import json,sys
from PIL import Image
from local9 import rescue
from leaf9 import missing
im=Image.open(sys.argv[1]).convert('RGB')
t=json.load(open(sys.argv[2],encoding='utf8'))
assert im.size==(t['width'],t['height'])
missing(im,t)
rescue(im,t)
from trace10 import improve_paths
improve_paths(im,t)
for key in ('support','converged'):t.pop(key,None)
with open(sys.argv[3],'w',encoding='utf8') as f:json.dump(t,f,ensure_ascii=False)
