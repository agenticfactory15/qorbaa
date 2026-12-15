"""Never mark a recovered, unread crop as a cache hit."""
from PIL import Image,ImageOps,ImageFilter
from collections import Counter
import numpy as np
def patches(im,p):
 a,b,c,d=p['bbox'];w,h=c-a,d-b
 if min(w,h)<8:return []
 img=im.crop((a,b,c,d)).convert('RGB')
 pix=img.load();out=Image.new('L',(w,h),255);ink=out.load()
 for y in range(h):
    for x in range(w):
        if ((x+.5-w/2)/w)**2+((y+.5-h/2)/h)**2>.234:continue
        R,G,B=pix[x,y]
        if p.get('foundInk'):value=255-min(R,G,B)
        elif p['kind']=='leaf':value=G
        else:value=max(R,G)
        ink[x,y]=min(255,max(0,(value-45)*2))
 bounds=out.point(lambda z:255 if z<135 else 0).getbbox()
 if not bounds:return []
 q=out.crop(bounds)
 if min(q.size)<3:return []
 ans=[]
 for scale in [1.,1.35,1.7]:
    patch=q.resize((int(q.width*72*scale/q.height),72),Image.Resampling.LANCZOS)
    patch=patch.filter(ImageFilter.UnsharpMask(2,135,3))
    ans.append(np.array(ImageOps.expand(patch,10,255)))
 return ans
def retry(im,rows,infer):
 from fusion import key
 pending=[];tasks=[]
 for p in rows:
    if p.get('excluded') or key(p['name']) or not (p.get('recovered') or p.get('foundInk') or p.get('repeated') or p.get('added')):continue
    p.pop('cached',None);record={};pending.append((p,record))
    tasks.extend((record,q) for q in patches(im,p))
 if tasks:infer(tasks)
 for p,record in pending:
    votes=record.get('votes',[]);counts=Counter(key(n) for s,n in votes if s>=.80 and len(key(n))>=2)
    p['retryVotes']=votes;p['check_spelling']=True
    if counts and counts.most_common(1)[0][1]>=2:
        best=counts.most_common(1)[0][0]
        p['score'],p['name']=max((s,n) for s,n in votes if key(n)==best)
        p['evidence']='repeat-crop'
    else:p['needsOCR']=True
