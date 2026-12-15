import json,sys
from pathlib import Path
from fusion import match,fuse
from guard8 import guard
def load(f):return json.loads(Path(f).read_text('utf-8-sig'))
t=load(sys.argv[1]);rows=t['rows'];other=[]
for f in [sys.argv[2]]+sys.argv[4:]:
 data=load(f);other+=data if isinstance(data,list) else data['rows']
fuse(rows,match(rows,other),Path(__file__).with_name('names8.txt').read_text('utf-8-sig').split())
guard(t)
Path(sys.argv[3]).write_text(json.dumps(t,ensure_ascii=False),'utf8')
