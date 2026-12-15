from pathlib import Path
from fusion import fuse
from guard8 import guard,verify_edges
from layers8 import foreground
from ink8 import readings
def improve(im,t,source,page,orient):
 from fresh import summarize
 rows=t['rows']
 if not any(p['kind'] in ('leaf','paint','round','script') for p in rows):return t
 lex=Path(__file__).with_name('names8.txt').read_text('utf-8-sig').split()
 fuse(rows,readings(im,rows),lex)
 t['strictBottom']=orient=='bottom'
 guard(t)
 try:clean=foreground(source,page,im.shape[:2])
 except (RuntimeError,ValueError,AttributeError):clean=None
 verify_edges(im if clean is None else clean,t)
 from PIL import Image
 from local9 import rescue
 from leaf9 import missing
 from retry9 import retry
 from fresh import infer
 image=Image.fromarray(im[:,:,::-1].copy())
 missing(image,t)
 rescue(image,t)
 from trace10 import improve_paths
 from rotate10 import rotated_votes
 improve_paths(image,t)
 retry(image,rows,infer)
 rotated_votes(image,rows,infer)
 t.update(summarize(rows,t['root'],t['width'],t['height']))
 from decisions import decide
 from vision11 import audit,read_final
 read_final(im,t,infer)
 decide(t)
 from decisions import snap
 snap(t)
 audit(im,t)
 return t

